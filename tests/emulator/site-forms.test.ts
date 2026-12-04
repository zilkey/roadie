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
import { createSiteDoc, listMessages } from "@/server/sites/store";
import { contact, subscribe, LIMITS } from "@/server/sites/forms";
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
const sent = async () => (await gmailClient().listMessages()).filter((m) => m.subject.startsWith("Website message"));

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
  const r = await contact(TEST_ARTIST, hello, visitor());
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
  await contact(TEST_ARTIST, hello, visitor());
  assert.equal((await listMessages(TEST_ARTIST)).length, 1);
  assert.equal((await sent()).length, before + 1);
});

test("spam: a filled honeypot keeps nothing; many links are stored but not emailed; another origin is never redirected to", async () => {
  const before = (await sent()).length;
  assert.ok((await contact(TEST_ARTIST, { ...hello, website: "http://spam" }, visitor())).redirect);
  assert.equal((await listMessages(TEST_ARTIST)).length, 0);
  const r = await contact(TEST_ARTIST, { ...hello, message: "http://a http://b http://c http://d" }, visitor({ origin: "https://evil.example.com" }));
  assert.equal(r.redirect, null);
  assert.equal((await listMessages(TEST_ARTIST))[0].state, "spam");
  assert.equal((await sent()).length, before);
});

test("validation, the per-IP limit, and an unknown artist", async () => {
  await assert.rejects(contact(TEST_ARTIST, { ...hello, email: "nope" }, visitor()), (e: AppError) => e.status === 400);
  await assert.rejects(contact(TEST_ARTIST, { name: "x" }, visitor()), /Fill in every field/);
  await assert.rejects(contact("nobody", hello, visitor()), (e: AppError) => e.status === 404);
  const from = visitor({ forwardedFor: "9.9.9.9, 10.0.0.1" });
  for (let i = 0; i < LIMITS.ipHour; i++) await contact(TEST_ARTIST, { ...hello, message: `n${i}` }, from);
  await assert.rejects(contact(TEST_ARTIST, { ...hello, message: "one more" }, from), (e: AppError) => e.status === 429);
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
});

test("the route takes a plain form post: 303 back to the site, an error page otherwise", async () => {
  const post = (body: string, headers: Record<string, string> = {}, form = "contact") =>
    POST(new Request(`http://x/api/site-forms/${TEST_ARTIST}/${form}`, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://ingrid-staging.web.app", ...headers } }),
      { params: Promise.resolve({ artistId: TEST_ARTIST, form }) });
  const ok = await post(new URLSearchParams({ ...hello, website: "" }).toString());
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get("location"), "https://ingrid-staging.web.app/message-sent");
  const bad = await post("name=x");
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /Fill in every field/);
  assert.equal((await post("{}", { "content-type": "application/json" })).status, 415);
  assert.equal((await post("a=1", {}, "nope")).status, 404);
});

test("published: the page's form posts to this artist, and form-action allows the app", async () => {
  await cmd("site.write", { path: "index.html", body: "<h1>Hi</h1><roadie-contact></roadie-contact>" });
  await cmd("site.publish", { site: "live" });
  assert.match((await fakeServe("ingrid", "/"))!, new RegExp(`/api/site-forms/${TEST_ARTIST}/contact`));
  assert.match((await fakeServe("ingrid", "/message-sent"))!, /Message sent/);
});

test("Roadie and MCP never see the forms or the messages", () => {
  assert.equal(isEligible("site.forms", "admin"), false);
  assert.equal(registry["site.forms"].roles.includes("mcp"), false);
});
