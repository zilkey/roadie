/**
 * The public side of a site's forms (docs/designs/sites/forms-email.md): the contact form, and the signup form when the artist
 * has no list provider or has Kit connected. No login. Everything a visitor sends is checked here: the Origin, per-IP limits,
 * lengths, the honeypot, and for a contact message a "Sending…" step on Roadie's own page whose script the visitor's browser runs
 * (a bot that only posts the form never does). A contact message is stored before anything else is tried and is never dropped: one that looks like
 * spam is stored as spam, one that can't be emailed is stored as failed, and admins see both in the app (site.forms.alert).
 * It is emailed from the artist's own Gmail (booking mailbox, then each admin's). Where the visitor is sent afterwards is only
 * ever one of the site's own hosts.
 */
import { createHash, randomBytes } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { firestore } from "../admin";
import { AppError } from "../errors";
import { importCtx, newRunId } from "../ctx";
import { db, type Doc } from "../db";
import { artistFlags } from "../platform";
import { bookingMailOf } from "../google/band";
import { getGrant } from "../google/grants";
import { gmailClient } from "../integrations/gmail";
import { hostingClient } from "../integrations/hosting";
import { clientIp, ipKey, USAGE } from "../usage";
import { citiesFor, upsertFan } from "../fans";
import { getKit } from "../kit/connection";
import { PUBLIC_SITE, sendFanToKit } from "../kit/signup";
import { appUrl } from "@/lib/app-url";
import { roleIn } from "@/schema/users";
import { consentText, HONEYPOT, parseConfig } from "./render";
import { claimMessage, confirmMessage, createMessage, getMessage, getVersion, listMessages, readSite, settleMessage, sourceBody, type SiteDoc } from "./store";
import type { SiteMessage } from "@/schema/sites";

/**
 * ip*: tries per visitor address, per artist and form. emailsDay: contact emails sent per artist a day; past it messages are
 * stored and not emailed. kitDay: signups passed to Kit per artist a day; past it they are saved to Fans and wait for
 * "Send to Kit again". storedDay: the ceiling on what one artist's forms may store in a day (a flood guard, far above real use);
 * past it the visitor is told it did not go through (a contact message is still kept).
 */
export const LIMITS = {
  contactIpHour: 5, contactIpDay: 20, signupIpHour: 30, signupIpDay: 100,
  emailsDay: 30, kitDay: 200, storedDay: 2000, links: 3,
  /** How long one Gmail send may take before the message is marked not emailed. */
  sendTimeoutMs: 10_000,
};
/** How long the visitor's browser has to confirm a contact message (the "Sending…" page does it at once). */
export const CONFIRM_MS = 60 * 60_000;
/** A `pending` message this old was interrupted: the next try sends it. */
export const STALE_PENDING_MS = 60_000;

const email = z.string().trim().max(254).pipe(z.string().email("Enter a valid email address"));
const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
export const ContactBody = z.object({
  name: z.string().transform(oneLine).pipe(z.string().min(1, "Enter your name").max(100, "That name is too long")),
  email,
  message: z.string().trim().min(1, "Write a message").max(5000, "That message is too long: keep it under 5,000 characters"),
});
export const SiteSignupBody = z.object({ email });

export interface Visitor { origin: string | null; forwardedFor: string | null; now?: Date }
export interface FormResult {
  artistName: string; redirect: string | null; home: string; /** Signup: Kit emails a confirmation link. */ confirm?: boolean;
  /** Contact: the message is stored but not sent until the visitor's browser posts this back (the route's "Sending…" page). */
  check?: { id: string; token: string; /** Where the confirmed post may be redirected (the page's form-action). */ origin: string | null };
}

const parse = <T>(schema: z.ZodType<T>, fields: Record<string, string>): T => {
  const r = schema.safeParse(fields);
  if (!r.success) throw new AppError("invalid_input", r.error.issues[0]?.path.length && !fields[String(r.error.issues[0].path[0])] ? "Fill in every field" : r.error.issues[0].message, 400);
  return r.data;
};

interface Hosts { live: string[]; staging: string[]; home: string; /** The thank-you pages the live and the staging version hold. */ pages: { live: Set<string>; staging: Set<string> } }

