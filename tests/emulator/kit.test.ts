import { test, before, after, beforeEach } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { startAll } from "../../fakes/run-all";
import { registry } from "@/server/commands/registry";
import { newRunId, type Ctx } from "@/server/ctx";
import { db } from "@/server/db";
import { firestore } from "@/server/admin";
import { resetFakeHosting, fakeServe } from "@/server/integrations/hosting";
import { createSiteDoc } from "@/server/sites/store";
import { subscribe, LIMITS } from "@/server/sites/forms";
import { signup, SignupBody } from "@/server/fans";
import { USAGE } from "@/server/usage";
import { signKit } from "@/server/kit/webhook";
import { POST as webhook } from "@/app/api/kit-webhooks/[artistId]/route";
import { sweepAllPending, sweepPending } from "@/server/kit/unsubscribe";
import { undoRun } from "@/server/undo";
import { isEligible } from "@/server/assistant/policy";
import { resetEmulators, makeUser, makeArtist, TEST_ARTIST } from "./helpers";

// docs/designs/sites/forms-email.md, "The Kit connection": website signups go into Kit, Kit's webhooks come back. Kit is fakes/fake-kit.

let ctx: Ctx;
let stop: () => Promise<void>;
let dir: string;
let kitUrl: string;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "fakes-"));
  const s = await startAll({ dataDir: dir, ephemeral: true });
  stop = s.close;
  kitUrl = s.running["fake-kit"].url;
  process.env.KIT_BASE_URL = kitUrl;
  process.env.KIT_TOKEN_KEY = Buffer.alloc(32, 5).toString("base64");
  process.env.GMAIL_BASE_URL = s.running["fake-gmail"].url;
  process.env.APP_URL = "https://app.example.com";
});
after(async () => { await stop(); fs.rmSync(dir, { recursive: true, force: true }); });

/* eslint-disable @typescript-eslint/no-explicit-any */
const cmd = async (name: string, input: unknown, c: Ctx = ctx) => {
  const x = registry[name];
  return (await x.run(c, x.input.parse(input))) as Record<string, any>;
};
const kit = async (): Promise<any> => (await fetch(`${kitUrl}/__state`)).json();
const tell = (what: string, body: unknown) => fetch(`${kitUrl}/${what}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const visitor = { origin: "https://ingrid.web.app", forwardedFor: null };
const fan = async () => (await db.list(ctx, "fans"))[0] as any;
const stored = async () => (await firestore().doc(`kitConnections/${TEST_ARTIST}`).get()).data() as any;
const KEY = "kit_test_key_123";

beforeEach(async () => {
  await resetEmulators();
  resetFakeHosting();
  await tell("__reset", {});
  await makeArtist("Ingrid Avison", "ingrid-avison");
  const a = await makeUser("ingrid@example.com", "admin", { name: "Ingrid" });
  ctx = { uid: a.uid, role: "admin", artistId: TEST_ARTIST, via: "app", runId: newRunId() };
  await db.update(ctx, "artists", TEST_ARTIST, { features: { fans: true, sites: true } });
  await createSiteDoc(TEST_ARTIST, "Ingrid Avison", { project: "demo", liveSite: "ingrid", stagingSite: "ingrid-staging" }, a.uid);
});

test("connect: the key is stored encrypted, the one form confirms, and the webhooks are registered once", async () => {
  const out = await cmd("site.kit.connect", { apiKey: KEY });
  assert.deepEqual(out, { account: "Fake Kit account", forms: [{ id: 501, name: "Website signup" }], formId: 501, webhooks: true, webhookError: null, lastDeliveryAt: null, refusing: false });
  const doc = await stored();
  assert.doesNotMatch(JSON.stringify(doc), new RegExp(`${KEY}|whsec_`));
  const [hook] = (await kit()).webhooks;
  assert.equal(hook.url, `https://app.example.com/api/kit-webhooks/${TEST_ARTIST}`);
  assert.deepEqual(hook.events, ["subscriber.activated", "subscriber.unsubscribed", "subscriber.bounced", "subscriber.complained"]);
  await cmd("site.kit.connect", { apiKey: KEY });
  assert.equal((await kit()).webhooks.length, 1);
  const forms = await cmd("site.forms", {});
  assert.equal(forms.signup, "kit");
  assert.doesNotMatch(JSON.stringify(forms), new RegExp(`${KEY}|whsec_`));
  await cmd("site.kit.disconnect", {});
  assert.equal((await kit()).webhooks.length, 0);
  assert.equal(await stored(), undefined);
});

