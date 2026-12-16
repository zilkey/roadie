import { test, before, after, beforeEach } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startAll } from "../../fakes/run-all";
import assert from "node:assert/strict";
import { registry } from "@/server/commands/registry";
import { newRunId, type Ctx } from "@/server/ctx";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { resetFakeHosting, fakeServe } from "@/server/integrations/hosting";
import { gmailClient } from "@/server/integrations/gmail";
import { firestore } from "@/server/admin";
import { USAGE } from "@/server/usage";
import { createMessage, createSiteDoc, listMessages, refs, saveAsset } from "@/server/sites/store";
import { confirmContact, contact, subscribe, sendingMailboxes, CONFIRM_MS, LIMITS, type Visitor } from "@/server/sites/forms";
import { refreshSite } from "@/server/sites/refresh";
import { fakeHostingState } from "@/server/integrations/hosting";
import { signUrl } from "@/server/signedUrl";
import { GET as image } from "@/app/api/sites/img/[artistId]/[sha]/route";
import { POST } from "@/app/api/site-forms/[artistId]/[form]/route";
import { isEligible } from "@/server/assistant/policy";
import { resetEmulators, makeUser, makeArtist, TEST_ARTIST } from "./helpers";

// docs/designs/sites/forms-email.md: the public contact form and Roadie's own signup, end to end on the fakes.

