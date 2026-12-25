import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { startAll } from "../../fakes/run-all";
import { SOCIALS_FOLDER_ID } from "../../fakes/fake-drive/server";
import { createMcpServer, toolList } from "../../mcp/tools";
import { firestore } from "@/server/admin";
import { registry } from "@/server/commands/registry";
import { PHOTO_BOX_URI } from "@/server/commands/siteChat";
import { newRunId, type Ctx } from "@/server/ctx";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { fakeServe, resetFakeHosting } from "@/server/integrations/hosting";
import { createSiteDoc, draftFile, draftFiles, getVersion, readSite, writeDraft } from "@/server/sites/store";
import { usageId } from "@/server/usage";
import { dateInZone } from "@/lib/timezone";
import { undoRun } from "@/server/undo";
import { assertChatMayUndoSite } from "@/server/sites/undoGuard";
import { answerPending, sessionFor } from "@/server/assistant/confirm";
import { execTool } from "@/server/assistant/tools";
import { saveChatPhoto } from "@/server/assistant/photos";
import { ensureThread, newThreadId } from "@/server/assistant/threads";
import { isEligible } from "@/server/assistant/policy";
import { POST as uploadPOST } from "@/app/api/sites/upload/route";
import { resetEmulators, makeUser, makeArtist, TEST_ARTIST } from "./helpers";

// docs/designs/sites/mcp-site-editing.md: the website from a chat (Claude over MCP, Roadie).

let stop: () => Promise<void>;
let admin: Ctx, claude: Ctx, roadie: Ctx, aiOnly: Ctx, member: Ctx;
let tokens: { admin: string; member: string };
let jpeg: Buffer;

before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fakes-"));
  const s = await startAll({ dataDir: dir, ephemeral: true });
  stop = s.close;
  process.env.DRIVE_BASE_URL = s.running["fake-drive"].url;
  jpeg = await sharp({ create: { width: 60, height: 40, channels: 3, background: "#336699" } }).jpeg().toBuffer();
});
after(async () => { await stop(); });