test("connect refuses a key Kit doesn't know, and an artist whose fan list is off", async () => {
  await tell("__fail", { path: "/v4/account", status: 401 });
  await assert.rejects(cmd("site.kit.connect", { apiKey: KEY }), /Kit didn't accept that key/);
  await tell("__fail", {});
  await db.update(ctx, "artists", TEST_ARTIST, { features: { sites: true } });
  await assert.rejects(cmd("site.kit.connect", { apiKey: KEY }), /fan list/);
  assert.equal(await stored(), undefined);
});

test("a website signup goes into Kit right then, lands in Fans, and is not offered for export", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  const r = await subscribe(TEST_ARTIST, { email: "A@Example.com" }, visitor);
  assert.equal(r.redirect, "https://ingrid.web.app/subscribed");
  assert.equal(r.confirm, true);
  const [sub] = (await kit()).subscribers;
  assert.deepEqual([sub.email_address, sub.state, sub.forms], ["a@example.com", "inactive", [501]]);
  const f = await fan();
  assert.ok(f.sentAt);
  assert.deepEqual([f.kit.state, f.kit.id, f.kit.error], ["inactive", sub.id, undefined]);
  assert.equal((await cmd("fans.forExport", {})).total, 0);
  const row = (await cmd("fans.list", {})).fans[0];
  assert.deepEqual([row.kit, row.kitWaiting], [{ state: "inactive", error: null }, false]);
});

test("where a signup lands: the check-your-email page once the site has it, the same whatever Kit knows of the address", async () => {
  await cmd("site.write", { path: "index.html", body: "<h1>Hi</h1><roadie-signup></roadie-signup>" });
  await cmd("site.publish", { site: "live" });
  await cmd("site.kit.connect", { apiKey: KEY });
  const first = await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  assert.equal(first.redirect, "https://ingrid.web.app/check-email");
  assert.match((await fakeServe("ingrid", "/check-email"))!, /Check your email/);
  assert.match((await fakeServe("ingrid", "/subscribed"))!, /You’re on the list/);
  // already confirmed in Kit: the visitor is told the same thing, so the form can't be used to ask who is on the list
  await tell("__state", { email: "a@example.com", state: "active" });
  const again = await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  assert.deepEqual([again.redirect, again.confirm], [first.redirect, first.confirm]);
  const none = await subscribe(TEST_ARTIST, { email: "b@example.com" }, { origin: null, forwardedFor: null });
  assert.deepEqual([none.redirect, none.confirm], [null, true]);
  // staging has no version with that page yet: its own "subscribed" page
  assert.equal((await subscribe(TEST_ARTIST, { email: "c@example.com" }, { ...visitor, origin: "https://ingrid-staging.web.app" })).redirect, "https://ingrid-staging.web.app/subscribed");
  // without Kit nobody is emailed a link, so nobody is told to look for one
  await cmd("site.kit.disconnect", {});
  const plain = await subscribe(TEST_ARTIST, { email: "d@example.com" }, visitor);
  assert.deepEqual([plain.redirect, plain.confirm], ["https://ingrid.web.app/subscribed", false]);
});

test("someone Kit has as unsubscribed, bounced or complained isn't reported as signed up", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  for (const [state, why] of [["cancelled", /unsubscribed/], ["bounced", /bounced/], ["complained", /spam/]] as const) {
    await tell("__state", { email: "a@example.com", state });
    await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
    const f = await fan();
    assert.equal(f.kit.state, state);
    assert.match(f.kit.error, why);
    // Left out of the list and the export, kept under Unsubscribed.
    assert.equal((await cmd("fans.list", {})).count, 0);
    const row = (await cmd("fans.list", { status: "unsubscribed" })).fans[0];
    assert.equal(row.kitWaiting, false, "an unsubscribed fan is never offered to Kit again");
    assert.equal(row.subscription.status, state === "cancelled" ? "unsubscribed" : state);
    assert.equal(row.subscription.by, state === "cancelled" ? "fan" : null);
    assert.equal((await cmd("fans.forExport", {})).total, 0, "Kit has the address: it isn't exported back to it");
  }
  // they resubscribe in Kit: its webhook says active, and the note is gone
  await tell("__state", { email: "a@example.com", state: "active" });
  await deliver("subscriber.activated", "a@example.com");
  assert.deepEqual([(await fan()).kit.state, (await fan()).kit.error], ["active", undefined]);
});