let ctx: Ctx;
let stop: () => Promise<void>;
let dir: string;
let gmailUrl: string;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "fakes-"));
  const s = await startAll({ dataDir: dir, ephemeral: true });
  stop = s.close;
  gmailUrl = s.running["fake-gmail"].url;
  process.env.GMAIL_BASE_URL = gmailUrl;
});
after(async () => { await stop(); fs.rmSync(dir, { recursive: true, force: true }); });
const cmd = async (name: string, input: unknown, c: Ctx = ctx) => {
  const x = registry[name];
  return (await x.run(c, x.input.parse(input))) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const visitor = (o: Partial<{ origin: string | null; forwardedFor: string | null; now: Date }> = {}) => ({ origin: "https://ingrid.web.app", forwardedFor: null, ...o });
const hello = { name: "Fan\r\nBcc: x@y.z", email: "fan@example.com", message: "Play our bar?" };
/** What a visitor's browser does: post the form, then (for a message let through) the "Sending…" page posts its check back. */
const send = async (artistId: string, fields: Record<string, string>, v: Visitor) => {
  const r = await contact(artistId, fields, v);
  return r.check ? confirmContact(artistId, { id: r.check.id, token: r.check.token }, { ...v, origin: "https://app.example.com" }) : r;
};
const sent = async () => (await gmailClient().listMessages()).filter((m) => m.subject.startsWith("Website message"));

const gmailFails = (body: object) => fetch(`${gmailUrl}/__fail`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const dayDoc = (now = new Date()) => firestore().collection(USAGE).doc(`siteForms_${TEST_ARTIST}_${now.toISOString().slice(0, 10)}`);

beforeEach(async () => {
  await resetEmulators();
  resetFakeHosting();
  await fetch(`${gmailUrl}/__reset`, { method: "POST" });
  await makeArtist("Ingrid Avison", "ingrid-avison");
  const a = await makeUser("ingrid@example.com", "admin", { name: "Ingrid" });
  ctx = { uid: a.uid, role: "admin", artistId: TEST_ARTIST, via: "app", runId: newRunId() };
  await createSiteDoc(TEST_ARTIST, "Ingrid Avison", { project: "demo", liveSite: "ingrid", stagingSite: "ingrid-staging" }, a.uid);
});

test("a message is stored, emailed to the chosen address with Reply-To the visitor, and redirects back to the site", async () => {
  await cmd("site.settings.update", { contactEmail: "Band@Example.com" });
  const before = (await sent()).length;
  const r = await send(TEST_ARTIST, hello, visitor());
  assert.equal(r.redirect, "https://ingrid.web.app/message-sent");
  const mail = (await sent()).slice(before);
  assert.equal(mail.length, 1);
  assert.deepEqual(mail[0].to, ["band@example.com"]);
  assert.equal(mail[0].account, "ingrid@example.com");
  assert.equal((mail[0] as { replyTo?: string }).replyTo, "fan@example.com");
  assert.doesNotMatch(mail[0].subject, /[\r\n]/);
  const [m] = await listMessages(TEST_ARTIST);
  assert.equal(m.state, "sent");
  assert.equal(m.to, "band@example.com");
  assert.equal((await cmd("site.forms", {})).messages.length, 1);
  // the same words again today: kept once, mailed once
  await send(TEST_ARTIST, hello, visitor());
  assert.equal((await listMessages(TEST_ARTIST)).length, 1);
  assert.equal((await sent()).length, before + 1);
});

test("spam is kept, never emailed: a filled honeypot and a message full of links are both stored as spam", async () => {
  const before = (await sent()).length;
  assert.ok((await send(TEST_ARTIST, { ...hello, website: "http://spam" }, visitor())).redirect);
  await send(TEST_ARTIST, { ...hello, message: "http://a http://b http://c http://d" }, visitor());
  assert.deepEqual((await listMessages(TEST_ARTIST)).map((m) => [m.state, m.why]).sort(), [["spam", "honeypot"], ["spam", "links"]]);
  assert.equal((await sent()).length, before);
  // spam is listed for the admin to read, and is not what the alert is about
  assert.deepEqual(await cmd("site.forms.alert", {}), { new: 0, notEmailed: 0 });
  await assert.rejects(cmd("site.forms.resend", { id: (await listMessages(TEST_ARTIST))[0].id }), /looks like spam/);
});

test("an admin deletes a message, or all the spam at once: they leave the list and the alert, and the docs are kept", async () => {
  await send(TEST_ARTIST, hello, visitor());
  await send(TEST_ARTIST, { ...hello, message: "Buy now", website: "http://spam" }, visitor());
  await send(TEST_ARTIST, { ...hello, message: "http://a http://b http://c http://d" }, visitor());
  const rows = await listMessages(TEST_ARTIST);
  assert.equal(rows.length, 3);
  const real = rows.find((m) => m.state === "sent")!;
  assert.deepEqual(await cmd("site.forms.delete", { spam: true }), { deleted: 2 });
  assert.deepEqual((await listMessages(TEST_ARTIST)).map((m) => m.id), [real.id]);
  assert.deepEqual(await cmd("site.forms.delete", { spam: true }), { deleted: 0 });
  assert.deepEqual(await cmd("site.forms.alert", {}), { new: 1, notEmailed: 0 });
  assert.deepEqual(await cmd("site.forms.delete", { ids: [real.id] }), { deleted: 1 });
  assert.deepEqual((await cmd("site.forms", {})).messages, []);
  assert.deepEqual(await cmd("site.forms.alert", {}), { new: 0, notEmailed: 0 });
  // soft: the doc is still there, marked deleted; a Resend or the same words again today don't bring it back
  const doc = (await (await refs(TEST_ARTIST)).messages.doc(real.id).get()).data()!;
  assert.ok(doc.deletedAt);
  assert.equal(doc.updatedBy, ctx.uid);
  await assert.rejects(cmd("site.forms.resend", { id: real.id }), /gone/);
  await send(TEST_ARTIST, hello, visitor());
  assert.deepEqual(await listMessages(TEST_ARTIST), []);
  // admins only, and it says which
  const member = await makeUser("m2@example.com", "member");
  await assert.rejects(cmd("site.forms.delete", { ids: [real.id] }, { ...ctx, uid: member.uid, role: "member" }), (e: AppError) => e.status === 403);
  assert.throws(() => registry["site.forms.delete"].input.parse({}));
});

test("the list skips deleted messages page by page, so a flood of deleted spam never hides the real ones", async () => {
  const col = (await refs(TEST_ARTIST)).messages;
  const now = Date.now();
  for (let i = 0; i < 120; i += 1) await createMessage(TEST_ARTIST, i.toString(16).padStart(40, "c"), { artistId: TEST_ARTIST, name: "Bot", email: "bot@example.com", message: `spam ${i}`, at: now - i, state: "spam", why: "links" });
  await createMessage(TEST_ARTIST, "e".repeat(40), { artistId: TEST_ARTIST, name: "Fan", email: "fan@example.com", message: "Real", at: now - 1000, state: "sent" });
  assert.deepEqual(await cmd("site.forms.delete", { spam: true }), { deleted: 120 });
  assert.deepEqual((await listMessages(TEST_ARTIST, 50)).map((m) => m.message), ["Real"]);
  assert.equal((await col.get()).size, 121);
});

test("a message is sent only once the visitor's browser confirms it: a bot that just posts the form leaves it as spam", async () => {
  const before = (await sent()).length;
  const r = await contact(TEST_ARTIST, hello, visitor());
  assert.ok(r.check);
  assert.equal(r.check.origin, "https://ingrid.web.app");
  let [m] = await listMessages(TEST_ARTIST);
  assert.deepEqual([m.state, m.why], ["spam", "unconfirmed"]);
  assert.deepEqual(await cmd("site.forms.alert", {}), { new: 0, notEmailed: 0 }, "an unconfirmed message isn't news");
  assert.equal((await cmd("site.forms", {})).messages[0].why, "unconfirmed");
  // the same words again: the same check, still one message
  assert.equal((await contact(TEST_ARTIST, hello, visitor())).check?.token, r.check.token);
  // a wrong token, or a made-up id, sends nothing
  for (const f of [{ id: r.check.id, token: "x".repeat(32) }, { id: "f".repeat(40), token: r.check.token }, { id: "../x", token: "y" }]) {
    await assert.rejects(confirmContact(TEST_ARTIST, f, visitor()), (e: AppError) => e.status === 400);
  }
  assert.equal((await sent()).length, before);
  // the right one sends it, once, and a second post of it is answered the same
  const ok = { id: r.check.id, token: r.check.token };
  assert.equal((await confirmContact(TEST_ARTIST, ok, visitor())).redirect, "https://ingrid.web.app/message-sent");
  assert.equal((await confirmContact(TEST_ARTIST, ok, visitor())).redirect, "https://ingrid.web.app/message-sent");
  [m] = await listMessages(TEST_ARTIST);
  assert.deepEqual([m.state, m.why], ["sent", undefined]);
  assert.equal((await sent()).length, before + 1);
  assert.deepEqual(await cmd("site.forms.alert", {}), { new: 1, notEmailed: 0 });

  // too late: a check older than CONFIRM_MS sends nothing
  const old = await contact(TEST_ARTIST, { ...hello, message: "Old" }, visitor({ now: new Date(Date.now() - CONFIRM_MS - 60_000) }));
  await assert.rejects(confirmContact(TEST_ARTIST, { id: old.check!.id, token: old.check!.token }, visitor()), /send it again/);
  assert.equal((await sent()).length, before + 1);
  // no Origin: confirmed all the same, and answered with Roadie's own page
  const bare = await contact(TEST_ARTIST, { ...hello, message: "Bare" }, visitor({ origin: null }));
  assert.equal(bare.check!.origin, null);
  assert.equal((await confirmContact(TEST_ARTIST, { id: bare.check!.id, token: bare.check!.token }, visitor({ origin: null }))).redirect, null);
  assert.equal((await sent()).length, before + 2);
});

test("a link in the name is spam, and asks for no confirming", async () => {
  const r = await contact(TEST_ARTIST, { ...hello, name: "Cheap SEO https://spam.example" }, visitor());
  assert.equal(r.check, undefined);
  assert.ok(r.redirect);
  const [m] = await listMessages(TEST_ARTIST);
  assert.deepEqual([m.state, m.why, m.check], ["spam", "links", undefined]);
});

test("the Origin: another site's page is refused, a missing or null one gets Roadie's own page, and nothing redirects off the site", async () => {
  for (const post of [contact, subscribe]) {
    await assert.rejects(post(TEST_ARTIST, { ...hello }, visitor({ origin: "https://evil.example.com" })), (e: AppError) => e.status === 403);
    await assert.rejects(post(TEST_ARTIST, { ...hello }, visitor({ origin: "http://ingrid.web.app" })), (e: AppError) => e.status === 403);
  }
  assert.equal((await listMessages(TEST_ARTIST)).length, 0);
  assert.equal((await send(TEST_ARTIST, hello, visitor({ origin: null }))).redirect, null);
  assert.equal((await send(TEST_ARTIST, { ...hello, message: "again" }, visitor({ origin: "null" }))).redirect, null);
  const mail = await sent();
  // the email says where it came from only when that is one of the site's own hosts
  assert.ok(mail.every((m) => !/Sent from/.test(m.body)));
  await send(TEST_ARTIST, { ...hello, message: "third" }, visitor());
  assert.match((await sent()).find((m) => /third/.test(m.body))!.body, /Sent from https:\/\/ingrid\.web\.app/);
});

test("the custom domain is the published one: an unpublished site.json can't add a host", async () => {
  await cmd("site.write", { path: "index.html", body: "<h1>Hi</h1><roadie-contact></roadie-contact>" });
  await cmd("site.write", { path: "site.json", body: JSON.stringify({ title: "x", canonicalHost: "ingridavison.com" }) });
  await cmd("site.publish", { site: "live" });
  await cmd("site.write", { path: "site.json", body: JSON.stringify({ title: "x", canonicalHost: "evil.example.com" }) });
  const r = await send(TEST_ARTIST, hello, visitor({ origin: "https://www.ingridavison.com" }));
  assert.equal(r.redirect, "https://www.ingridavison.com/message-sent");
  assert.equal(r.home, "https://ingridavison.com/");
  await assert.rejects(send(TEST_ARTIST, { ...hello, message: "x" }, visitor({ origin: "https://evil.example.com" })), (e: AppError) => e.status === 403);
});

test("validation, and an unknown artist", async () => {
  await assert.rejects(send(TEST_ARTIST, { ...hello, email: "nope" }, visitor()), (e: AppError) => e.status === 400);
  await assert.rejects(send(TEST_ARTIST, { name: "x" }, visitor()), /Fill in every field/);
  await assert.rejects(send("nobody", hello, visitor()), (e: AppError) => e.status === 404);
});

test("the per-visitor limit is counted per artist and form, in its own small doc", async () => {
  await db.update(ctx, "artists", TEST_ARTIST, { features: { fans: true, sites: true } });
  const from = visitor({ forwardedFor: "9.9.9.9, 10.0.0.1" });
  for (let i = 0; i < LIMITS.contactIpHour; i++) await send(TEST_ARTIST, { ...hello, message: `n${i}` }, from);
  await assert.rejects(send(TEST_ARTIST, { ...hello, message: "one more" }, from), (e: AppError) => e.status === 429);
  assert.equal((await listMessages(TEST_ARTIST)).length, LIMITS.contactIpHour, "nothing is read or stored past the limit");
  // the same address can still sign up (a venue's wifi), up to the signup form's own, higher limit
  for (let i = 0; i < LIMITS.contactIpHour + 1; i++) await subscribe(TEST_ARTIST, { email: `f${i}@example.com` }, from);
  // another address isn't slowed, and another artist's counter is another doc
  await send(TEST_ARTIST, { ...hello, message: "someone else" }, visitor({ forwardedFor: "8.8.8.8, 10.0.0.1" }));
  const ids = (await firestore().collection(USAGE).get()).docs.map((d) => d.id).filter((id) => id.startsWith("siteFormIp_"));
  assert.equal(ids.length, 4, "an hour and a day doc for each of the two addresses");
  assert.ok(ids.every((id) => id.startsWith(`siteFormIp_${TEST_ARTIST}_`)));
  await assert.rejects(send("another-artist", hello, from), (e: AppError) => e.status === 404, "another artist's form isn't limited by this one");
});

test("a message whose email fails is kept as failed; the visitor sending it again, or an admin's Resend, emails it", async () => {
  await gmailFails({ status: 500 });
  const before = (await sent()).length;
  assert.ok((await send(TEST_ARTIST, hello, visitor())).redirect, "the visitor isn't told about our mail trouble");
  let [m] = await listMessages(TEST_ARTIST);
  assert.equal(m.state, "failed");
  assert.match(m.error!, /ingrid@example\.com/);
  assert.deepEqual(await cmd("site.forms.alert", {}), { new: 1, notEmailed: 1 });
  assert.equal((await cmd("site.forms", {})).messages[0].resend, true);
  // the same message again while Gmail is still down: still one message, still failed
  await send(TEST_ARTIST, hello, visitor());
  assert.deepEqual((await listMessages(TEST_ARTIST)).map((x) => x.state), ["failed"]);
  await gmailFails({});
  // the visitor tries once more: this time it goes
  await send(TEST_ARTIST, hello, visitor());
  [m] = await listMessages(TEST_ARTIST);
  assert.deepEqual([m.state, m.error, m.to], ["sent", undefined, "ingrid@example.com"]);
  assert.equal((await sent()).length, before + 1);
  await assert.rejects(cmd("site.forms.resend", { id: m.id }), /already emailed/);

  // Resend, from Website › Forms
  await gmailFails({ status: 500 });
  await send(TEST_ARTIST, { ...hello, message: "Second" }, visitor());
  const failed = (await listMessages(TEST_ARTIST)).find((x) => x.state === "failed")!;
  assert.equal((await cmd("site.forms.resend", { id: failed.id })).state, "failed");
  await gmailFails({});
  assert.deepEqual(await cmd("site.forms.resend", { id: failed.id }), { id: failed.id, state: "sent", to: "ingrid@example.com" });
  assert.equal((await sent()).length, before + 2);
});

test("a send that was cut off (still pending a minute later) is sent by the next try; a fresh pending one is left alone", async () => {
  const before = (await sent()).length;
  const old = Date.now() - 5 * 60_000;
  await createMessage(TEST_ARTIST, "a".repeat(40), { artistId: TEST_ARTIST, name: "Cut", email: "cut@example.com", message: "Off", at: old, state: "pending" });
  await (await refs(TEST_ARTIST)).messages.doc("a".repeat(40)).update({ updatedAt: new Date(old) });
  await createMessage(TEST_ARTIST, "b".repeat(40), { artistId: TEST_ARTIST, name: "Now", email: "now@example.com", message: "Sending", at: Date.now(), state: "pending" });
  const rows = (await cmd("site.forms", {})).messages as { id: string; resend: boolean }[];
  assert.deepEqual(rows.map((r) => [r.id[0], r.resend]), [["b", false], ["a", true]]);
  assert.deepEqual(await cmd("site.forms.alert", {}), { new: 2, notEmailed: 1 });
  await assert.rejects(cmd("site.forms.resend", { id: "b".repeat(40) }), /being sent now/);
  assert.equal((await cmd("site.forms.resend", { id: "a".repeat(40) })).state, "sent");
  assert.equal((await sent()).length, before + 1);
});

test("the email falls through to the next admin's mailbox, and a timed-out send is not tried twice", async () => {
  await makeUser("jeff@example.com", "admin", { name: "Jeff" });
  const [first, second] = await sendingMailboxes(TEST_ARTIST);
  assert.ok(first && second);
  await gmailFails({ from: first, status: 403 });
  await send(TEST_ARTIST, hello, visitor());
  const [m] = await listMessages(TEST_ARTIST);
  assert.deepEqual([m.state, m.to], ["sent", second]);
  assert.equal((await sent()).at(-1)!.account, second);

  // Gmail answers late: the message is marked not emailed, and the next mailbox isn't tried (the first send may still arrive)
  const before = (await sent()).length;
  const was = LIMITS.sendTimeoutMs;
  LIMITS.sendTimeoutMs = 100;
  try {
    await gmailFails({ from: first, delayMs: 600 });
    await send(TEST_ARTIST, { ...hello, message: "Slow" }, visitor());
    const slow = (await listMessages(TEST_ARTIST)).find((x) => x.message === "Slow")!;
    assert.equal(slow.state, "failed");
    assert.match(slow.error!, /took too long/);
    await new Promise((r) => setTimeout(r, 800));
    assert.deepEqual((await sent()).slice(before).map((x) => x.account), [first], "sent once, by the mailbox that was slow");
  } finally { LIMITS.sendTimeoutMs = was; await gmailFails({}); }
});

test("the alert counts what this admin hasn't seen; opening Forms clears it, for them only", async () => {
  const jeff = await makeUser("jeff@example.com", "admin", { name: "Jeff" });
  const jeffCtx: Ctx = { ...ctx, uid: jeff.uid };
  const member = await makeUser("m@example.com", "member");
  await send(TEST_ARTIST, hello, visitor());
  assert.deepEqual(await cmd("site.forms.alert", {}), { new: 1, notEmailed: 0 });
  assert.deepEqual(await cmd("site.forms.seen", {}), { seen: true });
  assert.deepEqual(await cmd("site.forms.alert", {}), { new: 0, notEmailed: 0 });
  assert.deepEqual(await cmd("site.forms.alert", {}, jeffCtx), { new: 1, notEmailed: 0 });
  await new Promise((r) => setTimeout(r, 5));
  await send(TEST_ARTIST, { ...hello, message: "Another" }, visitor());
  assert.deepEqual(await cmd("site.forms.alert", {}), { new: 1, notEmailed: 0 });
  await assert.rejects(cmd("site.forms.alert", {}, { ...ctx, uid: member.uid, role: "member" }), (e: AppError) => e.status === 403);
});

test("the day's caps: past the email cap a message is kept and not emailed; past the flood guard it is still kept, and the visitor is told", async () => {
  const before = (await sent()).length;
  await dayDoc().set({ emails: LIMITS.emailsDay }, { merge: true });
  assert.ok((await send(TEST_ARTIST, hello, visitor())).redirect);
  let rows = await listMessages(TEST_ARTIST);
  assert.equal(rows[0].state, "failed");
  assert.match(rows[0].error!, /not emailed/);
  await dayDoc().set({ stored: LIMITS.storedDay }, { merge: true });
  await assert.rejects(send(TEST_ARTIST, { ...hello, message: "Flood" }, visitor()), (e: AppError) => e.status === 429);
  rows = await listMessages(TEST_ARTIST);
  assert.equal(rows.length, 2, "kept all the same");
  assert.ok(rows.every((m) => m.state === "failed"));
  assert.equal((await sent()).length, before);
  // an admin can still send them
  assert.equal((await cmd("site.forms.resend", { id: rows[0].id })).state, "sent");
});

test("signup without a provider: only when the fan list is on; the address lands on it with consent", async () => {
  await assert.rejects(subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor()), (e: AppError) => e.status === 404);
  await db.update(ctx, "artists", TEST_ARTIST, { features: { fans: true, sites: true } });
  const r = await subscribe(TEST_ARTIST, { email: "A@Example.com" }, visitor());
  assert.equal(r.redirect, "https://ingrid.web.app/subscribed");
  const [fan] = await db.list(ctx, "fans");
  assert.equal(fan.email, "a@example.com");
  assert.match(fan.consent.text, /Get emails from Ingrid Avison/);
  assert.equal(fan.consent.page, "https://ingrid.web.app");
  assert.equal((await cmd("fans.list", {})).fans[0].kitWaiting, false, "no Kit connected: nothing is waiting for it");
});

test("the staging site's forms: a signup there is a try-out that saves nothing; a contact message is real", async () => {
  await db.update(ctx, "artists", TEST_ARTIST, { features: { fans: true, sites: true } });
  const staging = visitor({ origin: "https://ingrid-staging.web.app" });
  assert.equal((await subscribe(TEST_ARTIST, { email: "a@example.com" }, staging)).redirect, "https://ingrid-staging.web.app/subscribed");
  assert.equal((await db.list(ctx, "fans")).length, 0);
  await assert.rejects(subscribe(TEST_ARTIST, { email: "nope" }, staging), (e: AppError) => e.status === 400, "it still checks what was typed");
  assert.equal((await send(TEST_ARTIST, hello, staging)).redirect, "https://ingrid-staging.web.app/message-sent");
  assert.equal((await listMessages(TEST_ARTIST))[0].state, "sent");
});

test("a signup past the day's Kit allowance is still saved to Fans; only past the flood guard is it refused", async () => {
  await db.update(ctx, "artists", TEST_ARTIST, { features: { fans: true, sites: true } });
  await dayDoc().set({ signups: LIMITS.kitDay }, { merge: true });
  assert.ok((await subscribe(TEST_ARTIST, { email: "late@example.com" }, visitor())).redirect);
  assert.deepEqual((await db.list(ctx, "fans")).map((f) => f.email), ["late@example.com"]);
  await dayDoc().set({ signups: LIMITS.storedDay }, { merge: true });
  await assert.rejects(subscribe(TEST_ARTIST, { email: "flood@example.com" }, visitor()), (e: AppError) => e.status === 429);
});

test("the route takes a plain form post: \"Sending…\", whose confirm 303s back to the site; an error page otherwise", async () => {
  const post = (body: string, headers: Record<string, string> = {}, form = "contact") =>
    POST(new Request(`http://x/api/site-forms/${TEST_ARTIST}/${form}`, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://ingrid-staging.web.app", ...headers } }),
      { params: Promise.resolve({ artistId: TEST_ARTIST, form }) });
  // the message: "Sending…", whose script (allowed by its nonce) posts the check back; the check is in no form field
  const ok = await post(new URLSearchParams({ ...hello, website: "" }).toString());
  assert.equal(ok.status, 200);
  const html = await ok.text();
  assert.match(html, /Sending…/);
  assert.match(html, new RegExp(`<form id="f" method="post" action="/api/site-forms/${TEST_ARTIST}/confirm"></form>`));
  assert.doesNotMatch(html, /<input/);
  const policy = ok.headers.get("content-security-policy")!;
  const nonce = /script-src 'nonce-([^']+)'/.exec(policy)![1];
  assert.match(html, new RegExp(`<script nonce="${nonce.replace(/[+/]/g, "\\$&")}">`));
  assert.match(policy, /form-action 'self' https:\/\/ingrid-staging\.web\.app/);
  const check = JSON.parse(/var d=(\{[^}]*\})/.exec(html)![1]) as { id: string; token: string };
  assert.equal((await listMessages(TEST_ARTIST))[0].state, "spam", "not sent until the browser confirms it");
  const done = await post(new URLSearchParams(check).toString(), { origin: "http://x" }, "confirm");
  assert.equal(done.status, 303);
  assert.equal(done.headers.get("location"), "https://ingrid-staging.web.app/message-sent");
  assert.equal((await listMessages(TEST_ARTIST))[0].state, "sent");
  assert.equal((await post(new URLSearchParams({ ...check, token: "nope" }).toString(), {}, "confirm")).status, 400);
  const bad = await post("name=x");
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /Fill in every field/);
  assert.equal((await post("{}", { "content-type": "application/json" })).status, 415);
  assert.equal((await post("a=1", {}, "nope")).status, 404);
  assert.equal((await post("a=1", { origin: "https://evil.example.com" })).status, 403);
  // too large: by its Content-Length, and by what actually arrives when the header is missing or wrong
  const big = `message=${"x".repeat(70_000)}`;
  assert.equal((await post(big)).status, 413);
  const stream = new ReadableStream({ start(c) { for (let i = 0; i < 70; i++) c.enqueue(new TextEncoder().encode("x".repeat(1000))); c.close(); } });
  const lying = await POST(new Request(`http://x/api/site-forms/${TEST_ARTIST}/contact`, { method: "POST", body: stream, duplex: "half", headers: { "content-type": "application/x-www-form-urlencoded", "content-length": "10" } } as RequestInit),
    { params: Promise.resolve({ artistId: TEST_ARTIST, form: "contact" }) });
  assert.equal(lying.status, 413);
  // a 5,000-character message in a script that takes 3 bytes a character, form-encoded, still fits
  const long = await post(new URLSearchParams({ ...hello, message: "あ".repeat(5000) }).toString());
  assert.equal(long.status, 200);
});