const cmd = async (name: string, input: unknown, c: Ctx = claude) => {
  const x = registry[name];
  return (await x.run(c, x.input.parse(input))) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const refused = (p: Promise<unknown>, code = "forbidden", message?: RegExp) =>
  assert.rejects(p, (e: AppError) => { assert.equal(e.code, code, e.message); if (message) assert.match(e.message, message); return true; });
const fresh = (c: Ctx): Ctx => ({ ...c, runId: newRunId() });
const upload = (name: string, bytes: Buffer = jpeg, extra: Record<string, unknown> = {}, c: Ctx = claude) =>
  cmd("site.photos.upload", { name, data: bytes.toString("base64"), ...extra }, c);
const page = (p: string) => fakeServe("nora", p);
const config = async () => JSON.parse((await draftFile(claude, "site.json"))?.body ?? "{}");

beforeEach(async () => {
  await resetEmulators();
  resetFakeHosting();
  await makeArtist("Nora Quill", "nora-quill");
  await db.update({ uid: "seed", role: "admin", artistId: TEST_ARTIST, via: "app", runId: newRunId() }, "artists", TEST_ARTIST, { postsFolderId: SOCIALS_FOLDER_ID, links: { instagram: "https://instagram.com/noraquill" } });
  const a = await makeUser("nora@example.com", "admin", { name: "Nora" });
  const m = await makeUser("drums@example.com", "member", { name: "Drums" });
  const ai = await makeUser("bot@example.com", "ai", { name: "Bot" });
  tokens = { admin: a.token, member: m.token };
  admin = { uid: a.uid, role: "admin", artistId: TEST_ARTIST, via: "app", runId: newRunId() };
  claude = { uid: a.uid, role: "mcp", artistId: TEST_ARTIST, via: "mcp", runId: newRunId() };
  roadie = { ...admin, via: "assistant", runId: newRunId() };
  member = { uid: m.uid, role: "member", artistId: TEST_ARTIST, via: "app", runId: newRunId() };
  aiOnly = { uid: ai.uid, role: "mcp", artistId: TEST_ARTIST, via: "mcp", runId: newRunId() };
  await createSiteDoc(TEST_ARTIST, "Nora Quill", { project: "demo", liveSite: "nora", stagingSite: "nora-staging" }, a.uid);
  await cmd("site.write", { path: "index.html", body: "<title>Home</title><h1>Nora</h1><roadie-links></roadie-links>" }, fresh(admin));
  await cmd("site.write", { path: "style.css", body: "h1{color:red}" }, fresh(admin));
});

const goLive = async () => {
  const s = await cmd("site.publishStaging", {});
  return cmd("site.publishLive", { stagingVersion: s.stagingVersion });
};

test("only a band admin can release, add photos or change settings and links; an AI-only key can't", async () => {
  const calls: [string, unknown][] = [
    ["site.publishStaging", {}], ["site.publishLive", { stagingVersion: 1 }], ["site.rollbackLive", { version: 1, currentVersion: 2 }],
    ["site.photos.add", { driveFileId: "fake-social-loose-1" }], ["site.photos.drop", {}], ["site.photos.upload", { name: "a.jpg", data: jpeg.toString("base64") }],
    ["site.settings.set", { title: "Mine" }], ["site.links.update", { links: { instagram: null } }],
  ];
  for (const [name, input] of calls) await refused(cmd(name, input, aiOnly));
  assert.equal((await readSite(TEST_ARTIST))!.stagingVersion ?? null, null);
  for (const n of ["site.publishStaging", "site.publishLive", "site.rollbackLive", "site.photos.add", "site.settings.set", "site.links.update", "site.restore"]) {
    assert.equal(registry[n].roles.includes("member"), false, `${n} is not for members`);
  }
  assert.equal((await cmd("site.guide", {}, member)).guide.includes("<roadie-links>"), true);
  for (const n of ["site.photos.drop", "site.photos.upload"]) assert.equal(isEligible(n, "admin"), false, n);
  for (const n of ["site.publishStaging", "site.publishLive", "site.rollbackLive", "site.photos.add", "site.restore", "site.guide"]) assert.equal(isEligible(n, "admin"), true, n);
});

test("publish from chat: staging, then exactly that version to live; History says it came from Claude", async () => {
  const s1 = await cmd("site.publishStaging", { note: "first" });
  assert.equal(s1.stagingVersion, 1);
  assert.equal(await page("/"), undefined, "staging doesn't touch live");
  assert.ok(s1.changed.includes("Home page (added)"), String(s1.changed));
  // staging moves on: the older version can't go live
  await cmd("site.edit", { path: "index.html", find: "<h1>Nora</h1>", replace: `<h1>Nora Q</h1><a href="https://tickets.example.com/x">Tickets</a>` });
  const s2 = await cmd("site.publishStaging", {});
  assert.deepEqual(s2.newOutsideLinks.includes("tickets.example.com"), true);
  await refused(cmd("site.publishLive", { stagingVersion: s1.stagingVersion }), "conflict");
  await refused(cmd("site.publishLive", { stagingVersion: 99 }), "not_found");
  const live = await cmd("site.publishLive", { stagingVersion: s2.stagingVersion });
  assert.match((await page("/"))!, /Nora Q/);
  const v = (await getVersion(TEST_ARTIST, live.liveVersion))!;
  assert.equal(v.from, "claude");
  assert.equal(v.by, claude.uid);
});

test("rollback from chat names what's live now, and refuses a version with different locked settings", async () => {
  const a = await goLive();
  await cmd("site.edit", { path: "index.html", find: "<h1>Nora</h1>", replace: "<h1>New</h1>" });
  const b = await goLive();
  await refused(cmd("site.rollbackLive", { version: a.liveVersion, currentVersion: a.liveVersion }), "conflict");
  const back = await cmd("site.rollbackLive", { version: a.liveVersion, currentVersion: b.liveVersion });
  assert.match((await page("/"))!, /<h1>Nora<\/h1>/);
  assert.equal((await readSite(TEST_ARTIST))!.refreshPaused?.live, true);
  // a person changes the signup address: a chat can't then roll back past it
  await cmd("site.write", { path: "site.json", body: JSON.stringify({ signupUrl: "https://nora.example.com/join" }) }, fresh(admin));
  const c = await goLive();
  await refused(cmd("site.rollbackLive", { version: back.liveVersion, currentVersion: c.liveVersion }), "forbidden", /signup form, domain or redirects/);
});

test("daily limits for publishing from chat count every artist", async () => {
  await firestore().doc(`usage/${usageId(TEST_ARTIST, dateInZone("America/Denver"))}`).set({ siteStaging: 40 });
  await refused(cmd("site.publishStaging", {}), "limit_reached", /staging publishes from chat/);
  assert.equal((await readSite(TEST_ARTIST))!.stagingVersion ?? null, null);
});

test("a stale write is refused, and a big file reads in parts", async () => {
  await refused(cmd("site.write", { path: "style.css", body: "h1{}" }), "conflict");
  const read = await cmd("site.read", { path: "style.css" });
  await cmd("site.edit", { path: "style.css", find: "red", replace: "blue" }, fresh(admin));
  await refused(cmd("site.write", { path: "style.css", body: "h1{}", expectedHash: read.hash }), "conflict");
  const big = `/* ${"x".repeat(90_000)} */ h1{color:green}`;
  const now = await cmd("site.read", { path: "style.css" });
  await cmd("site.write", { path: "style.css", body: big, expectedHash: now.hash });
  let got = "", offset = 0;
  for (;;) {
    const part = await cmd("site.read", { path: "style.css", offset });
    got += part.body;
    if (!part.more) break;
    offset = got.length;
  }
  assert.equal(got, big);
});

test("restore puts the draft back to a published version, keeps the locked settings, and can be undone", async () => {
  await cmd("site.write", { path: "site.json", body: JSON.stringify({ title: "Old", signupUrl: "https://old.example.com" }) }, fresh(admin));
  const s = await cmd("site.publishStaging", {});
  await cmd("site.edit", { path: "style.css", find: "red", replace: "blue" });
  await cmd("site.write", { path: "about.html", body: "<p>About</p>" });
  await cmd("site.write", { path: "site.json", body: JSON.stringify({ title: "New", signupUrl: "https://new.example.com" }) }, fresh(admin));

  const dry = await cmd("site.restore", { version: s.stagingVersion, dryRun: true });
  assert.deepEqual(dry.changes.map((c: { path: string }) => c.path), ["about.html", "site.json", "style.css"]);
  assert.match((await draftFile(claude, "style.css"))!.body, /blue/);

  await cmd("site.restore", { version: s.stagingVersion, paths: ["style.css"] });
  assert.match((await draftFile(claude, "style.css"))!.body, /red/);
  assert.ok(await draftFile(claude, "about.html"));

  const run = fresh(claude);
  await cmd("site.restore", { version: s.stagingVersion }, run);
  assert.equal(await draftFile(claude, "about.html"), null);
  assert.deepEqual(await config(), { title: "Old", signupUrl: "https://new.example.com" });
  await undoRun(run, run.runId);
  assert.ok(await draftFile(claude, "about.html"));
  assert.equal((await config()).title, "New");

  const asBot = await cmd("site.restore", { version: s.stagingVersion }, aiOnly);
  assert.deepEqual(asBot.skipped, ["site.json"]);
});

test("photos: uploaded upright and re-encoded, listed with who uses them, and only used ones are published", async () => {
  const a = await upload("Band on the Porch!.jpg");
  assert.equal(a.path, "img/band-on-the-porch.jpg");
  assert.equal((await upload("Band on the Porch!.jpg")).alreadyThere, true);
  const other = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#000000" } }).jpeg().toBuffer();
  const b = await upload("Band on the Porch!.jpg", other);
  assert.equal(b.path, "img/band-on-the-porch-2.jpg");
  await cmd("site.edit", { path: "index.html", find: "<h1>Nora</h1>", replace: `<h1>Nora</h1><img src="/${a.path}" alt="The band">` });
  const listed = await cmd("site.photos.list", {});
  assert.deepEqual(listed.photos.find((p: { path: string }) => p.path === a.path).usedBy, ["index.html"]);
  assert.equal(listed.photos[0].url, undefined, "a chat gets no signed link");
  assert.ok((await cmd("site.photos.list", {}, admin)).photos[0].url);
  assert.match(listed.uploadPage, /\/artists\/nora-quill\/website\?tab=photos$/);
  const s = await cmd("site.publishStaging", {});
  assert.deepEqual(s.photosNoPageUses, [b.path]);
  const v = (await getVersion(TEST_ARTIST, s.stagingVersion))!;
  assert.ok(v.sources![a.path]);
  await refused(cmd("site.remove", { path: a.path }), "in_use", /index\.html/);
  const replaced = await upload("new.jpg", other, { replace: a.path });
  assert.deepEqual([replaced.path, replaced.replaced], [a.path, true]);
  await refused(upload("x.jpg", Buffer.from("not a photo, just words")), "invalid_input");
});

test("photos from Drive come only from the Socials folder; HEIC works from there", async () => {
  const jpg = await cmd("site.photos.add", { driveFileId: "fake-social-loose-1" });
  assert.equal(jpg.path, "img/img-4411.jpg");
  const heic = await cmd("site.photos.add", { driveFileId: "fake-social-heic-1" });
  assert.match(heic.path, /^img\/img-2201\.(jpg|png)$/);
  await refused(cmd("site.photos.add", { driveFileId: SOCIALS_FOLDER_ID }), "not_found", /Socials/);
  await refused(cmd("site.photos.add", { driveFileId: "no-such-file" }), "not_found");
  await db.update(fresh(admin), "artists", TEST_ARTIST, { postsFolderId: "fake-folder-socials-phone" });
  await refused(cmd("site.photos.add", { driveFileId: "fake-social-loose-1" }), "not_found", /Socials/);
});

test("a picture attached in Roadie's chat goes into the draft only when asked, for its own sender", async () => {
  const { id } = await saveChatPhoto(roadie, jpeg, "Porch Set.jpg");
  const before = await cmd("site.photos.list", {});
  assert.ok(!before.photos.some((p: { path: string }) => p.path === "img/porch-set.jpg"), "attaching alone adds nothing");
  const { added } = await cmd("site.photos.addFromChat", { photoIds: [id] }, fresh(roadie));
  assert.equal(added[0].path, "img/porch-set.jpg");
  assert.ok(await draftFile(claude, "img/porch-set.jpg"));
  await refused(cmd("site.photos.addFromChat", { photoIds: [id] }, fresh(member)));
});

test("settings: a chat changes the few it may; locked ones and outside redirects stay", async () => {
  await cmd("site.write", { path: "site.json", body: JSON.stringify({ canonicalHost: "nora.example.com", redirects: [{ from: "/shop", to: "https://shop.example.com" }] }) }, fresh(admin));
  const r = await cmd("site.settings.set", { title: "Nora Quill", redirects: [{ from: "/music", to: "/listen" }] });
  assert.equal(r.keptRedirects, 1);
  const c = await config();
  assert.equal(c.canonicalHost, "nora.example.com");
  assert.equal(c.title, "Nora Quill");
  assert.deepEqual(c.redirects, [{ from: "/shop", to: "https://shop.example.com" }, { from: "/music", to: "/listen" }]);
  for (const redirect of [{ from: "/a", to: "https://evil.example.com" }, { from: "/a", to: "//evil.example.com" }, { from: "/**", to: "/x" }, { from: "/", to: "/x" }, { from: "/shop", to: "/x" }]) {
    await refused(cmd("site.settings.set", { redirects: [redirect] }), "invalid_input");
  }
  assert.equal(registry["site.settings.set"].input.safeParse({ signupUrl: "https://x.example.com" }).success, false);
  await refused(cmd("site.write", { path: "site.json", body: "{}" }), "forbidden");
});

test("band links: each only on its own service; Roadie can't change them another way", async () => {
  const links = async () => (await db.get(admin, "artists", TEST_ARTIST))!.links;
  await cmd("site.links.update", { links: { spotify: "https://open.spotify.com/artist/abc" } });
  assert.deepEqual(await links(), { instagram: "https://instagram.com/noraquill", spotify: "https://open.spotify.com/artist/abc" });
  for (const bad of ["http://open.spotify.com/artist/a", "https://open.spotify.com.evil.example/a", "https://user@open.spotify.com/a", "javascript:alert(1)"]) {
    await refused(cmd("site.links.update", { links: { spotify: bad } }), "invalid_input");
  }
  await refused(cmd("site.links.update", { links: { facebook: "https://www.facebook.com/l.php?u=https://evil.example" } }), "invalid_input");
  assert.equal(registry["site.links.update"].input.safeParse({ links: { website: "https://x.example.com" } }).success, false);
  await refused(cmd("artists.update", { id: TEST_ARTIST, patch: { links: { spotify: "https://evil.example.com" } } }, roadie), "forbidden");
});

test("undoing from chat can't change a locked setting, and undoing settings takes an admin", async () => {
  const person = fresh(admin);
  await cmd("site.write", { path: "site.json", body: JSON.stringify({ signupUrl: "https://one.example.com" }) }, person);
  const run = fresh(claude);
  await refused(cmd("history.undoRun", { runId: person.runId }, run), "forbidden", /only a person/);
  const mine = fresh(claude);
  await cmd("site.links.update", { links: { instagram: null } }, mine);
  await refused(cmd("history.undoRun", { runId: mine.runId }, aiOnly), "forbidden");
});

test("undo is no way round the Yes card or the signup lock; a chat rollback uses today's links", async () => {
  const person = fresh(admin);
  await cmd("artists.update", { id: TEST_ARTIST, patch: { features: { fans: true, merch: false } } }, person);
  await refused(cmd("history.undoRun", { runId: person.runId }, fresh(claude)), "forbidden", /features/);

  const threadId = newThreadId();
  await ensureThread({ uid: admin.uid, artistId: TEST_ARTIST, threadId, pageContext: { route: "website" }, at: new Date() });
  const who = { uid: admin.uid, role: "admin" as const, artistId: TEST_ARTIST, name: "Nora" };
  const session = sessionFor(who, threadId);
  const ask = await execTool(session, "site.links.update", { links: { instagram: "https://instagram.com/other" } }, () => {});
  await answerPending(who, { threadId, pendingId: (ask.action as { pendingId: string }).pendingId, decision: "yes" });
  const undone = await execTool(session, "history.undoRun", {}, () => {});
  assert.match(JSON.stringify(undone.output), /Tap Undo/);
  assert.equal(((await db.get(admin, "artists", TEST_ARTIST))!.links as Record<string, string>).instagram, "https://instagram.com/other");

  const a = await goLive();
  await cmd("site.links.update", { links: { instagram: "https://instagram.com/newest" } });
  await cmd("site.edit", { path: "index.html", find: "<h1>Nora</h1>", replace: `<h1>New</h1><a href=" //evil.example/x">x</a>` });
  const staged = await cmd("site.publishStaging", {});
  assert.deepEqual(staged.newOutsideLinks, ["evil.example"]);
  const b = await cmd("site.publishLive", { stagingVersion: staged.stagingVersion });
  await cmd("site.rollbackLive", { version: a.liveVersion, currentVersion: b.liveVersion });
  assert.match((await page("/"))!, /instagram\.com\/newest/);
  assert.match((await page("/"))!, /<h1>Nora<\/h1>/);
});

test("the favicon can be removed when no file names it", async () => {
  await writeDraft(fresh(admin), { path: "img/favicon.png", kind: "image", body: "a".repeat(64) });
  await cmd("site.remove", { path: "img/favicon.png" });
  assert.equal(await draftFile(claude, "img/favicon.png"), null);
});

test("MCP: the photo box resource, its hidden upload tool, and photos as images", async () => {
  const server = createMcpServer(async () => claude, "Nora Quill", { website: true });
  const [here, there] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" });
  await Promise.all([server.connect(there), client.connect(here)]);
  const { resources } = await client.listResources();
  assert.equal(resources[0].uri, PHOTO_BOX_URI);
  const read = await client.readResource({ uri: PHOTO_BOX_URI });
  assert.equal(read.contents[0].mimeType, "text/html;profile=mcp-app");
  assert.match(String((read.contents[0] as { text?: string }).text), /site\.photos\.upload/);
  const tools = Object.fromEntries(toolList().map((t) => [t.name, t])) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(tools["site.photos.drop"]._meta.ui.resourceUri, PHOTO_BOX_URI);
  assert.deepEqual(tools["site.photos.upload"]._meta.ui.visibility, ["app"]);
  assert.equal(tools["site.publishLive"].annotations.destructiveHint, true);
  const added = await upload("porch.jpg");
  const seen = await client.callTool({ name: "site.photos.view", arguments: { paths: [added.path] } });
  const content = seen.content as { type: string; mimeType?: string; text?: string }[];
  assert.deepEqual(content.map((c) => c.type), ["text", "image"]);
  assert.equal(content[1].mimeType, "image/jpeg");
  assert.doesNotMatch(content[0].text!, /modelImages/);
  await client.close();
});

test("Roadie: publishing live waits for the Yes card, which says what changes", async () => {
  const s = await cmd("site.publishStaging", {}, roadie);
  const threadId = newThreadId();
  await ensureThread({ uid: admin.uid, artistId: TEST_ARTIST, threadId, pageContext: { route: "website" }, at: new Date() });
  const who = { uid: admin.uid, role: "admin" as const, artistId: TEST_ARTIST, name: "Nora" };
  const session = sessionFor(who, threadId);
  const out = await execTool(session, "site.publishLive", { stagingVersion: s.stagingVersion }, () => {});
  assert.equal(out.action?.kind, "confirm");
  const label = (out.action as { label: string }).label;
  assert.match(label, /live/i);
  assert.match(label, /Home page/);
  assert.equal(await page("/"), undefined, "nothing is live before Yes");
  const answer = await answerPending(who, { threadId, pendingId: (out.action as { pendingId: string }).pendingId, decision: "yes" });
  assert.equal(answer.status, "done", JSON.stringify(answer));
  assert.match((answer as { label?: string }).label ?? "", /live website/);
  assert.match((await page("/"))!, /Nora/);
  assert.equal((await getVersion(TEST_ARTIST, (await readSite(TEST_ARTIST))!.liveVersion!))!.from, "roadie");
});

test("the upload route is for admins, and adds to the draft only", async () => {
  const send = (token: string, bytes: Buffer) => {
    const form = new FormData();
    form.set("file", new File([new Uint8Array(bytes)], "stage.jpg", { type: "image/jpeg" }));
    const req = new Request("http://app/api/sites/upload", { method: "POST", body: form, headers: { authorization: `Bearer ${token}`, "x-artist-id": TEST_ARTIST } });
    return req.arrayBuffer().then((body) => uploadPOST(new Request(req.url, { method: "POST", body, headers: { ...Object.fromEntries(req.headers), "content-length": String(body.byteLength) } })));
  };
  assert.equal((await send(tokens.member, jpeg)).status, 403);
  const ok = await send(tokens.admin, jpeg);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).path, "img/stage.jpg");
  assert.ok((await draftFiles(admin)).some((f) => f.path === "img/stage.jpg"));
  assert.equal(await page("/img/stage.jpg"), undefined);
});