/**
 * The site's own public hosts: the only origins a post is accepted from and the only places a visitor is redirected to. The
 * custom domain comes from the published site.json (the live version's, else staging's), never the draft: an unpublished edit
 * can't change where visitors land.
 */
async function hostsOf(site: SiteDoc): Promise<Hosts> {
  const api = hostingClient();
  const both = (s: string) => [api.hostOf(s), api.hostOf(s).replace(/\.web\.app$/, ".firebaseapp.com")];
  const [live, staging] = await Promise.all([site.liveVersion, site.stagingVersion].map((n) => (n ? getVersion(site.artistId, n) : null)));
  const from = live?.sources?.["site.json"] ? live : staging;
  const hash = from?.sources?.["site.json"];
  const canonical = hash ? parseConfig((await sourceBody(site.artistId, hash)) ?? undefined).canonicalHost : undefined;
  const pagesOf = (v: typeof live) => new Set(Object.keys(v?.outputs ?? {}));
  return {
    live: [...both(site.hosting.liveSite), ...(canonical ? [canonical, `www.${canonical}`] : [])],
    staging: [...both(site.hosting.stagingSite), ...(canonical ? [`staging.${canonical}`] : [])],
    home: `https://${canonical || api.hostOf(site.hosting.liveSite)}/`,
    pages: { live: pagesOf(live), staging: pagesOf(staging) },
  };
}

interface Opened { site: SiteDoc; artist: Doc; ctx: ReturnType<typeof importCtx>; name: string; hosts: Hosts; /** The visitor's own site origin, when the browser named one. */ origin: string | null; target: "live" | "staging" }

/**
 * The artist's site, and where the post came from. A browser names the page's origin on every cross-site form post; one that
 * isn't this site's is another web page driving the visitor's browser, and is refused. No Origin (or "null": a privacy setting,
 * a sandboxed frame) is accepted, and answered with Roadie's own small page.
 */
async function open(artistId: string, v: Visitor): Promise<Opened> {
  const site = await readSite(artistId);
  if (!site || (await artistFlags(artistId)).suspended) throw new AppError("not_found", "Not found", 404);
  const ctx = importCtx(artistId, "system");
  const artist = await db.get(ctx, "artists", artistId);
  if (!artist) throw new AppError("not_found", "Not found", 404);
  const hosts = await hostsOf(site);
  let origin: string | null = null, target: "live" | "staging" = "live";
  if (v.origin && v.origin !== "null") {
    let u: URL | null = null;
    try { u = new URL(v.origin); } catch { /* not an origin */ }
    const staging = !!u && hosts.staging.includes(u.host);
    if (!u || u.protocol !== "https:" || !(staging || hosts.live.includes(u.host))) throw new AppError("forbidden", "Send this from the form on the website.", 403);
    origin = `https://${u.host}`; target = staging ? "staging" : "live";
  }
  return { site, artist, ctx, name: String(artist.publicName || artist.name), hosts, origin, target };
}

const resultFor = (o: Opened, page: string): FormResult => ({ artistName: o.name, home: o.hosts.home, redirect: o.origin ? `${o.origin}/${page}` : null });

/** Add one to a counter doc's field and answer the new value. Counters expire (TTL on usage.expiresAt). */
async function bump(id: string, field: string, now: Date): Promise<number> {
  const ref = firestore().collection(USAGE).doc(id);
  return firestore().runTransaction(async (tx) => {
    const n = Number(((await tx.get(ref)).data() ?? {})[field] ?? 0) + 1;
    tx.set(ref, { [field]: FieldValue.increment(1), updatedAt: Timestamp.fromDate(now), expiresAt: Timestamp.fromMillis(now.getTime() + 2 * 86_400_000) }, { merge: true });
    return n;
  });
}

const SLOW_DOWN = "Too many tries from your connection. Try again later.";
/**
 * The per-visitor limit, before anything else is read: one small counter doc per artist, address (hashed) and hour or day, so
 * one busy site or one flood of addresses never touches another artist's forms, and no document grows.
 */
