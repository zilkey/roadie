/**
 * The site.* commands (docs/designs/sites, Decision 9). The server works out the site from ctx.artistId, and every command
 * refuses with 403 when the artist has no site. The app's publish, promote, rollback, reconcile and settings.update are person
 * only (EXCLUDED in src/server/assistant/policy.ts; no "mcp" role); chats publish with the guarded commands in siteChat.ts.
 * site.json is never written as a file by the assistant or MCP: site.settings.set changes the parts they may.
 */
import { z } from "zod";
import { defineCommand } from "./types";
import { AppError } from "../errors";
import type { Ctx } from "../ctx";
import { hostingClient } from "../integrations/hosting";
import { sitePath, siteTarget, urlOfPage } from "@/schema/sites";
import { blockData } from "../sites/blocks";
import { blockInputsOf, parseConfig, prepareSource, referencedImages, renderPage } from "../sites/render";
import { requireArtistAdmin } from "../sites/admin";
import { messageAlert, resendMessage, sendingMailboxes, STALE_PENDING_MS } from "../sites/forms";
import { connectKit, disconnectKit, getKit, setKitForm } from "../kit/connection";
import { db } from "../db";
import { promoteStaging, publishDraft, reconcile, rollbackTo } from "../sites/publish";
import { diffSources, hosts } from "../sites/release";
import { siteChatCommands } from "./siteChat";
import {
  deleteField, deleteMessages, draftFile, draftFiles, getVersion, listMessages, listVersions, loadSources, markMessagesSeen, readSite, removeDraft, requireSite, siteTx, sourceHash, spamMessageIds, writeDraft,
  type SiteDoc,
} from "../sites/store";
import { signUrl } from "../signedUrl";

const ALL = ["admin", "member", "mcp"] as const;
const EDIT = ["admin", "mcp"] as const;
const PERSON = ["admin"] as const;
const strict = <T extends z.ZodRawShape>(s: T) => z.strictObject(s);

function requireAdmin(ctx: Ctx) {
  if (ctx.role !== "admin" && ctx.role !== "mcp") throw new AppError("forbidden", "Only this band's admins can change the website.", 403);
}
function refuseConfigFromAi(ctx: Ctx, path: string) {
  if (path === "site.json" && (ctx.via === "assistant" || ctx.via === "mcp" || ctx.role === "mcp")) {
    throw new AppError("forbidden", "site.json isn't written as a file from a chat. Use site.settings.set for the title, description, fonts, image and same-site redirects; the domain and signup form are a person's.", 403);
  }
}

/** Who made each version, by name. */
async function names(ctx: Ctx, uids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const uid of new Set(uids.filter((u) => u !== "system"))) {
    const u = await db.get(ctx, "users", uid);
    const name = (u?.name as string | undefined) || (u?.email as string | undefined);
    if (name) out.set(uid, name);
  }
  return out;
}
const presented = async (ctx: Ctx, site: SiteDoc, limit: number) => {
  const versions = await listVersions(ctx.artistId, limit);
  const who = await names(ctx, versions.map((v) => v.by));
  return versions.map((v) => presentVersion(v, site, who));
};

const presentVersion = (v: Awaited<ReturnType<typeof listVersions>>[number], site: SiteDoc, who: Map<string, string>) => ({
  n: v.n, site: v.site, kind: v.kind, state: v.state, by: v.by, byName: who.get(v.by) ?? null, from: v.from ?? null, at: new Date(v.at).toISOString(), note: v.note ?? null,
  current: (v.site === "live" ? site.liveVersion : site.stagingVersion) === v.n, fromVersion: v.fromVersion ?? null,
  rebuildable: !!v.sources, error: v.error ?? null, files: v.sources ? Object.keys(v.sources).length : Object.keys(v.outputs).length,
});

/** Draft paths that differ from a version's sources (added, changed or removed). */
const changedSince = (draft: { path: string; kind: string; body: string }[], sources: Record<string, string> | null | undefined) =>
  diffSources(sources, Object.fromEntries(draft.map((f) => [f.path, sourceHash(f)])));

