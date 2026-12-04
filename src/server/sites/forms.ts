/**
 * The public side of a site's forms (docs/designs/sites/forms-email.md): the contact form, and the signup form when the artist
 * has no list provider. No login. Everything a visitor sends is checked here: honeypot, per-IP and per-artist limits, lengths.
 * A message is stored first, then emailed from the artist's own Gmail (booking mailbox, else an admin's), so a mail failure
 * loses nothing. Where the visitor is sent afterwards is only ever one of the site's own hosts.
 */
import { createHash } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { firestore } from "../admin";
import { AppError } from "../errors";
import { importCtx, newRunId } from "../ctx";
import { db } from "../db";
import { artistFlags } from "../platform";
import { bookingMailOf } from "../google/band";
import { getGrant } from "../google/grants";
import { gmailClient } from "../integrations/gmail";
import { hostingClient } from "../integrations/hosting";
import { clientIp, ipKey, USAGE } from "../usage";
import { citiesFor, upsertFan } from "../fans";
import { sendFanToKit } from "../kit/signup";
import { appUrl } from "@/lib/app-url";
import { roleIn } from "@/schema/users";
import { consentText, HONEYPOT, parseConfig } from "./render";
import { createMessage, draftFile, readSite, settleMessage, type SiteDoc } from "./store";

export const LIMITS = { ipHour: 5, ipDay: 20, messagesDay: 100, emailsDay: 30, signupsDay: 200, links: 3 };
const SEND_TIMEOUT_MS = 10_000;

const email = z.string().trim().max(254).pipe(z.string().email("Enter a valid email address"));
const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
export const ContactBody = z.object({
  name: z.string().transform(oneLine).pipe(z.string().min(1, "Enter your name").max(100, "That name is too long")),
  email,
  message: z.string().trim().min(1, "Write a message").max(5000, "That message is too long: keep it under 5,000 characters"),
});
export const SiteSignupBody = z.object({ email });

export interface Visitor { origin: string | null; forwardedFor: string | null; now?: Date }
export interface FormResult { artistName: string; redirect: string | null; home: string; /** Signup: Kit has emailed a confirmation link. */ confirm?: boolean }

const parse = <T>(schema: z.ZodType<T>, fields: Record<string, string>): T => {
  const r = schema.safeParse(fields);
  if (!r.success) throw new AppError("invalid_input", r.error.issues[0]?.path.length && !fields[String(r.error.issues[0].path[0])] ? "Fill in every field" : r.error.issues[0].message, 400);
  return r.data;
};

/** The site's own public hosts: the only places a visitor is redirected to. */
async function hostsOf(site: SiteDoc): Promise<{ all: string[]; home: string }> {
  const api = hostingClient();
  const own = [site.hosting.liveSite, site.hosting.stagingSite].flatMap((s) => [api.hostOf(s), api.hostOf(s).replace(/\.web\.app$/, ".firebaseapp.com")]);
  const ctx = importCtx(site.artistId, "system");
  const canonical = parseConfig((await draftFile(ctx, "site.json"))?.body).canonicalHost;
  const more = canonical ? [canonical, `www.${canonical}`, `staging.${canonical}`] : [];
  return { all: [...own, ...more], home: `https://${canonical || api.hostOf(site.hosting.liveSite)}/` };
}

async function open(artistId: string) {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(artistId)) throw new AppError("not_found", "Not found", 404);
  const site = await readSite(artistId);
  if (!site || (await artistFlags(artistId)).suspended) throw new AppError("not_found", "Not found", 404);
  const ctx = importCtx(artistId, "system");
  const artist = await db.get(ctx, "artists", artistId);
  if (!artist) throw new AppError("not_found", "Not found", 404);
  return { site, artist, ctx, name: String(artist.publicName || artist.name) };
}

async function resultFor(site: SiteDoc, name: string, v: Visitor, page: "message-sent" | "subscribed"): Promise<FormResult> {
  const { all, home } = await hostsOf(site);
  let host = "";
  try { const u = new URL(v.origin ?? ""); if (u.protocol === "https:") host = u.host; } catch { /* no Origin, or "null" */ }
  return { artistName: name, home, redirect: host && all.includes(host) ? `https://${host}/${page}` : null };
}

/** Add one to a day's (or hour's) counter and answer the new value. Counters expire (TTL on usage.expiresAt). */
async function bump(id: string, field: string, now: Date): Promise<number> {
  const ref = firestore().collection(USAGE).doc(id);
  return firestore().runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data() ?? {};
    const n = field.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], d);
    const patch = field.split(".").reduceRight<unknown>((v, k) => ({ [k]: v }), FieldValue.increment(1)) as Record<string, unknown>;
    tx.set(ref, { ...patch, updatedAt: Timestamp.fromDate(now), expiresAt: Timestamp.fromMillis(now.getTime() + 2 * 86_400_000) }, { merge: true });
    return Number(n ?? 0) + 1;
  });
}

const SLOW_DOWN = "Too many tries from your connection. Try again later.";
async function checkIp(v: Visitor, now: Date) {
  const ip = clientIp(v.forwardedFor);
  if (!ip) return; // local dev and tests: no proxy in front
  const k = ipKey(ip), iso = now.toISOString();
  if ((await bump(`siteForm_${iso.slice(0, 13)}`, `byIp.${k}`, now)) > LIMITS.ipHour) throw new AppError("limit_reached", SLOW_DOWN, 429);
  if ((await bump(`siteFormDay_${iso.slice(0, 10)}`, `byIp.${k}`, now)) > LIMITS.ipDay) throw new AppError("limit_reached", SLOW_DOWN, 429);
}
const dayId = (artistId: string, now: Date) => `siteForms_${artistId}_${now.toISOString().slice(0, 10)}`;