async function checkIp(artistId: string, form: "contact" | "signup" | "confirm", v: Visitor, now: Date) {
  const ip = clientIp(v.forwardedFor);
  if (!ip) return; // local dev and tests: no proxy in front
  const k = ipKey(ip), iso = now.toISOString();
  // A confirm is one per message already let through: it gets the signup form's roomier limit.
  const [hour, day] = form === "contact" ? [LIMITS.contactIpHour, LIMITS.contactIpDay] : [LIMITS.signupIpHour, LIMITS.signupIpDay];
  if ((await bump(`siteFormIp_${artistId}_${k}_${iso.slice(0, 13)}`, form, now)) > hour) throw new AppError("limit_reached", SLOW_DOWN, 429);
  if ((await bump(`siteFormIp_${artistId}_${k}_${iso.slice(0, 10)}`, form, now)) > day) throw new AppError("limit_reached", SLOW_DOWN, 429);
}
const dayId = (artistId: string, now: Date) => `siteForms_${artistId}_${now.toISOString().slice(0, 10)}`;
const FULL = "This form has had too much sent to it today, so that didn’t go through. Please try again tomorrow.";
const validId = (artistId: string) => { if (!/^[A-Za-z0-9_-]{1,100}$/.test(artistId)) throw new AppError("not_found", "Not found", 404); };

/** The mailboxes that can send for this artist, in the order tried: the booking mailbox, then each admin who connected Gmail. */
export async function sendingMailboxes(artistId: string): Promise<string[]> {
  const booking = await bookingMailOf(artistId);
  const users = await db.list(importCtx(artistId, "system"), "users", (q) => q.where("artistIds", "array-contains", artistId));
  const admins = users.filter((u) => !u.deletedAt && roleIn(u, artistId) === "admin").sort((a, b) => a.id.localeCompare(b.id));
  const real = !!process.env.GOOGLE_OAUTH_CLIENT_ID && !process.env.GMAIL_BASE_URL;
  // Dev and tests: the fake Gmail sends from any address, with no grant.
  const own = real
    ? (await Promise.all(admins.map((u) => getGrant(u.id)))).flatMap((g) => (g?.features.includes("gmail") ? [g.googleEmail] : []))
    : admins.map((u) => u.email as string);
  return [...new Set([...(booking ? [booking.email] : []), ...own])];
}

type Outcome = { state: "sent" | "failed"; to?: string; error?: string };
class SendTimeout extends Error {}