export const siteStatus = defineCommand({
  name: "site.status", roles: [...ALL], input: strict({}), mcp: { annotations: { title: "Website status", readOnlyHint: true } },
  description:
    "The band's website: its live and staging addresses, which version each serves, the draft files changed since the live version, whether the show list has changed since it was published, " +
    "auto-refresh, and the 10 most recent versions. Read only.",
  async run(ctx) {
    const site = await requireSite(ctx);
    const draft = await draftFiles(ctx);
    const live = site.liveVersion ? await getVersion(ctx.artistId, site.liveVersion) : null;
    const staging = site.stagingVersion ? await getVersion(ctx.artistId, site.stagingVersion) : null;
    const data = await blockData(ctx);
    const now = blockInputsOf(data);
    return {
      name: site.name, urls: hosts(site), liveVersion: site.liveVersion ?? null, stagingVersion: site.stagingVersion ?? null,
      changes: changedSince(draft, live?.sources ?? {}), stagingChanges: changedSince(draft, staging?.sources ?? {}),
      showsChanged: { live: !!live && live.blockInputs !== now, staging: !!staging && staging.blockInputs !== now },
      autoRefresh: site.autoRefresh, refreshPaused: { live: !!site.refreshPaused?.live, staging: !!site.refreshPaused?.staging },
      publishing: !!site.lease && site.lease.until > Date.now(), checkedAt: site.checkedAt ? new Date(site.checkedAt).toISOString() : null, lastError: site.lastError ?? null,
      pages: draft.filter((f) => f.kind === "page").map((f) => ({ path: f.path, url: urlOfPage(f.path) })),
      versions: await presented(ctx, site, 10),
    };
  },
});

export const sitePages = defineCommand({
  name: "site.pages", roles: [...ALL], input: strict({}), mcp: { annotations: { title: "List website files", readOnlyHint: true } },
  description: "List the website's draft files: pages (index.html is the home page, about.html is /about), partials/header.html and partials/footer.html (around every page), style.css, script.js (the site's JavaScript, if any), site.json and images (img/…). Read only.",
  async run(ctx) {
    await requireSite(ctx);
    return { files: (await draftFiles(ctx)).map((f) => ({ path: f.path, kind: f.kind, size: f.kind === "image" ? null : f.body.length, ...(f.kind === "page" ? { url: urlOfPage(f.path) } : {}) })) };
  },
});

/** The most of a file one site.read returns: a bigger one comes in parts, never silently cut. */
export const READ_PART = 60_000;

export const siteRead = defineCommand({
  name: "site.read", roles: [...ALL], mcp: { annotations: { title: "Read a website file", readOnlyHint: true } }, input: strict({ path: sitePath, offset: z.number().int().min(0).optional() }),
  description: `One draft file of the website and its hash (send it as expectedHash to replace the file). A file over ${READ_PART.toLocaleString("en-US")} characters comes in parts: when \`more\` is given, read again with that offset until it isn't. Images return their path only. Read only.`,
  async run(ctx, { path, offset = 0 }) {
    await requireSite(ctx);
    const f = await draftFile(ctx, path);
    if (!f) throw new AppError("not_found", `No draft file ${path}`, 404);
    if (f.kind === "image") return { path: f.path, kind: f.kind, body: null };
    const end = offset + READ_PART;
    return { path: f.path, kind: f.kind, body: f.body.slice(offset, end), hash: sourceHash(f), length: f.body.length, ...(end < f.body.length ? { more: end } : {}) };
  },
});