test("no Kit form chosen: nobody is added to Kit unconfirmed; signups wait in Roadie until one is chosen", async () => {
  await tell("__forms", { forms: [{ id: 501, name: "Website signup", archived: false }, { id: 502, name: "Newsletter", archived: false }] });
  const out = await cmd("site.kit.connect", { apiKey: KEY });
  assert.equal(out.formId, null, "two forms: an admin chooses");
  const r = await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  assert.deepEqual([r.redirect, r.confirm], ["https://ingrid.web.app/subscribed", false]);
  assert.equal((await kit()).subscribers.length, 0);
  let f = await fan();
  assert.equal(f.sentAt, undefined);
  assert.match(f.kit.error, /No Kit form is chosen/);
  assert.equal((await cmd("fans.forExport", {})).total, 1);
  // "none" can't be chosen
  assert.throws(() => registry["site.kit.setForm"].input.parse({ formId: null }));
  await assert.rejects(cmd("site.kit.setForm", { formId: 999 }), /no such form/);
  assert.equal((await cmd("site.kit.setForm", { formId: 502 })).formId, 502);
  assert.deepEqual(await cmd("fans.retryKit", {}), { sent: 1, failed: 0, left: 0 });
  const [sub] = (await kit()).subscribers;
  assert.deepEqual([sub.state, sub.forms], ["inactive", [502]]);
  f = await fan();
  assert.ok(f.sentAt);
  assert.equal(f.kit.error, undefined);
  // connecting again keeps the choice
  assert.equal((await cmd("site.kit.connect", { apiKey: KEY })).formId, 502);
});

test("a signup whose try never finished, or that came past the day's Kit allowance, is sent by Put them on the list", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  await firestore().collection(USAGE).doc(`siteForms_${TEST_ARTIST}_${new Date().toISOString().slice(0, 10)}`).set({ signups: LIMITS.kitDay });
  assert.ok((await subscribe(TEST_ARTIST, { email: "late@example.com" }, visitor)).redirect);
  assert.equal((await kit()).subscribers.length, 0, "Kit isn't called past the allowance");
  const f = await fan();
  assert.deepEqual([f.email, f.sentAt, f.kit], ["late@example.com", undefined, undefined]);
  assert.equal((await cmd("fans.list", {})).fans[0].kitWaiting, true);
  assert.equal((await cmd("emailList.get", {})).waiting, 1);
  assert.deepEqual(await cmd("fans.retryKit", {}), { sent: 1, failed: 0, left: 0 });
  assert.deepEqual((await kit()).subscribers.map((x: any) => x.email_address), ["late@example.com"]);
  assert.deepEqual(await cmd("fans.retryKit", {}), { sent: 0, failed: 0, left: 0 });
});

test("replacing a revoked key leaves one webhook in Kit, not an orphan signed with a secret Roadie forgot", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  const old = (await kit()).webhooks[0];
  await tell("__revoke", { key: KEY });
  await cmd("site.kit.connect", { apiKey: "kit_new_key_456" });
  const hooks = (await kit()).webhooks;
  assert.equal(hooks.length, 1);
  assert.notEqual(hooks[0].id, old.id);
  await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  assert.equal((await deliver("subscriber.activated", "a@example.com")).status, 200);
  assert.equal((await deliver("subscriber.unsubscribed", "a@example.com", { secret: old.secret })).status, 401);
});

test("Forms says whether Kit's updates are getting through, not just that they were registered", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  let k = (await cmd("site.forms", {})).kit;
  assert.deepEqual([k.webhooks, k.lastDeliveryAt, k.refusing], [true, null, false]);
  await deliver("subscriber.activated", "a@example.com");
  k = (await cmd("site.forms", {})).kit;
  assert.ok(Date.now() - Date.parse(k.lastDeliveryAt) < 60_000);
  assert.equal(k.refusing, false);
  await new Promise((r) => setTimeout(r, 5));
  await deliver("subscriber.unsubscribed", "a@example.com", { secret: "whsec_someone_else" });
  assert.equal((await cmd("site.forms", {})).kit.refusing, true);
  await new Promise((r) => setTimeout(r, 5));
  await deliver("subscriber.bounced", "a@example.com");
  assert.equal((await cmd("site.forms", {})).kit.refusing, false);
});

/** The scheduler's minute, after the Undo window. */
const later = () => sweepPending(TEST_ARTIST, new Date(Date.now() + 60_000));
const kitState = async (email: string) => (await kit()).subscribers.find((x: any) => x.email_address === email)?.state;
const formsOf = async (email: string) => (await kit()).subscribers.find((x: any) => x.email_address === email).forms.length;

