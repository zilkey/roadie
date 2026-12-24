/**
 * Publishing and rolling back from a chat (Claude over MCP, Roadie). Live only ever gets a staging version the call names,
 * and a rollback can't bring back a locked setting. The app's own publish, promote and rollback are separate and unchanged.
 */
import * as cheerio from "cheerio";
import { AppError } from "../errors";
import type { Ctx } from "../ctx";
import { spend } from "../usage";
import { hostingClient } from "../integrations/hosting";
import { blockData } from "./blocks";
import { chatSource } from "./admin";
import { lockedPart } from "./config";
import { promoteStaging, publishDraft, rollbackTo, sameSources, STAGING_MOVED } from "./publish";
import { referencedImages, type SiteFile } from "./render";
import { draftFiles, getVersion, loadSources, requireSite, sourceBody, type SiteDoc } from "./store";

export const hosts = (site: SiteDoc) => {
  const api = hostingClient();
  return { live: `https://${api.hostOf(site.hosting.liveSite)}`, staging: `https://${api.hostOf(site.hosting.stagingSite)}` };
};

export type Change = { path: string; change: "added" | "changed" | "removed" };
export function diffSources(was: Record<string, string> | null | undefined, now: Record<string, string> | null | undefined): Change[] {
  const a = was ?? {}, b = now ?? {};
  const out: Change[] = [];
  for (const [p, h] of Object.entries(b)) if (!(p in a)) out.push({ path: p, change: "added" }); else if (a[p] !== h) out.push({ path: p, change: "changed" });
  for (const p of Object.keys(a)) if (!(p in b)) out.push({ path: p, change: "removed" });
  return out.sort((x, y) => x.path.localeCompare(y.path));
}

/** "About page", "the menu and header", "the look of every page": what a person calls each file. */
export function plainName(path: string): string {
  if (path === "index.html") return "Home page";
  if (path === "style.css") return "the look of every page";
  if (path === "script.js") return "the JavaScript that runs on every page";
  if (path === "partials/header.html") return "the header and menu";
  if (path === "partials/footer.html") return "the footer";
  if (path === "site.json") return "site settings";
  if (path.startsWith("img/")) return `photo ${path.slice(4)}`;
  const n = path.replace(/\.html$/, "").replace(/-/g, " ");
  return `${n.charAt(0).toUpperCase()}${n.slice(1)} page`;
}
export const describeChanges = (changes: Change[]) => changes.map((c) => `${plainName(c.path)}${c.change === "changed" ? "" : ` (${c.change})`}`);