async function deliver(site: SiteDoc, slug: string, m: Pick<SiteMessage, "name" | "email" | "message" | "from">): Promise<Outcome> {
  const accounts = await sendingMailboxes(site.artistId);
  if (!accounts.length) return { state: "failed", error: "No admin has connected Gmail (Settings > Google)." };
  const body = [
    `${m.name} <${m.email}> wrote through your website:`, "", m.message, "", "—", "Reply to this email to answer them.",
    ...(m.from ? [`Sent from ${m.from}`] : []), `All messages: ${appUrl()}/artists/${slug}/website`,
  ].join("\n");
  let error = "";
  for (const account of accounts) {
    const to = site.forms?.contactEmail || account;
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        gmailClient().send({ account, to: [to], replyTo: m.email, subject: `Website message from ${m.name}`, body }),
        new Promise<never>((_, no) => { timer = setTimeout(() => no(new SendTimeout("Gmail took too long")), LIMITS.sendTimeoutMs); }),
      ]);
      return { state: "sent", to };
    } catch (e) {
      error = `${account}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 400);
      console.warn(JSON.stringify({ event: "sites.contactSendFailed", artistId: site.artistId, error }));
      // A send that timed out may still arrive: trying the next mailbox could deliver it twice. An admin can resend it.
      if (e instanceof SendTimeout) break;
    } finally { clearTimeout(timer); }
  }
  return { state: "failed", error };
}

/** Email a stored, `pending` message and record how it went. Whatever happens, the message ends `sent` or `failed`, never `pending`. */
async function sendStored(site: SiteDoc, slug: string, m: SiteMessage, o: { now: Date; capped: boolean }): Promise<Outcome> {
  let out: Outcome;
  try {
    out = o.capped && (await bump(dayId(site.artistId, o.now), "emails", o.now)) > LIMITS.emailsDay
      ? { state: "failed", error: `Over ${LIMITS.emailsDay} messages today: not emailed.` }
      : await deliver(site, slug, m);
  } catch (e) {
    out = { state: "failed", error: (e instanceof Error ? e.message : String(e)).slice(0, 400) };
    console.error(JSON.stringify({ event: "sites.contactSendThrew", artistId: site.artistId, id: m.id, error: out.error }));
  }
  await settleMessage(site.artistId, m.id, out);
  return out;
}

/** Why a contact message is spam before its browser is asked, if it is: the hidden field was filled, or it carries too many links. */
export function spamWhy(fields: Record<string, string>, m: z.infer<typeof ContactBody>): "honeypot" | "links" | null {
  if (fields[HONEYPOT]) return "honeypot";
  const links = (t: string) => t.match(/https?:\/\/|www\./gi)?.length ?? 0;
  return links(m.message) > LIMITS.links || links(m.name) > 0 ? "links" : null;
}

/**
 * The contact form. Every valid message is stored, whatever else happens: a filled honeypot or too many links stores it as spam
 * (not emailed), and the same words from the same address on the same day are one message. Anything else is stored as spam
 * `unconfirmed` and answered with a `check`: the route's "Sending…" page has the visitor's browser post it back (confirmContact),
 * which sends it. A bot that only posts the form leaves it as spam. A repeat of a message whose email failed, or was cut off,
 * sends it again; a repeat of one still unconfirmed is asked to confirm again.
 */
export async function contact(artistId: string, fields: Record<string, string>, v: Visitor): Promise<FormResult> {
  const now = v.now ?? new Date();
  validId(artistId);
  await checkIp(artistId, "contact", v, now);
  const o = await open(artistId, v);
  const done = resultFor(o, "message-sent");
  const m = parse(ContactBody, fields);
  const id = createHash("sha256").update(`${now.toISOString().slice(0, 10)}\n${m.email.toLowerCase()}\n${m.message}`).digest("hex").slice(0, 40);
  const why = spamWhy(fields, m);
  const token = randomBytes(24).toString("base64url");
  const stored = { artistId, ...m, ...(o.origin ? { from: o.origin } : {}), at: now.getTime(), state: "spam" as const, why: why ?? "unconfirmed" as const, ...(why ? {} : { check: token }) };
  const ask = (t: string): FormResult => ({ ...done, check: { id, token: t, origin: o.origin } });
  if (!(await createMessage(artistId, id, stored))) {
    const cur = await getMessage(artistId, id);
    if (cur?.why === "unconfirmed" && cur.check && now.getTime() - cur.at < CONFIRM_MS) return ask(cur.check);
    const again = await claimMessage(artistId, id, STALE_PENDING_MS);
    if (again) await sendStored(o.site, String(o.artist.slug), again, { now, capped: true });
    return done;
  }
  if ((await bump(dayId(artistId, now), "stored", now)) > LIMITS.storedDay) {
    // Still kept (it was stored above), but the flood guard has tripped: say so rather than pretend. Not spam by its look, it is
    // kept as not emailed, for an admin to Resend.
    if (!why) await settleMessage(artistId, id, { state: "failed", error: "Too many messages today: not emailed." });
    throw new AppError("limit_reached", FULL, 429);
  }
  return why ? done : ask(token);
}

const EXPIRED = "That message wasn’t sent. Go back to the website and send it again.";
/**
 * The second half of a contact message: Roadie's "Sending…" page posts back the message's id and token, and it is emailed. A
 * second post of the same is answered like the first; a wrong token, or one older than CONFIRM_MS, sends nothing.
 */
export async function confirmContact(artistId: string, fields: Record<string, string>, v: Visitor): Promise<FormResult> {
  const now = v.now ?? new Date();
  validId(artistId);
  await checkIp(artistId, "confirm", v, now);
  const site = await readSite(artistId);
  if (!site || (await artistFlags(artistId)).suspended) throw new AppError("not_found", "Not found", 404);
  const artist = await db.get(importCtx(artistId, "system"), "artists", artistId);
  if (!artist) throw new AppError("not_found", "Not found", 404);
  const id = String(fields.id ?? ""), token = String(fields.token ?? "");
  if (!/^[0-9a-f]{40}$/.test(id) || !token || token.length > 100) throw new AppError("invalid_input", EXPIRED, 400);
  const m = await confirmMessage(artistId, id, token, now.getTime() - CONFIRM_MS);
  if (!m) throw new AppError("invalid_input", EXPIRED, 400);
  if (m !== "already") await sendStored(site, String(artist.slug), m, { now, capped: true });
  const from = m === "already" ? (await getMessage(artistId, id))?.from : m.from;
  const hosts = await hostsOf(site);
  return { artistName: String(artist.publicName || artist.name), home: hosts.home, redirect: from ? `${from}/message-sent` : null };
}

/** Website › Forms' Resend: email a message that failed (or was cut off) again. No daily cap: an admin asked. */
export async function resendMessage(artistId: string, id: string): Promise<Outcome & { id: string }> {
  const site = await readSite(artistId);
  const artist = await db.get(importCtx(artistId, "system"), "artists", artistId);
  if (!site || !artist) throw new AppError("not_found", "No site", 404);
  const m = await claimMessage(artistId, id, STALE_PENDING_MS);
  if (!m) {
    const cur = await getMessage(artistId, id);
    if (!cur) throw new AppError("not_found", "That message is gone.", 404);
    throw new AppError("invalid_input", cur.state === "sent" ? "That message was already emailed." : cur.state === "spam" ? "That message looks like spam, so it isn't emailed. Its text is here to read." : "That message is being sent now.", 400);
  }
  return { id, ...(await sendStored(site, String(artist.slug), m, { now: new Date(), capped: false })) };
}

/** What the app's alert tells this admin: messages since they last looked at Website › Forms, and how many of those weren't emailed. */
export async function messageAlert(artistId: string, uid: string): Promise<{ new: number; notEmailed: number }> {
  const site = await readSite(artistId);
  if (!site) return { new: 0, notEmailed: 0 };
  const seen = site.forms?.seen?.[uid] ?? 0;
  const real = (await listMessages(artistId, 200)).filter((m) => m.state !== "spam");
  const stuck = (m: SiteMessage) => m.state === "failed" || (m.state === "pending" && Date.now() - m.at > STALE_PENDING_MS);
  // Opening Website › Forms marks them seen (site.forms.seen): the alert is for what this admin hasn't looked at yet.
  const fresh = real.filter((m) => Math.max(m.at, m.state === "failed" ? m.settledAt ?? 0 : 0) > seen);
  return { new: fresh.length, notEmailed: fresh.filter(stuck).length };
}

/**
 * Signup onto the fan list: used when the site names no list provider, or the artist has Kit connected, in which case the address
 * also goes to Kit right away (src/server/kit/signup.ts). Roadie itself never sends to the list. A signup on the staging site is a
 * try-out: it is answered like a real one and nothing is saved or sent to Kit.
 */
export async function subscribe(artistId: string, fields: Record<string, string>, v: Visitor): Promise<FormResult> {
  const now = v.now ?? new Date();
  validId(artistId);
  await checkIp(artistId, "signup", v, now);
  const o = await open(artistId, v);
  if ((o.artist.features as { fans?: boolean } | undefined)?.fans !== true) throw new AppError("not_found", "This signup isn't set up yet.", 404);
  const kitForm = (await getKit(artistId))?.formId ?? null;
  // The same answer whatever Kit knows about the address: only that a confirming form is set, and that this version has the page.
  const confirm = kitForm !== null && o.hosts.pages[o.target].has("/check-email.html");
  const done = { ...resultFor(o, confirm ? "check-email" : "subscribed"), confirm: kitForm !== null };
  if (fields[HONEYPOT]) return done;
  const b = parse(SiteSignupBody, fields);
  if (o.target === "staging") return done;
  const n = await bump(dayId(artistId, now), "signups", now);
  if (n > LIMITS.storedDay) throw new AppError("limit_reached", FULL, 429);
  const writer = { ...o.ctx, uid: PUBLIC_SITE, role: "member" as const, via: "app" as const, runId: newRunId(), now };
  const page = o.origin ?? o.hosts.home.replace(/\/$/, "");
  const { id } = await upsertFan(writer, {
    artistId, email: b.email, cities: await citiesFor(writer, undefined), showIds: [], source: "list",
    consent: { text: consentText(o.name), at: now.toISOString(), page },
  });
  // Past the day's Kit allowance the fan is kept and waits for "Send to Kit again" (fans.retryKit); the address is never dropped.
  if (n <= LIMITS.kitDay) await sendFanToKit(writer, id, page);
  return done;
}