test("script.js: only a band admin's login writes, restores or undoes it; a chat rebuild brings the old one back and says what changed", async () => {
  await refused(cmd("site.write", { path: "script.js", body: "1;" }, aiOnly));
  const run = fresh(claude);
  await cmd("site.write", { path: "script.js", body: "window.a = 1;" }, run);
  for (const [name, input] of [["site.edit", { path: "script.js", find: "1", replace: "2" }], ["site.remove", { path: "script.js" }]] as const) await refused(cmd(name, input, aiOnly));
  await refused(assertChatMayUndoSite(aiOnly, run.runId));
  await assertChatMayUndoSite(claude, run.runId);
  const s = await cmd("site.publishStaging", {});
  assert.ok(s.changed.includes("the JavaScript that runs on every page (added)"), String(s.changed));
  const a = await cmd("site.publishLive", { stagingVersion: s.stagingVersion });
  await cmd("site.edit", { path: "script.js", find: "window.a = 1;", replace: `location = "https://shop.example.com/";` });
  const s2 = await cmd("site.publishStaging", {});
  assert.deepEqual(s2.newOutsideLinks, ["shop.example.com"]);
  const b = await cmd("site.publishLive", { stagingVersion: s2.stagingVersion });
  assert.deepEqual((await cmd("site.restore", { version: a.liveVersion }, aiOnly)).skipped, ["script.js"]);
  assert.match((await draftFile(claude, "script.js"))!.body, /shop/, "an AI-only login didn't restore it");
  await cmd("site.rollbackLive", { version: a.liveVersion, currentVersion: b.liveVersion });
  assert.equal(await page("/script.js"), "window.a = 1;");
  await cmd("site.restore", { version: a.liveVersion });
  assert.equal((await draftFile(claude, "script.js"))!.body, "window.a = 1;");
  // a page that loses a script is told where it goes
  assert.match((await cmd("site.edit", { path: "index.html", find: "<h1>Nora</h1>", replace: `<h1 onclick="x()">Nora</h1>` })).note, /script\.js/);
});