/** script.js runs for every visitor: only a person who is an admin of the band changes it, whatever key or chat they use. */
async function requireScriptAdmin(ctx: Ctx, path: string) {
  if (path === "script.js") await requireArtistAdmin(ctx);
}
/** Say where JavaScript goes when a page lost some. */
const scriptHint = (path: string, removed: string[]) =>
  path !== "script.js" && removed.some((r) => r === "<script>" || /\[on/.test(r)) ? { note: "JavaScript was removed from this page. Put it in script.js, which every page loads; attach to elements there with addEventListener." } : {};

/** A chat replacing a file must say what it read, so it can't overwrite a change it never saw. */
const fromChat = (ctx: Ctx) => ctx.via === "assistant" || ctx.via === "mcp" || ctx.role === "mcp";

const BODY_HELP =
  "Pages are HTML fragments (no <html>/<head>/<body>); a page may start with <title> and <meta name=\"description\">. Data blocks: <roadie-shows limit=\"10\"></roadie-shows> (upcoming public shows), " +
  "<roadie-links></roadie-links> (the band's links), <roadie-signup></roadie-signup> (the mailing-list signup), <roadie-contact></roadie-contact> (the contact form, emailed to the band). Never write a <form>: use these blocks. No <script>, forms, on* attributes or @import in a page: they're removed. " +
  "JavaScript goes in one file, script.js (plain JavaScript, no <script> tags; a band admin's login only), which every page loads after its HTML. It can't load other sites' scripts or call other sites. YouTube videos on one page already pause each other: write nothing for that. " +
  "Embeds: <iframe> from Spotify, YouTube, Bandcamp or SoundCloud only. Images: <img src=\"/img/name.jpg\">. Changes go to the draft only; publishing is separate (site.publishStaging), when the person asks. Read site.guide before the first change.";

export const siteWrite = defineCommand({
  name: "site.write", roles: [...EDIT], mcp: { annotations: { title: "Write a website file", readOnlyHint: false, destructiveHint: false } },
  description: `Create or replace one draft file of the website (admins). To replace a file, send expectedHash: the hash site.read gave. ${BODY_HELP} site.json is changed with site.settings.set.`,
  input: strict({ path: sitePath, body: z.string().max(400_000), expectedHash: z.string().max(64).optional() }),
  async run(ctx, { path, body, expectedHash }) {
    requireAdmin(ctx); refuseConfigFromAi(ctx, path);
    await requireSite(ctx);
    await requireScriptAdmin(ctx, path);
    let p;
    try { p = prepareSource(path, body); } catch (e) { throw new AppError("invalid_input", (e as Error).message, 400); }
    if (expectedHash === undefined && fromChat(ctx) && (await draftFile(ctx, path))) {
      throw new AppError("conflict", `${path} already exists. Read it first (site.read) and send its hash as expectedHash, or change one piece with site.edit.`, 409);
    }
    const r = await writeDraft(ctx, { path, kind: p.kind, body: p.body }, expectedHash === undefined ? {} : { expected: expectedHash });
    return { path, ...r, hash: sourceHash({ path, kind: p.kind, body: p.body }), removed: p.removed, ...scriptHint(path, p.removed) };
  },
});

export const siteEdit = defineCommand({
  name: "site.edit", roles: [...EDIT], mcp: { annotations: { title: "Edit a website file", readOnlyHint: false, destructiveHint: false } },
  description: `A small change to one draft file (admins): replace \`find\` with \`replace\`. Fails unless \`find\` appears exactly once; read the file first. ${BODY_HELP}`,
  input: strict({ path: sitePath, find: z.string().min(1).max(100_000), replace: z.string().max(200_000) }),
  async run(ctx, { path, find, replace }) {
    requireAdmin(ctx); refuseConfigFromAi(ctx, path);
    await requireSite(ctx);
    await requireScriptAdmin(ctx, path);
    const f = await draftFile(ctx, path);
    if (!f || f.kind === "image") throw new AppError("not_found", `No draft file ${path}`, 404);
    const count = f.body.split(find).length - 1;
    if (count !== 1) throw new AppError("invalid_input", count ? `That text appears ${count} times in ${path}; include more of it so it's unique.` : `That text isn't in ${path}. Read the file and copy it exactly.`, 400);
    let p;
    try { p = prepareSource(path, f.body.replace(find, () => replace)); } catch (e) { throw new AppError("invalid_input", (e as Error).message, 400); }
    const r = await writeDraft(ctx, { path, kind: p.kind, body: p.body }, { expected: sourceHash(f) });
    return { path, ...r, hash: sourceHash({ path, kind: p.kind, body: p.body }), removed: p.removed, ...scriptHint(path, p.removed) };
  },
});

export const siteRemove = defineCommand({
  name: "site.remove", roles: [...EDIT], mcp: { annotations: { title: "Remove a website file", readOnlyHint: false, destructiveHint: true } }, input: strict({ path: sitePath }),
  description: "Remove one draft file of the website (admins): a page, or a photo nothing uses. site.restore brings it back. The live site changes only when the site is published.",
  async run(ctx, { path }) {
    requireAdmin(ctx); refuseConfigFromAi(ctx, path);
    await requireSite(ctx);
    await requireScriptAdmin(ctx, path);
    if (path === "index.html") throw new AppError("invalid_input", "The home page can't be removed; change it instead.", 400);
    if (path.startsWith("img/")) {
      if (fromChat(ctx)) await requireArtistAdmin(ctx);
      const users = (await draftFiles(ctx)).filter((f) => f.kind !== "image" && (path === "img/favicon.png" ? f.body.includes(path) : referencedImages([f, { path, kind: "image", body: "" }]).has(path))).map((f) => f.path);
      if (users.length) throw new AppError("in_use", `${path} is still used by ${users.join(", ")}. Take it out of ${users.length === 1 ? "that file" : "those files"} first.`, 409);
    }
    return removeDraft(ctx, path);
  },
});

export const sitePreview = defineCommand({
  name: "site.preview", roles: ["admin", "member"],
  description: "A page rendered for the Website page's preview frame: the draft, or a published version n. App only.",
  input: strict({ path: sitePath, n: z.number().int().min(1).optional() }),
  async run(ctx, { path, n }) {
    const site = await requireSite(ctx);
    let files;
    if (n) {
      const v = await getVersion(ctx.artistId, n);
      if (!v?.sources) throw new AppError("not_found", "That version can't be shown: Roadie has no copy of its pages.", 404);
      files = await loadSources(ctx.artistId, v.sources);
    } else files = await draftFiles(ctx);
    if (!files.some((f) => f.path === path && f.kind === "page")) throw new AppError("not_found", `No page ${path}`, 404);
    const data = await blockData(ctx);
    const imageUrl = (p: string, sha: string) => {
      const q = new URLSearchParams(signUrl("siteImg", ctx.artistId, sha, "0"));
      return `/api/sites/img/${encodeURIComponent(ctx.artistId)}/${sha}?${q}`;
    };
    const r = renderPage({ files, data }, path, { mode: "preview", target: "live", defaultHost: hostingClient().hostOf(site.hosting.liveSite), imageUrl });
    return { path, html: r.html, removed: r.removed };
  },
});

export const siteVersions = defineCommand({
  name: "site.versions", roles: [...ALL], mcp: { annotations: { title: "Website history", readOnlyHint: true } }, input: strict({ limit: z.number().int().min(1).max(100).default(50) }),
  description: "The website's published versions, newest first: number, live or staging, publish/promote/rollback/refresh, who and when, and which are current. Read only.",
  async run(ctx, { limit }) {
    const site = await requireSite(ctx);
    return { versions: await presented(ctx, site, limit) };
  },
});

export const sitePublish = defineCommand({
  name: "site.publish", roles: [...PERSON],
  description: "Publish the draft to the staging or the live site (admins, person only). Every published version can be rolled back.",
  input: strict({ site: siteTarget, note: z.string().max(500).optional() }),
  async run(ctx, { site: target, note }) {
    requireAdmin(ctx);
    const site = await requireSite(ctx);
    const files = await draftFiles(ctx);
    return publishDraft(ctx, { target, files, data: await blockData(ctx), site, note });
  },
});

export const sitePromote = defineCommand({
  name: "site.promote", roles: [...PERSON], input: strict({ note: z.string().max(500).optional() }),
  description: "Publish what staging serves to the live site (admins, person only), with today's show list.",
  async run(ctx, { note }) {
    requireAdmin(ctx);
    const site = await requireSite(ctx);
    return promoteStaging(ctx, { site, data: await blockData(ctx), note });
  },
});

export const siteRollback = defineCommand({
  name: "site.rollback", roles: [...PERSON], input: strict({ site: siteTarget, n: z.number().int().min(1) }),
  description: "Serve an earlier version again on the live or staging site (admins, person only). Pauses the automatic show refresh there until the next publish.",
  async run(ctx, { site: target, n }) {
    requireAdmin(ctx);
    const site = await requireSite(ctx);
    return rollbackTo(ctx, { site, target, n, data: await blockData(ctx) });
  },
});

export const siteReconcile = defineCommand({
  name: "site.reconcile", roles: [...PERSON], input: strict({}),
  description: "Check the version list against what Firebase Hosting serves and repair it (admins, person only).",
  async run(ctx) {
    requireAdmin(ctx);
    await requireSite(ctx);
    return reconcile(ctx.artistId);
  },
});

export const siteSettings = defineCommand({
  name: "site.settings.update", roles: [...PERSON], input: strict({ autoRefresh: z.boolean().optional(), contactEmail: z.union([z.string().trim().toLowerCase().max(254).pipe(z.string().email()), z.literal("")]).optional() }),
  description: "The website's settings (admins, person only): the automatic show-list refresh, and where contact-form messages are emailed (\"\" = the mailbox that sends them).",
  async run(ctx, { autoRefresh, contactEmail }) {
    requireAdmin(ctx);
    await requireSite(ctx);
    const patch = {
      ...(autoRefresh === undefined ? {} : { autoRefresh }),
      ...(contactEmail === undefined ? {} : { "forms.contactEmail": contactEmail || deleteField() }),
    };
    if (Object.keys(patch).length) await siteTx(ctx.artistId, async (tx, _s, r) => { tx.update(r.site, patch); });
    return { autoRefresh, contactEmail };
  },
});

export const siteForms = defineCommand({
  name: "site.forms", roles: [...PERSON], input: strict({}),
  description: "The website's forms (admins, person only): where contact messages go, which mailbox sends them, where signups go, and the latest messages. Never offered to the assistant or MCP: the messages are visitors' own words.",
  async run(ctx) {
    requireAdmin(ctx);
    const site = await requireSite(ctx);
    const draft = await draftFiles(ctx);
    const cfg = parseConfig(draft.find((f) => f.path === "site.json")?.body);
    const artist = await db.get(ctx, "artists", ctx.artistId);
    const uses = (tag: string) => draft.some((f) => (f.kind === "page" || f.kind === "partial") && f.body.includes(`<${tag}`));
    const fans = (artist?.features as { fans?: boolean } | undefined)?.fans === true;
    const kit = await getKit(ctx.artistId);
    const signup = kit && fans ? "kit" : cfg.signupForm ? "provider" : cfg.signupUrl ? "link" : fans ? "roadie" : "off";
    return {
      contactEmail: site.forms?.contactEmail ?? null,
      sendsFrom: (await sendingMailboxes(ctx.artistId))[0] ?? null,
      hasContact: uses("roadie-contact"), hasSignup: uses("roadie-signup"),
      signup: signup as "kit" | "provider" | "link" | "roadie" | "off",
      kit,
      signupHost: cfg.signupForm ? new URL(cfg.signupForm.action).hostname : cfg.signupUrl ? new URL(cfg.signupUrl).hostname : null,
      messages: (await listMessages(ctx.artistId, 50)).map((m) => ({ id: m.id, name: m.name, email: m.email, message: m.message, at: new Date(m.at).toISOString(), state: m.state, to: m.to ?? null, error: m.error ?? null, why: m.why ?? null,
        // Not emailed, and can be: it failed, or its send was cut off.
        resend: m.state === "failed" || (m.state === "pending" && Date.now() - m.at > STALE_PENDING_MS),
      })),
    };
  },
});

export const siteKitConnect = defineCommand({
  name: "site.kit.connect", roles: [...PERSON], input: strict({ apiKey: z.string().trim().min(8, "Paste your Kit API key").max(200).regex(/^\S+$/, "A key has no spaces") }),
  description: "Connect the band's Kit account with its API key (admins, person only): website signups then go into Kit, and Kit's unsubscribes and bounces come back to Roadie.",
  async run(ctx, { apiKey }) {
    requireAdmin(ctx);
    await requireSite(ctx);
    const artist = await db.get(ctx, "artists", ctx.artistId);
    if ((artist?.features as { fans?: boolean } | undefined)?.fans !== true) throw new AppError("invalid_input", "Turn on the fan list in Artist settings first: signups are kept there too.", 400);
    return connectKit(ctx.artistId, apiKey, ctx.uid);
  },
});

export const siteKitForm = defineCommand({
  name: "site.kit.setForm", roles: [...PERSON], input: strict({ formId: z.number().int().positive() }),
  description: "Which Kit form new website signups go through (admins, person only): it sends them Kit's confirmation email. There is no \"none\": a public signup is never added to the list unconfirmed.",
  async run(ctx, { formId }) {
    requireAdmin(ctx);
    await requireSite(ctx);
    return setKitForm(ctx.artistId, formId);
  },
});

export const siteKitDisconnect = defineCommand({
  name: "site.kit.disconnect", roles: [...PERSON], input: strict({}),
  description: "Disconnect Kit (admins, person only): remove Roadie's webhook from Kit and forget the API key. Fans stay.",
  async run(ctx) {
    requireAdmin(ctx);
    await requireSite(ctx);
    await disconnectKit(ctx.artistId);
    return { disconnected: true };
  },
});

export const siteFormsResend = defineCommand({
  name: "site.forms.resend", roles: [...PERSON], input: strict({ id: z.string().regex(/^[a-f0-9]{40}$/) }),
  description: "Email a contact message that wasn't emailed (it failed, or its send was cut off) again (admins, person only): Website › Forms' Resend.",
  async run(ctx, { id }) {
    requireAdmin(ctx);
    await requireSite(ctx);
    return resendMessage(ctx.artistId, id);
  },
});

export const siteFormsDelete = defineCommand({
  name: "site.forms.delete", roles: [...PERSON],
  input: strict({ ids: z.array(z.string().regex(/^[a-f0-9]{40}$/)).max(200).optional(), spam: z.literal(true).optional() })
    .refine((i) => !!i.ids?.length || i.spam, "Say which messages to delete"),
  description: "Delete website contact messages (admins, person only): Website › Forms' Delete on one message, or every message marked as spam with spam: true. They leave the list; nothing is emailed.",
  async run(ctx, { ids, spam }) {
    requireAdmin(ctx);
    await requireSite(ctx);
    const all = [...new Set([...(ids ?? []), ...(spam ? await spamMessageIds(ctx.artistId) : [])])];
    return { deleted: await deleteMessages(ctx.artistId, all, ctx.uid) };
  },
});

export const siteFormsAlert = defineCommand({
  name: "site.forms.alert", roles: [...PERSON], input: strict({}),
  description: "How many website contact messages this admin hasn't seen yet, and how many of those weren't emailed (admins, person only): the app's banner.",
  async run(ctx) {
    requireAdmin(ctx);
    return messageAlert(ctx.artistId, ctx.uid);
  },
});

export const siteFormsSeen = defineCommand({
  name: "site.forms.seen", roles: [...PERSON], input: strict({}),
  description: "Note that this admin has looked at the website's messages (admins, person only): Website › Forms calls it when it opens.",
  async run(ctx) {
    requireAdmin(ctx);
    if (await readSite(ctx.artistId)) await markMessagesSeen(ctx.artistId, ctx.uid);
    return { seen: true };
  },
});

export const siteCommands = [...siteChatCommands, siteFormsResend, siteFormsDelete, siteFormsAlert, siteFormsSeen, siteKitConnect, siteKitForm, siteKitDisconnect, siteStatus, sitePages, siteRead, siteWrite, siteEdit, siteRemove, sitePreview, siteVersions, sitePublish, sitePromote, siteRollback, siteReconcile, siteSettings, siteForms];