test("unsubscribing a fan marks them at once and tells Kit after the Undo window, or says that Kit still has the address", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  await tell("__state", { email: "a@example.com", state: "active" });
  const gone = await cmd("fans.unsubscribe", { id: (await fan()).id });
  assert.deepEqual([gone.unsubscribed, gone.kit], [true, "queued"]);
  // Roadie reads it at once; Kit hasn't been told, and a sweep inside the window leaves it alone.
  assert.equal((await cmd("fans.list", {})).count, 0);
  assert.deepEqual((await cmd("fans.list", { status: "unsubscribed" })).fans.map((f: any) => [f.subscription.status, f.subscription.by, f.subscription.byName]), [["unsubscribed", "roadie", "Ingrid"]]);
  assert.equal(await kitState("a@example.com"), "active");
  assert.deepEqual(await sweepPending(TEST_ARTIST), { done: 0, failed: 0 });
  assert.equal(await kitState("a@example.com"), "active");
  // After the window the sweep unsubscribes in Kit, once; a second sweep does nothing.
  assert.deepEqual(await later(), { done: 1, failed: 0 });
  assert.equal(await kitState("a@example.com"), "cancelled");
  assert.deepEqual(await later(), { done: 0, failed: 0 });
  assert.ok(!(await fan()).deletedAt);
  assert.equal((await fan()).kit.by, "roadie");

  // Not in Kit: settled with nothing to tell.
  await tell("__fail", { path: "/v4/subscribers", status: 500 });
  assert.equal((await cmd("fans.add", { email: "paper@example.com" })).kit, "failed");
  await tell("__fail", {});
  const paper = (await db.list(ctx, "fans")).find((f: any) => f.email === "paper@example.com") as any;
  assert.equal((await cmd("fans.unsubscribe", { id: paper.id })).kit, "queued");
  assert.deepEqual(await later(), { done: 1, failed: 0 });

  // Kit down: stays queued, Roadie says Kit still has them, and the next minute tries again.
  await subscribe(TEST_ARTIST, { email: "b@example.com" }, visitor);
  const b = (await db.list(ctx, "fans")).find((f: any) => f.email === "b@example.com") as any;
  await cmd("fans.unsubscribe", { id: b.id });
  await tell("__fail", { path: "/v4/subscribers", status: 500 });
  assert.deepEqual(await later(), { done: 0, failed: 1 });
  const stuck = (await cmd("fans.list", { status: "unsubscribed" })).fans.find((f: any) => f.email === "b@example.com");
  assert.match(stuck.kit.error, /Kit still has b@example\.com/);
  assert.equal((await stored()).pending.length, 1);
  await tell("__fail", {});
  assert.deepEqual(await later(), { done: 1, failed: 0 });
  assert.equal(await kitState("b@example.com"), "cancelled");
  assert.equal((await stored()).pending.length, 0);
  assert.equal((await db.get(ctx, "fans", b.id) as any).kit.error, undefined);

  // The scheduler's sweep covers every band with something waiting.
  await subscribe(TEST_ARTIST, { email: "d@example.com" }, visitor);
  await cmd("fans.unsubscribe", { id: ((await db.list(ctx, "fans")).find((f: any) => f.email === "d@example.com") as any).id });
  assert.deepEqual(await sweepAllPending(new Date(Date.now() + 60_000)), { bands: 1, done: 1, failed: 0 });
  assert.deepEqual(await sweepAllPending(new Date(Date.now() + 60_000)), { bands: 0, done: 0, failed: 0 });

  await cmd("site.kit.disconnect", {});
  await subscribe(TEST_ARTIST, { email: "c@example.com" }, visitor);
  const c = (await db.list(ctx, "fans")).find((f: any) => f.email === "c@example.com") as any;
  assert.equal((await cmd("fans.unsubscribe", { id: c.id })).kit, "not_connected");
});

test("Undo inside the window never reaches Kit; after Kit is told, putting them back needs the confirm email", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  await tell("__state", { email: "a@example.com", state: "active" });
  const id = (await fan()).id;
  const forms = await formsOf("a@example.com");
  await cmd("fans.unsubscribe", { id });
  const back = await cmd("fans.resubscribe", { id });
  assert.deepEqual([back.resubscribed, back.kit], [true, "not_told"]);
  assert.equal((await cmd("fans.list", {})).count, 1);
  assert.equal(await kitState("a@example.com"), "active");
  assert.equal(await formsOf("a@example.com"), forms, "Kit was never asked to email them");
  assert.deepEqual(await later(), { done: 0, failed: 0 });
  assert.equal(await kitState("a@example.com"), "active");
  assert.equal((await stored()).pending.length, 0);

  // Once Kit has been told, resubscribing is the confirm email path, and asks first.
  await cmd("fans.unsubscribe", { id });
  await later();
  assert.equal(await kitState("a@example.com"), "cancelled");
  await assert.rejects(cmd("fans.resubscribe", { id }), /link to confirm/);
  assert.equal(await kitState("a@example.com"), "cancelled");
  assert.equal(await formsOf("a@example.com"), forms);
  const ok = await cmd("fans.resubscribe", { id, confirmEmail: true });
  assert.deepEqual([ok.resubscribed, ok.kit], [true, "confirm_sent"]);
  assert.match(ok.kitNote, /link to confirm/);
  assert.equal(await kitState("a@example.com"), "inactive");
  assert.equal((await fan()).unsubscribed, undefined);

  // Undo from Settings › Activity after Kit was told: the mark goes, but Kit still has them, so they stay unsubscribed
  // and the way back is the confirm email, not silence.
  await tell("__state", { email: "a@example.com", state: "active" });
  const run1 = { ...ctx, runId: newRunId() };
  await cmd("fans.unsubscribe", { id }, run1);
  await later();
  const report = await undoRun(ctx, run1.runId);
  assert.equal(report.reverted.length, 1);
  assert.equal((await fan()).unsubscribed, undefined);
  const row = (await cmd("fans.list", { status: "unsubscribed" })).fans[0];
  assert.deepEqual([row.subscription.status, row.subscription.by], ["unsubscribed", "roadie"]);
  await assert.rejects(cmd("fans.resubscribe", { id }), /link to confirm/);
  assert.equal((await cmd("fans.resubscribe", { id, confirmEmail: true })).kit, "confirm_sent");
});