/** The mailboxes that can send for this artist: the booking mailbox, else each admin who connected Gmail. */
export async function sendingMailboxes(artistId: string): Promise<string[]> {
  const booking = await bookingMailOf(artistId);
  if (booking) return [booking.email];
  const users = await db.list(importCtx(artistId, "system"), "users", (q) => q.where("artistIds", "array-contains", artistId));
  const admins = users.filter((u) => !u.deletedAt && roleIn(u, artistId) === "admin").sort((a, b) => a.id.localeCompare(b.id));
  const real = !!process.env.GOOGLE_OAUTH_CLIENT_ID && !process.env.GMAIL_BASE_URL;
  // Dev and tests: the fake Gmail sends from any address, with no grant.
  if (!real) return admins.map((u) => u.email as string);
  const grants = await Promise.all(admins.map((u) => getGrant(u.id)));
  return grants.flatMap((g) => (g?.features.includes("gmail") ? [g.googleEmail] : []));
}

async function deliver(site: SiteDoc, slug: string, m: z.infer<typeof ContactBody>, from: string | undefined): Promise<{ state: "sent" | "failed"; to?: string; error?: string }> {
  const accounts = await sendingMailboxes(site.artistId);
  if (!accounts.length) return { state: "failed", error: "No admin has connected Gmail (Settings > Google)." };
  const body = [
    `${m.name} <${m.email}> wrote through your website:`, "", m.message, "", "—", "Reply to this email to answer them.",
    ...(from ? [`Sent from ${from}`] : []), `All messages: ${appUrl()}/artists/${slug}/website`,
  ].join("\n");
  let error = "";
  for (const account of accounts) {
    const to = site.forms?.contactEmail || account;
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        gmailClient().send({ account, to: [to], replyTo: m.email, subject: `Website message from ${m.name}`, body }),
        new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("Gmail took too long")), SEND_TIMEOUT_MS); }),
      ]);
      return { state: "sent", to };
    } catch (e) {
      error = `${account}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 400);
      console.warn(JSON.stringify({ event: "sites.contactSendFailed", artistId: site.artistId, error }));
    } finally { clearTimeout(timer); }
  }
  return { state: "failed", error };
}

/** The contact form. A filled honeypot is told it worked and nothing is kept. */
export async function contact(artistId: string, fields: Record<string, string>, v: Visitor): Promise<FormResult> {
  const now = v.now ?? new Date();
  const { site, artist, name } = await open(artistId);
  const done = () => resultFor(site, name, v, "message-sent");
  if (fields[HONEYPOT]) return done();
  const m = parse(ContactBody, fields);
  await checkIp(v, now);
  const id = createHash("sha256").update(`${now.toISOString().slice(0, 10)}\n${m.email.toLowerCase()}\n${m.message}`).digest("hex").slice(0, 40);
  if ((await bump(dayId(artistId, now), "messages", now)) > LIMITS.messagesDay) throw new AppError("limit_reached", "This form has had too many messages today. Please try again tomorrow.", 429);
  const from = v.origin && v.origin !== "null" ? v.origin.slice(0, 300) : undefined;
  const spam = (m.message.match(/https?:\/\/|www\./gi)?.length ?? 0) > LIMITS.links;
  const fresh = await createMessage(artistId, id, { artistId, ...m, ...(from ? { from } : {}), at: now.getTime(), state: spam ? "spam" : "pending" });
  if (!fresh || spam) return done();
  const out = (await bump(dayId(artistId, now), "emails", now)) > LIMITS.emailsDay
    ? { state: "failed" as const, error: `Over ${LIMITS.emailsDay} messages today: not emailed.` }
    : await deliver(site, String(artist.slug), m, from);
  await settleMessage(artistId, id, out);
  return done();
}

/**
 * Signup onto the fan list: used when the site names no list provider, or the artist has Kit connected, in which case the address
 * also goes to Kit right away (src/server/kit/signup.ts). Roadie itself never sends to the list.
 */
export async function subscribe(artistId: string, fields: Record<string, string>, v: Visitor): Promise<FormResult> {
  const now = v.now ?? new Date();
  const { site, artist, ctx, name } = await open(artistId);
  if ((artist.features as { fans?: boolean } | undefined)?.fans !== true) throw new AppError("not_found", "This signup isn't set up yet.", 404);
  const done = () => resultFor(site, name, v, "subscribed");
  if (fields[HONEYPOT]) return done();
  const b = parse(SiteSignupBody, fields);
  await checkIp(v, now);
  if ((await bump(dayId(artistId, now), "signups", now)) > LIMITS.signupsDay) throw new AppError("limit_reached", "This form has had too many signups today. Please try again tomorrow.", 429);
  const r = await done();
  const writer = { ...ctx, uid: "public:site", role: "member" as const, via: "app" as const, runId: newRunId(), now };
  const page = r.redirect ? new URL(r.redirect).origin : r.home;
  const { id } = await upsertFan(writer, {
    artistId, email: b.email, cities: await citiesFor(writer, undefined), showIds: [], source: "list",
    consent: { text: consentText(name), at: now.toISOString(), page },
  });
  const kit = await sendFanToKit(writer, id, page);
  return { ...r, confirm: kit.connected && kit.ok && kit.confirm };
}