/** The other websites these pages link to or embed, and the addresses written out in the script (one it builds from pieces can't be seen). */
export function outsideHosts(files: SiteFile[]): Set<string> {
  const out = new Set<string>();
  for (const f of files) {
    if (f.kind === "script") for (const m of f.body.matchAll(/(?:https?:|["'`])\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)) out.add(m[1].toLowerCase());
    if (f.kind !== "page" && f.kind !== "partial") continue;
    const $ = cheerio.load(f.body, null, false);
    $("a[href], iframe[src]").each((_, el) => {
      const v = $(el).attr("href") ?? $(el).attr("src") ?? "";
      // Resolved as a browser would, so " //host" and "/\\host" count as the other sites they are.
      try { const u = new URL(v, "https://site.invalid/"); if (/^https?:$/.test(u.protocol) && u.hostname !== "site.invalid") out.add(u.hostname); } catch { /* not an address */ }
    });
  }
  return out;
}
export async function newOutsideHosts(artistId: string, was: Record<string, string> | null | undefined, now: Record<string, string>): Promise<string[]> {
  const before = outsideHosts(was ? await loadSources(artistId, was) : []);
  return [...outsideHosts(await loadSources(artistId, now))].filter((h) => !before.has(h)).sort();
}

const pending = (state: "done" | "pending") => (state === "pending" ? { warning: "The release isn't confirmed yet. Check site.status in a minute before saying it's published." } : {});

export async function chatPublishStaging(ctx: Ctx, note?: string) {
  const site = await requireSite(ctx);
  const files = await draftFiles(ctx);
  const before = site.stagingVersion ? (await getVersion(ctx.artistId, site.stagingVersion))?.sources : null;
  await spend(ctx, "siteStaging", 1, { always: true });
  const r = await publishDraft(ctx, { target: "staging", files, data: await blockData(ctx), site, note, from: chatSource(ctx) });
  const v = (await getVersion(ctx.artistId, r.n))!;
  const live = site.liveVersion ? (await getVersion(ctx.artistId, site.liveVersion))?.sources : null;
  const used = referencedImages(files);
  const unused = files.filter((f) => f.kind === "image" && !used.has(f.path)).map((f) => f.path);
  return {
    stagingVersion: r.n, state: r.state, url: hosts(site).staging, changed: describeChanges(diffSources(before, v.sources)),
    differsFromLive: describeChanges(diffSources(live, v.sources)), removedBySafetyRules: r.removed,
    newOutsideLinks: await newOutsideHosts(ctx.artistId, live, v.sources!),
    ...(unused.length ? { photosNoPageUses: unused } : {}), ...pending(r.state),
    next: "Live is unchanged. Give the person the staging link; publish to live with site.publishLive and this stagingVersion only when they say so.",
  };
}

/** What publishing staging version `n` to live would do, or why it can't (also what Roadie's card shows). */
export async function planPublishLive(ctx: Ctx, n: number) {
  const site = await requireSite(ctx);
  const v = await getVersion(ctx.artistId, n);
  if (!v || v.site !== "staging" || v.state !== "done" || !v.sources) throw new AppError("not_found", `Version ${n} isn't a published staging version. Publish to staging first (site.publishStaging).`, 404);
  const current = site.stagingVersion ? await getVersion(ctx.artistId, site.stagingVersion) : null;
  if (!sameSources(current?.sources, v.sources)) throw new AppError("conflict", STAGING_MOVED, 409);
  const live = site.liveVersion ? (await getVersion(ctx.artistId, site.liveVersion))?.sources : null;
  return { site, v, current: current!, changes: diffSources(live, v.sources), newOutsideLinks: await newOutsideHosts(ctx.artistId, live, v.sources) };
}

export async function chatPublishLive(ctx: Ctx, n: number, note?: string) {
  const plan = await planPublishLive(ctx, n);
  await spend(ctx, "siteLive", 1, { always: true });
  const data = await blockData(ctx);
  const r = await promoteStaging(ctx, { site: plan.site, data, note, from: chatSource(ctx), expectStaging: plan.v.sources! });
  return {
    liveVersion: r.n, state: r.state, url: hosts(plan.site).live, changed: describeChanges(plan.changes), newOutsideLinks: plan.newOutsideLinks,
    ...(r.showsChanged ? { note: "The show list or links changed since staging was published; live has today's." } : {}),
    ...(plan.site.liveVersion ? { toUndo: `site.rollbackLive({version: ${plan.site.liveVersion}, currentVersion: ${r.n}})` } : {}),
    ...pending(r.state),
  };
}

export async function planRollbackLive(ctx: Ctx, version: number, currentVersion: number) {
  const site = await requireSite(ctx);
  if (site.liveVersion !== currentVersion) throw new AppError("conflict", `The live site is at version ${site.liveVersion ?? "none"}, not ${currentVersion}. Check site.versions again.`, 409);
  if (version === currentVersion) throw new AppError("invalid_input", `Version ${version} is what's live now.`, 400);
  const v = await getVersion(ctx.artistId, version);
  if (!v || v.site !== "live" || v.state !== "done") throw new AppError("not_found", `Version ${version} isn't a published live version`, 404);
  const live = await getVersion(ctx.artistId, currentVersion);
  const inApp = "Roll back to it on the Website page in the app (History).";
  if (v.kind === "reconcile" || !v.sources || !live?.sources) throw new AppError("forbidden", `Version ${version} or the live one was released outside Roadie. ${inApp}`, 403);
  const config = async (s: Record<string, string>) => lockedPart(s["site.json"] ? (await sourceBody(ctx.artistId, s["site.json"])) ?? undefined : undefined);
  if ((await config(v.sources)) !== (await config(live.sources))) throw new AppError("forbidden", `Version ${version} has a different signup form, domain or redirects from the live site, which a chat can't change. ${inApp}`, 403);
  return { site, v, changes: diffSources(live.sources, v.sources) };
}

export async function chatRollbackLive(ctx: Ctx, version: number, currentVersion: number) {
  const plan = await planRollbackLive(ctx, version, currentVersion);
  const r = await rollbackTo(ctx, { site: plan.site, target: "live", n: version, data: await blockData(ctx), from: chatSource(ctx), rebuild: true });
  return {
    liveVersion: r.n, nowShowing: version, state: r.state, url: hosts(plan.site).live, changed: describeChanges(plan.changes), ...pending(r.state),
    note: `The draft still holds the later changes, so publishing it again would bring them back: site.restore({version: ${version}}) puts the draft back too. Automatic show-list updates are paused on the live site until the next publish. Band links are not part of a version.`,
  };
}