test("resubscribe: Kit's answers, never for someone who left themselves without a confirm, never for bounced or spam", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  await tell("__state", { email: "a@example.com", state: "active" });
  const id = (await fan()).id;
  const leave = async () => { await cmd("fans.unsubscribe", { id }); await later(); };
  // A single opt-in form puts them straight back as active.
  await leave();
  await tell("__reactivate", { mode: "active" });
  assert.equal((await cmd("fans.resubscribe", { id, confirmEmail: true })).kit, "active");
  assert.equal(await kitState("a@example.com"), "active");
  // Kit that won't take them back leaves them unsubscribed, and says so.
  await leave();
  await tell("__reactivate", { mode: "never" });
  const no = await cmd("fans.resubscribe", { id, confirmEmail: true });
  assert.deepEqual([no.resubscribed, no.kit], [false, "not_reactivated"]);
  assert.match(no.kitNote, /Resubscribe them in Kit/);
  assert.equal((await cmd("fans.list", { status: "unsubscribed" })).count, 1);
  await tell("__reactivate", { mode: "inactive" });
  await cmd("fans.resubscribe", { id, confirmEmail: true });

  // Someone who unsubscribed themselves (Kit's webhook, no Roadie mark): only through a confirm email the admin agreed to.
  await tell("__state", { email: "a@example.com", state: "cancelled" });
  await deliver("subscriber.unsubscribed", "a@example.com");
  let self = (await cmd("fans.list", { status: "unsubscribed" })).fans[0];
  assert.deepEqual([self.subscription.status, self.subscription.by], ["unsubscribed", "fan"]);
  assert.equal((await cmd("fans.counts", {})).total, 0);
  await assert.rejects(cmd("fans.resubscribe", { id }), /unsubscribed themselves/);
  assert.equal(await kitState("a@example.com"), "cancelled");
  assert.equal((await cmd("fans.resubscribe", { id, confirmEmail: true })).kit, "confirm_sent");
  assert.equal(await kitState("a@example.com"), "inactive");
  // Their click on the link comes back as an activation.
  await deliver("subscriber.activated", "a@example.com");
  assert.equal((await cmd("fans.list", {})).fans[0].subscription.status, "subscribed");

  // Bounced and marked as spam: never.
  await deliver("subscriber.bounced", "a@example.com", { created: "2999-01-01T00:00:00Z" });
  await assert.rejects(cmd("fans.resubscribe", { id, confirmEmail: true }), /bounced/);
  await deliver("subscriber.complained", "a@example.com", { created: "2999-02-01T00:00:00Z" });
  await assert.rejects(cmd("fans.resubscribe", { id, confirmEmail: true }), /spam/);
  await assert.rejects(cmd("fans.unsubscribe", { id }), /already/);
  self = (await cmd("fans.list", { status: "unsubscribed" })).fans[0];
  assert.equal(self.subscription.status, "complained");
});

test("Kit's list: unsubscribing reads as unsubscribed at once and tells Kit later; Undo inside the window never reaches Kit", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  await tell("__subscribers", { subscribers: [{ email: "kitonly@example.com", state: "cancelled" }, { email: "live@example.com", state: "active" }] });
  await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  await tell("__state", { email: "a@example.com", state: "active" });
  const idOf = async (email: string) => (await kit()).subscribers.find((x: any) => x.email_address === email).id;
  const forms = await formsOf("a@example.com");
  await cmd("emailList.unsubscribe", { id: await idOf("a@example.com") });
  assert.equal((await fan()).unsubscribed.by, ctx.uid);
  assert.equal(await kitState("a@example.com"), "active", "Kit isn't told yet");
  let list = await cmd("emailList.get", {});
  const mine = list.people.find((p: any) => p.email === "a@example.com");
  assert.deepEqual([mine.state, mine.unsubscribedBy.name], ["cancelled", "Ingrid"]);
  assert.equal(list.people.find((p: any) => p.email === "kitonly@example.com").unsubscribedBy, undefined);
  // Undo inside the window: nothing reaches Kit, nobody is emailed.
  const r = await cmd("emailList.resubscribe", { id: await idOf("a@example.com") });
  assert.deepEqual([r.resubscribed, r.kit], [true, "not_told"]);
  assert.equal((await fan()).unsubscribed, undefined);
  assert.equal(await formsOf("a@example.com"), forms);
  assert.equal((await cmd("emailList.get", {})).people.find((p: any) => p.email === "a@example.com").state, "active");
  // Left alone, loading the list after the window tells Kit; then putting them back needs the confirm email.
  await cmd("emailList.unsubscribe", { id: await idOf("live@example.com") });
  await later();
  assert.equal(await kitState("live@example.com"), "cancelled");
  await assert.rejects(cmd("emailList.resubscribe", { id: await idOf("live@example.com") }), /link to confirm/);
  await assert.rejects(cmd("emailList.resubscribe", { id: await idOf("kitonly@example.com") }), /link to confirm/);
  assert.equal((await cmd("emailList.resubscribe", { id: await idOf("kitonly@example.com"), confirmEmail: true })).kit, "confirm_sent");
  assert.equal(await kitState("kitonly@example.com"), "inactive");
});