test("a refresh that fails is recorded on the site and reported, so the cron run goes red", async () => {
  await cmd("site.write", { path: "index.html", body: "<h1>Hi</h1><roadie-shows></roadie-shows>" });
  await cmd("site.publish", { site: "live" });
  await db.update(ctx, "artists", TEST_ARTIST, { publicName: "Ingrid A." });
  fakeHostingState().failNext.release = "Hosting is down";
  const r = await refreshSite(TEST_ARTIST);
  assert.match(r.error ?? "", /Hosting is down/);
  assert.match((await cmd("site.status", {})).lastError, /refresh failed.*Hosting is down/);
});

test("a website image is served sandboxed: an SVG opened on its own can't run script", async () => {
  const sha = await saveAsset(TEST_ARTIST, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"), "image/svg+xml", "a.svg", ctx.uid, ctx.runId);
  const res = await image(new Request(`http://x/api/sites/img/${TEST_ARTIST}/${sha}?${new URLSearchParams(signUrl("siteImg", TEST_ARTIST, sha, "0"))}`), { params: Promise.resolve({ artistId: TEST_ARTIST, sha }) });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-security-policy")!, /sandbox/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
});

test("published: the page's form posts to this artist, and form-action allows the app", async () => {
  await cmd("site.write", { path: "index.html", body: "<h1>Hi</h1><roadie-contact></roadie-contact>" });
  await cmd("site.publish", { site: "live" });
  assert.match((await fakeServe("ingrid", "/"))!, new RegExp(`/api/site-forms/${TEST_ARTIST}/contact`));
  assert.match((await fakeServe("ingrid", "/message-sent"))!, /Message sent/);
  assert.ok(!(await fakeServe("ingrid", "/check-email")), "no signup form, no signup pages");
});

test("Roadie and MCP never see the forms or the messages", () => {
  for (const n of ["site.forms", "site.forms.resend", "site.forms.alert", "site.forms.seen"]) {
    assert.equal(isEligible(n, "admin"), false, n);
    assert.deepEqual(registry[n].roles, ["admin"], n);
  }
});