test("Kit failing keeps the fan, in the export, and a retry sends it", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  await tell("__fail", { path: "/v4/forms/", status: 429 });
  const r = await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  assert.ok(r.redirect);
  assert.equal(r.confirm, true, "the visitor is answered the same whether or not Kit took it");
  let f = await fan();
  assert.equal(f.sentAt, undefined);
  assert.match(f.kit.error, /429/);
  assert.equal((await cmd("fans.forExport", {})).total, 1);
  assert.deepEqual(await cmd("fans.retryKit", {}), { sent: 0, failed: 1, left: 0 });
  await tell("__fail", {});
  assert.deepEqual(await cmd("fans.retryKit", {}), { sent: 1, failed: 0, left: 0 });
  f = await fan();
  assert.ok(f.sentAt);
  assert.equal(f.kit.error, undefined);
  assert.equal((await kit()).subscribers.length, 1);
});

test("marking an exported fan as sent clears its Kit failure", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  await tell("__fail", { path: "/v4/subscribers", status: 500 });
  await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  await cmd("fans.markSent", { ids: (await cmd("fans.forExport", {})).ids });
  const f = await fan();
  assert.ok(f.sentAt);
  assert.equal(f.kit.error, undefined);
});

test("with no Kit connected a signup stays in Roadie only", async () => {
  await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  const f = await fan();
  assert.equal(f.sentAt, undefined);
  assert.equal(f.kit, undefined);
  assert.equal((await kit()).subscribers.length, 0);
});

async function deliver(type: string, email: string, o: { created?: string; secret?: string; t?: number; artist?: string } = {}) {
  const body = JSON.stringify({ delivery_id: 1, events: [{ id: "e1", type, created: o.created ?? new Date(Date.now() + 1000).toISOString(), data: { subscriber: { id: 7, email_address: email } } }] });
  const t = o.t ?? Math.floor(Date.now() / 1000);
  const secret = o.secret ?? (await kit()).webhooks[0]?.secret ?? "none";
  const artistId = o.artist ?? TEST_ARTIST;
  return webhook(new Request(`http://x/api/kit-webhooks/${artistId}`, { method: "POST", body, headers: { "content-type": "application/json", "x-kit-signature": `t=${t},v1=${signKit(secret, t, body)}` } }),
    { params: Promise.resolve({ artistId }) });
}

test("webhooks change the matching fan's Kit state; older events and strangers are ignored", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  assert.equal((await deliver("subscriber.activated", "A@example.com")).status, 200);
  assert.equal((await fan()).kit.state, "active");
  assert.equal((await deliver("subscriber.unsubscribed", "a@example.com", { created: new Date(Date.now() + 5000).toISOString() })).status, 200);
  assert.equal((await fan()).kit.state, "cancelled");
  // a late retry of the earlier event changes nothing
  assert.deepEqual(await (await deliver("subscriber.activated", "a@example.com", { created: new Date().toISOString() })).json(), { ok: true, changed: 0 });
  assert.equal((await fan()).kit.state, "cancelled");
  for (const [type, state] of [["subscriber.bounced", "bounced"], ["subscriber.complained", "complained"]]) {
    await deliver(type, "a@example.com", { created: new Date(Date.now() + 60_000 + (state === "complained" ? 1000 : 0)).toISOString() });
    assert.equal((await fan()).kit.state, state);
  }
  assert.deepEqual(await (await deliver("subscriber.unsubscribed", "nobody@example.com")).json(), { ok: true, changed: 0 });
  assert.equal((await db.list(ctx, "fans")).length, 1);
});

test("an unsubscribe in Kit of a fan not yet sent keeps them out of the export", async () => {
  await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  await cmd("site.kit.connect", { apiKey: KEY });
  await deliver("subscriber.unsubscribed", "a@example.com");
  assert.equal((await cmd("fans.forExport", {})).total, 0);
});

test("a delivery too large to be Kit's is refused before it is read whole", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  const chunk = new TextEncoder().encode("x".repeat(100_000));
  const stream = new ReadableStream({ start(c) { for (let i = 0; i < 25; i++) c.enqueue(chunk); c.close(); } });
  const res = await webhook(new Request(`http://x/api/kit-webhooks/${TEST_ARTIST}`, { method: "POST", body: stream, duplex: "half", headers: { "content-type": "application/json" } } as RequestInit),
    { params: Promise.resolve({ artistId: TEST_ARTIST }) });
  assert.equal(res.status, 413);
});

test("only this artist's signing secret is accepted, and only fresh", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  await subscribe(TEST_ARTIST, { email: "a@example.com" }, visitor);
  assert.equal((await deliver("subscriber.unsubscribed", "a@example.com", { secret: "whsec_someone_else" })).status, 401);
  assert.equal((await deliver("subscriber.unsubscribed", "a@example.com", { t: Math.floor(Date.now() / 1000) - 3600 })).status, 401);
  assert.equal((await deliver("subscriber.unsubscribed", "a@example.com", { artist: "someone-else" })).status, 404);
  assert.equal((await fan()).kit.state, "inactive");
});

test("published: with Kit connected the signup posts to Roadie even where a form was pasted", async () => {
  await cmd("site.write", { path: "index.html", body: "<h1>Hi</h1><roadie-signup></roadie-signup>" });
  await cmd("site.write", { path: "site.json", body: JSON.stringify({ title: "x", signupForm: { action: "https://app.kit.com/forms/1/subscriptions", emailField: "email_address" } }) });
  await cmd("site.publish", { site: "live" });
  assert.match((await fakeServe("ingrid", "/"))!, /app\.kit\.com\/forms\/1\/subscriptions/);
  await cmd("site.kit.connect", { apiKey: KEY });
  await cmd("site.publish", { site: "live" });
  const home = (await fakeServe("ingrid", "/"))!;
  assert.match(home, new RegExp(`action="https://app\\.example\\.com/api/site-forms/${TEST_ARTIST}/signup"`));
  assert.doesNotMatch(home, /app\.kit\.com/);
  assert.match((await fakeServe("ingrid", "/check-email"))!, /Check your email/);
});

test("Roadie and MCP never get the Kit commands", () => {
  for (const n of ["site.kit.connect", "site.kit.setForm", "site.kit.disconnect", "fans.retryKit"]) {
    assert.equal(isEligible(n, "admin"), false, n);
    assert.equal(registry[n].roles.includes("mcp"), false, n);
  }
});

// ---------- the Email list page (emailList.*) ----------

const people = async () => Object.fromEntries(((await cmd("emailList.get", {})).people as any[]).map((x) => [x.email, x]));
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => e.code as string);

test("Email list: not connected says so; connected it is everyone in Kit, in any state, with the custom fields in order", async () => {
  assert.deepEqual(await cmd("emailList.get", {}), { connected: false });
  await cmd("site.kit.connect", { apiKey: KEY });
  await tell("__subscribers", { subscribers: [{ email: "ann@example.com", first_name: "Ann", fields: { zip: "80302", notes: "" } }, { email: "gone@example.com", state: "cancelled" }] });
  const l = await cmd("emailList.get", {});
  assert.deepEqual(l.columns, [{ key: "last_name", label: "Last name" }, { key: "zip", label: "Zip" }, { key: "notes", label: "Notes" }]);
  const p = await people();
  assert.deepEqual([p["ann@example.com"].firstName, p["ann@example.com"].state, p["ann@example.com"].fields], ["Ann", "active", { zip: "80302" }]);
  assert.equal(p["gone@example.com"].state, "cancelled");
  // more than one of Kit's pages
  await tell("__subscribers", { subscribers: Array.from({ length: 1200 }, (_, i) => ({ email: `p${i}@example.com` })) });
  assert.equal((await cmd("emailList.get", {})).people.length, 1202);
});

test("Email list: adding subscribes at once; someone Kit already has is left alone, unsubscribed ones too", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  const r = await cmd("emailList.add", { email: " New@Example.com ", firstName: "Nia", fields: { zip: "80301", notes: "" } });
  assert.deepEqual([r.added, r.person.email, r.person.state, r.person.fields], [true, "new@example.com", "active", { zip: "80301" }]);
  assert.deepEqual((await kit()).subscribers[0].forms, [], "no form, so no confirmation email");
  const again = await cmd("emailList.add", { email: "new@example.com", firstName: "Other", fields: { zip: "11111" } });
  assert.deepEqual([again.added, again.person.firstName, again.person.fields.zip], [false, "Nia", "80301"]);
  await cmd("emailList.unsubscribe", { id: r.person.id });
  await later();
  const back = await cmd("emailList.add", { email: "new@example.com" });
  assert.deepEqual([back.added, back.person.state], [false, "cancelled"]);
  assert.equal((await people())["new@example.com"].state, "cancelled");
});

test("Email list: an edit changes one thing and keeps the rest; blank clears; a taken address and an unknown column are refused", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  await tell("__subscribers", { subscribers: [{ email: "ann@example.com", first_name: "Ann", fields: { zip: "80302", notes: "VIP" } }, { email: "bo@example.com" }] });
  const { id } = (await people())["ann@example.com"];
  await cmd("emailList.update", { id, patch: { fields: { last_name: "Lee" } } });
  await cmd("emailList.update", { id, patch: { fields: { notes: "" } } });
  await cmd("emailList.update", { id, patch: { email: "Ann.Lee@example.com" } });
  const ann = (await people())["ann.lee@example.com"];
  assert.deepEqual([ann.firstName, ann.fields], ["Ann", { last_name: "Lee", zip: "80302" }]);
  assert.equal((await kit()).subscribers[0].fields.notes, null);
  await cmd("emailList.update", { id, patch: { firstName: "" } });
  assert.equal((await people())["ann.lee@example.com"].firstName, "");
  await assert.rejects(cmd("emailList.update", { id, patch: { email: "bo@example.com" } }), /already|has that address/);
  await assert.rejects(cmd("emailList.update", { id, patch: { fields: { nope: "x" } } }), /didn't save/);
  assert.equal(await code(cmd("emailList.update", { id: 99999, patch: { firstName: "x" } })), "not_found");
  assert.deepEqual(await cmd("emailList.addColumn", { label: "Favorite song" }), { key: "favorite_song", label: "Favorite song" });
  await cmd("emailList.update", { id, patch: { fields: { favorite_song: "Olive" } } });
  assert.equal((await people())["ann.lee@example.com"].fields.favorite_song, "Olive");
});

test("Email list: Kit's trouble is said in words, and only admins get in, never the assistant or MCP", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  await tell("__fail", { path: "/v4/subscribers", status: 429 });
  assert.equal(await code(cmd("emailList.get", {})), "kit_busy");
  await tell("__fail", { path: "/v4/subscribers", status: 500 });
  assert.equal(await code(cmd("emailList.add", { email: "a@example.com" })), "kit_unavailable");
  await tell("__fail", {});
  await tell("__revoke", { key: KEY });
  assert.equal(await code(cmd("emailList.get", {})), "kit_refused");
  for (const n of Object.keys(registry).filter((k) => k.startsWith("emailList."))) {
    assert.deepEqual(registry[n].roles, ["admin"], n);
    assert.equal(isEligible(n, "admin"), false, n);
  }
  assert.equal(await code(cmd("emailList.get", {}, { ...ctx, role: "member" })), "forbidden");
});

test("a fan page signup goes into Kit like a website one, with the zip; someone Kit has as unsubscribed isn't waiting", async () => {
  const body = (email: string) => SignupBody.parse({ email, name: "Fay", zip: "80302", page: "/f/ingrid-avison" });
  assert.deepEqual(await signup("ingrid-avison", body("before@example.com")), { ok: true });
  await cmd("site.kit.connect", { apiKey: KEY });
  assert.equal((await cmd("emailList.get", {})).waiting, 1, "signed up before Kit was connected");
  assert.deepEqual(await signup("ingrid-avison", body("fay@example.com")), { ok: true, confirm: true });
  const fay = (await kit()).subscribers.find((x: any) => x.email_address === "fay@example.com");
  assert.deepEqual([fay.first_name, fay.state, fay.forms, fay.fields.zip], ["Fay", "inactive", [501], "80302"]);
  assert.deepEqual(await cmd("fans.retryKit", {}), { sent: 1, failed: 0, left: 0 });
  await tell("__state", { email: "fay@example.com", state: "cancelled" });
  await signup("ingrid-avison", body("fay@example.com"));
  assert.equal((await cmd("emailList.get", {})).waiting, 0);
});

test("a fan added by hand goes on the Kit list, subscribed, and isn't offered for export", async () => {
  await cmd("site.kit.connect", { apiKey: KEY });
  const r = await cmd("fans.add", { email: "paper@example.com", firstName: "Pat" });
  assert.deepEqual([r.created, r.kit], [true, "added"]);
  assert.deepEqual([(await people())["paper@example.com"].state, (await people())["paper@example.com"].firstName], ["active", "Pat"]);
  assert.equal((await cmd("fans.forExport", {})).total, 0);
  assert.equal((await cmd("fans.add", { email: "paper@example.com" })).kit, "already_there");
});
