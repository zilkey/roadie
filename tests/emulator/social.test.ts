/** Posting to the band's Facebook Page, YouTube and TikTok (src/server/social) beside Instagram, and handing Instagram or TikTok to a person to finish. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { startAll } from "../../fakes/run-all";
import { SOCIALS_FOLDER_ID } from "../../fakes/fake-drive/server";
import type { SocialState } from "../../fakes/fake-meta/social";
import { registry } from "@/server/commands/registry";
import { dispatch } from "@/server/commands/dispatch";
import { publishTiming } from "@/server/commands/posts";
import { publishDue } from "@/server/scheduledPosts";
import { youtubeChunk } from "@/server/social/youtube";
import { gmailClient } from "@/server/integrations";
import { firestore } from "@/server/admin";
import { db } from "@/server/db";
import { newRunId, type Ctx } from "@/server/ctx";
import { GET as mediaGET } from "@/app/api/posts/media/[postId]/[index]/route";
import { GET as metaCallback } from "@/app/api/meta/callback/route";
import { GET as googleCallback } from "@/app/api/google/callback/route";
import { GET as tiktokCallback } from "@/app/api/tiktok/callback/route";
import { eligibleCommands, needsConfirm, summarize } from "@/server/assistant/policy";
import { dateTimeInZone } from "@/lib/timezone";
import type { SocialPlatform } from "@/lib/platforms";
import { resetEmulators, makeUser, TEST_ARTIST, SYS } from "./helpers";

/* eslint-disable @typescript-eslint/no-explicit-any */
let stop: () => Promise<void>, dir: string, META: string, app: http.Server, ctx: Ctx;
let rudy: { uid: string; token: string }, hugo: { uid: string; token: string };
const timing = { ...publishTiming };

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "fakes-"));
  const s = await startAll({ dataDir: dir, ephemeral: true });
  stop = s.close;
  process.env.DRIVE_BASE_URL = s.running["fake-drive"].url;
  process.env.GMAIL_BASE_URL = s.running["fake-gmail"].url;
  META = s.running["fake-meta"].url;
  Object.assign(process.env, {
    META_APP_ID: "fake-meta-app", META_CONFIG_ID: "fake-meta-config", META_APP_SECRET: "fake-meta-secret", META_TOKEN_KEY: Buffer.alloc(32, 7).toString("base64"),
    META_GRAPH_URL: META, META_IG_URL: `${META}/ig`, META_DIALOG_URL: `${META}/dialog/oauth`, META_PAGE_CONFIG_ID: "fake-page-config", META_RUPLOAD_URL: META,
    YOUTUBE_CLIENT_ID: "yt", YOUTUBE_CLIENT_SECRET: "yt-secret", YOUTUBE_API_URL: `${META}/yt`, YOUTUBE_AUTH_URL: `${META}/yt/auth`, YOUTUBE_TOKEN_URL: `${META}/yt/token`,
    TIKTOK_CLIENT_KEY: "tt", TIKTOK_CLIENT_SECRET: "tt-secret", TIKTOK_API_URL: `${META}/tt`, TIKTOK_AUTH_URL: `${META}/tt/auth`,
  });
  app = http.createServer(async (rq, rs) => {
    const m = /^\/api\/posts\/media\/([^/?]+)\/([^/?]+)/.exec(rq.url ?? "");
    if (!m) { rs.writeHead(404); rs.end(); return; }
    const res = await mediaGET(new Request(`http://app${rq.url}`), { params: Promise.resolve({ postId: decodeURIComponent(m[1]), index: m[2] }) });
    rs.writeHead(res.status, Object.fromEntries(res.headers));
    rs.end(Buffer.from(await res.arrayBuffer()));
  });
  await new Promise<void>((ok) => app.listen(0, "127.0.0.1", ok));
  process.env.APP_URL = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
});
after(async () => { await stop(); app.close(); fs.rmSync(dir, { recursive: true, force: true }); });

beforeEach(async () => {
  await resetEmulators();
  for (const u of [process.env.DRIVE_BASE_URL, META, process.env.GMAIL_BASE_URL]) await fetch(`${u}/__reset`, { method: "POST" });
  Object.assign(publishTiming, timing, { pollMs: 5 });
  rudy = await makeUser("rudy@example.com", "admin", { name: "Rudy" });
  hugo = await makeUser("hugo@example.com", "member", { name: "Hugo" });
  ctx = { uid: rudy.uid, role: "admin", via: "app", runId: newRunId(), artistId: TEST_ARTIST };
  await db.create(ctx, "artists", { timeZone: "America/Denver", slug: "band", name: "Band", driveFolderId: "fake-band-folder", links: {}, configurations: [] }, { id: TEST_ARTIST });
  await cmd("google.setPostsFolder", { folder: `https://drive.google.com/drive/folders/${SOCIALS_FOLDER_ID}` });
  await cmd("posts.setup", {});
});

const cmd = async (name: string, input: unknown, c: Ctx = ctx) => { const x = registry[name]; return (await x.run(c, x.input.parse(input))) as Record<string, any>; };
const rejects = (p: Promise<unknown>, c: string, re = /./) => assert.rejects(p, (e: any) => e.code === c && re.test(e.message));
const scenario = (body: Record<string, unknown>) => fetch(`${META}/__scenario`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const arrived = async () => (await (await fetch(`${META}/__social`)).json()) as SocialState;
const onInstagram = async () => ((await (await fetch(`${META}/__media`)).json()) as { media: any[] }).media;
const post = async (id: string) => (await db.get(SYS, "posts", id)) as Record<string, any>;

const CALLBACK = { facebook: metaCallback, youtube: googleCallback, tiktok: tiktokCallback };
async function signIn(platform: SocialPlatform) {
  const { url } = await cmd("social.connectUrl", { platform });
  const back = (await fetch(url, { redirect: "manual" })).headers.get("location")!;
  const fwd = await CALLBACK[platform](new Request(back));
  assert.equal(fwd.status, 303);
  return { back: new URL(back), q: new URL(fwd.headers.get("location")!) };
}
const connect = async (platform: SocialPlatform) => { const { q } = await signIn(platform); return cmd("social.finishConnect", { code: q.searchParams.get("social_code"), state: q.searchParams.get("social_state") }); };
async function connectInstagram() {
  const back = (await fetch((await cmd("meta.connectUrl", {})).url, { redirect: "manual" })).headers.get("location")!;
  const q = new URL((await metaCallback(new Request(back))).headers.get("location")!).searchParams;
  await cmd("meta.finishConnect", { code: q.get("meta_code"), state: q.get("meta_state") });
}
const connectAll = async () => { await connectInstagram(); for (const p of ["facebook", "youtube", "tiktok"] as const) await connect(p); };

async function video(o: { durationMs?: number; width?: number; height?: number } = {}) {
  const res = await fetch(`${process.env.DRIVE_BASE_URL}/files`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Encore.mp4", mimeType: "video/mp4", parents: [SOCIALS_FOLDER_ID], ownerEmail: "rudy@example.com", video: { width: o.width ?? 1080, height: o.height ?? 1920, durationMs: o.durationMs ?? 15_000 } }) });
  return ((await res.json()) as { id: string }).id;
}
/** A draft; a video's size is what the fake Drive really serves, since YouTube is sent every byte. */
async function draft(ids: string[], title = "Encore", caption = "Thanks, Denver <3") {
  const { id } = await cmd("posts.createDraft", { title, driveFileIds: ids });
  await cmd("posts.updateDraft", { id, patch: { caption } });
  const p = await post(id);
  if (p.media[0].mimeType.startsWith("video/")) {
    const bytes = (await (await fetch(`${process.env.DRIVE_BASE_URL}/files/${ids[0]}/content`)).arrayBuffer()).byteLength;
    await db.update(ctx, "posts", id, { media: [{ ...p.media[0], bytes }, ...p.media.slice(1)] });
  }
  return id as string;
}
const PHOTOS = ["fake-social-loose-1", "fake-social-loose-2"];

test("connecting: each platform's own sign-in comes back to Integrations; the account is named, the sign-in stored sealed and never answered; Disconnect forgets it", async () => {
  for (const [p, name] of [["facebook", "Nora Quill Band"], ["youtube", "Nora Quill"], ["tiktok", "noraquill"]] as const) {
    const { back, q } = await signIn(p);
    assert.equal(back.pathname, p === "facebook" ? "/api/meta/callback" : p === "youtube" ? "/api/google/callback" : "/api/tiktok/callback");
    assert.equal(q.pathname, "/artists/band/admin/mcp");
    assert.equal(q.searchParams.get("social"), p);
    const out = await cmd("social.finishConnect", { code: q.searchParams.get("social_code"), state: q.searchParams.get("social_state") });
    const a = out.accounts.find((x: any) => x.platform === p);
    assert.equal(a.connection.account.name, name);
    assert.equal(a.connection.connectedBy.name, "Rudy");
    assert.equal(a.problem, null);
    const raw = (await firestore().doc(`socialConnections/${TEST_ARTIST}__${p}`).get()).data()!;
    assert.match(raw.token, /^v1:/);
    assert.doesNotMatch(JSON.stringify([raw, out]), /EAA|yt-access|yt-refresh|tt-access|tt-refresh/);
  }
  assert.deepEqual((await cmd("posts.accounts", {})).accounts.map((a: any) => a.platform), ["facebook", "youtube", "tiktok"]);
  const gone = await cmd("social.disconnect", { platform: "tiktok" });
  assert.equal(gone.accounts.find((x: any) => x.platform === "tiktok").connection, null);
});

test("connecting: refused for another admin's or a forged state, a member, a cancelled sign-in, two Pages, and a permission left off", async () => {
  const { q } = await signIn("youtube");
  const other = await makeUser("nora@example.com", "admin", { name: "Nora" });
  await rejects(cmd("social.finishConnect", { code: "x", state: q.searchParams.get("social_state") }, { ...ctx, uid: other.uid }), "invalid_state");
  await rejects(cmd("social.finishConnect", { code: "x", state: "social.forged.state" }), "invalid_state");
  assert.equal((await tiktokCallback(new Request("http://x/api/tiktok/callback?code=c&state=social.forged.state"))).status, 400);
  for (const n of ["social.status", "social.connectUrl", "social.disconnect"]) assert.equal((await dispatch(n, `Bearer ${hugo.token}`, n === "social.status" ? {} : { platform: "youtube" }, TEST_ARTIST)).status, 403, n);
  await scenario({ social: { cancel: true } });
  assert.equal((await signIn("tiktok")).q.searchParams.get("social_error"), "access_denied");
  await scenario({ social: { cancel: false, pages: 2 } });
  await rejects(connect("facebook"), "social_several_accounts", /tick only the band's/);
  await scenario({ scenario: "declined", social: { pages: 1 } });
  await rejects(connect("facebook"), "social_declined", /pages_manage_posts/);
  assert.ok(!eligibleCommands("admin").some((c: any) => (c.name ?? c).startsWith("social.")), "never Roadie's");
});

test("not set up: a placeholder key counts as none", async () => {
  process.env.TIKTOK_CLIENT_SECRET = "unset";
  try {
    assert.equal((await cmd("social.status", {})).accounts.find((x: any) => x.platform === "tiktok").configured, false);
    await rejects(cmd("social.connectUrl", { platform: "tiktok" }), "social_not_configured");
  } finally { process.env.TIKTOK_CLIENT_SECRET = "tt-secret"; }
});

test("one video goes to all four by default: a Reel, a Page Reel, a public YouTube video in pieces, and the TikTok inbox", async () => {
  await connectAll();
  const id = await draft([await video()]);
  await cmd("posts.updateDraft", { id, patch: { captions: { facebook: "For Facebook" } } });
  const was = youtubeChunk.bytes;
  youtubeChunk.bytes = 7;
  let r;
  try { r = await cmd("posts.publish", { id }); } finally { youtubeChunk.bytes = was; }
  assert.equal(r.status, "posted", r.error);
  assert.deepEqual(r.results.map((x: any) => [x.platform, x.state]), [["instagram", "posted"], ["facebook", "posted"], ["youtube", "posted"], ["tiktok", "posted"]]);
  const s = await arrived();
  assert.deepEqual(s.videos.map((v) => [v.kind, v.title, v.caption, v.live]), [["reel", "Encore", "For Facebook", true]]);
  assert.deepEqual(s.uploads.map((u) => [u.title, u.description, u.privacy, u.done, u.got === u.total]), [["Encore", "Thanks, Denver ‹3", "public", true, true]]);
  assert.deepEqual(s.inbox.map((i) => i.kind), ["video"]);
  assert.equal((await onInstagram())[0].caption, "Thanks, Denver <3");
  const p = await post(id);
  assert.equal(p.status, "posted");
  assert.match(p.facebook.permalink, /^https:\/\/www\.facebook\.com\/reel\//);
  assert.match(p.youtube.permalink, /^https:\/\/www\.youtube\.com\/watch\?v=ytvideo-/);
  assert.equal(p.tiktok.permalink, null);
  const row = (await cmd("posts.list", {})).posts[0];
  assert.deepEqual(row.alsoOn.map((x: any) => x.platform), ["facebook", "youtube", "tiktok"]);
  await rejects(cmd("posts.publish", { id }), "post_locked");
});

test("photos: Facebook gets one post with them all and their alt text, TikTok the photos and caption; YouTube is left out", async () => {
  await connectAll();
  const id = await draft(PHOTOS, "Tour");
  await cmd("posts.updateDraft", { id, patch: { items: { [PHOTOS[0]]: { alt: "Nora at the mic" }, [PHOTOS[1]]: { alt: "" } } } });
  const r = await cmd("posts.publish", { id });
  assert.deepEqual(r.results.map((x: any) => x.platform), ["instagram", "facebook", "tiktok"]);
  const s = await arrived();
  assert.equal(s.feed.length, 1);
  assert.equal(s.feed[0].message, "Thanks, Denver <3");
  assert.deepEqual(s.feed[0].photos.map((u) => new URL(u).pathname), [`/api/posts/media/${id}/0`, `/api/posts/media/${id}/1`]);
  assert.deepEqual(s.feed[0].alts, ["Nora at the mic", null]);
  assert.deepEqual([s.inbox[0].kind, s.inbox[0].urls.length, s.inbox[0].title, s.inbox[0].description], ["photo", 2, "Tour", "Thanks, Denver <3"]);
  // One photo is a photo post with its caption.
  const one = await draft(["fake-social-late"], "Poster");
  assert.equal((await cmd("posts.publish", { id: one, targets: ["facebook"] })).error, undefined);
  assert.equal((await arrived()).photos.filter((x) => x.published)[0].caption, "Thanks, Denver <3");
  assert.equal((await onInstagram()).length, 1, "only where it was told to go");
});

test("a wide or long video is an ordinary Page video; YouTube asked for photos says why", async () => {
  await connect("facebook"); await connect("youtube");
  const id = await draft([await video({ width: 1920, height: 1080 })]);
  assert.equal((await cmd("posts.publish", { id, targets: ["facebook"] })).status, "posted");
  assert.equal((await arrived()).videos[0].kind, "video");
  const photos = await draft(PHOTOS, "Tour");
  const r = await cmd("posts.publish", { id: photos, targets: ["youtube"] });
  assert.deepEqual([r.status, r.error], ["failed", "YouTube takes one video, with no photos"]);
});

test("one refusing doesn't stop the others; posting again only does what's left; it can't be deleted; Leave out the rest marks it posted", async () => {
  await connectAll();
  const id = await draft([await video()]);
  await scenario({ social: { ttFail: "spam_risk_too_many_pending_share", ytFail: "The user has exceeded the number of videos they may upload." } });
  const r = await cmd("posts.publish", { id });
  assert.equal(r.status, "failed");
  assert.equal(r.processing, undefined);
  assert.match(r.error, /YouTube said: The user has exceeded/);
  assert.match(r.error, /TikTok takes at most 5 unfinished posts a day/);
  let p = await post(id);
  assert.equal(p.status, "failed");
  assert.ok(p.instagram && p.facebook.state === "posted");
  await rejects(cmd("posts.deleteDraft", { id }), "post_locked", /already on Instagram and Facebook/);
  await scenario({ social: { ytFail: "" } });
  const again = await cmd("posts.publish", { id });
  assert.deepEqual(again.results.map((x: any) => x.state), ["posted", "posted", "posted", "failed"]);
  assert.equal((await onInstagram()).length, 1);
  assert.equal((await arrived()).videos.length, 1, "Facebook isn't sent it twice");
  assert.equal((await cmd("posts.skipFailed", { id })).status, "posted");
  p = await post(id);
  assert.deepEqual([p.status, p.targets, p.error], ["posted", ["instagram", "facebook", "youtube"], undefined]);
  const fresh = await draft(PHOTOS, "New");
  await rejects(cmd("posts.skipFailed", { id: fresh }), "invalid_input");
});

test("still processing: kept and picked up next time, never sent twice, even when the caption changed", async () => {
  await connect("facebook"); await connect("tiktok");
  const id = await draft([await video()]);
  await scenario({ social: { fbPolls: 10_000, ttPolls: 10_000 } });
  publishTiming.waitMs = 40;
  const r = await cmd("posts.publish", { id });
  assert.deepEqual([r.status, r.processing], ["failed", true]);
  assert.match(r.error, /Facebook is still processing it/);
  assert.ok((await post(id)).facebook.resume);
  await cmd("posts.updateDraft", { id, patch: { caption: "Changed" } });
  // The fake finishes them.
  const again = await cmd("posts.publish", { id });
  assert.equal(again.processing, true);
  const s = await arrived();
  assert.deepEqual([s.videos.length, s.inbox.length], [1, 1]);
});

test("YouTube: a dropped piece carries on from what YouTube has; a link that no longer works starts over", async () => {
  await connect("youtube");
  const id = await draft([await video()]);
  const was = youtubeChunk.bytes;
  youtubeChunk.bytes = 7;
  try {
    await scenario({ social: { ytDrop: 1 } });
    const r = await cmd("posts.publish", { id });
    assert.deepEqual([r.status, r.processing], ["failed", true]);
    const kept = (await post(id)).youtube.resume;
    assert.doesNotMatch(kept, /http/, "the upload's address is sealed");
    assert.equal((await cmd("posts.publish", { id })).status, "posted");
    assert.equal((await arrived()).uploads.length, 1);
  } finally { youtubeChunk.bytes = was; }
});

test("sign-ins renew by themselves (TikTok's refresh token changes each time); a refused renewal says Sign in again and stops only that platform", async () => {
  await connect("youtube"); await connect("tiktok");
  const due = () => Promise.all((["youtube", "tiktok"] as const).map((p) => firestore().doc(`socialConnections/${TEST_ARTIST}__${p}`).update({ accessExpires: Date.now() })));
  for (let i = 0; i < 2; i++) {
    await due();
    await scenario({ social: { ytExpire: true, ttExpire: true } });
    assert.deepEqual((await cmd("social.status", {})).accounts.map((a: any) => a.problem), [null, null, null]);
  }
  await due();
  await scenario({ social: { ytRevoked: true } });
  const id = await draft([await video()]);
  const r = await cmd("posts.publish", { id });
  assert.deepEqual(r.results.map((x: any) => [x.platform, x.state]), [["youtube", "failed"], ["tiktok", "posted"]]);
  assert.match(r.error, /YouTube needs signing in again/);
  assert.match((await cmd("social.status", {})).accounts[1].problem, /expired or revoked/);
  // Nothing at all to post with: said at once, and the post is left as it was.
  const other = await draft([await video()], "Other");
  await rejects(cmd("posts.publish", { id: other, targets: ["youtube"] }), "social_sign_in_again");
  assert.equal((await post(other)).status, "draft");
});

const inMinutes = (min: number) => dateTimeInZone("America/Denver", new Date(Date.now() + min * 60_000));
test("scheduled: the platforms are settled when it's scheduled; a platform still processing is tried again, one that refused isn't, and the email names it", async () => {
  await connectAll();
  const id = await draft([await video()]);
  await rejects(cmd("posts.schedule", { id: await draft(PHOTOS, "Tour"), at: inMinutes(10), targets: ["youtube"] }), "invalid_input", /YouTube takes one video/);
  await cmd("posts.schedule", { id, at: inMinutes(10), targets: ["facebook", "tiktok"] });
  assert.deepEqual((await post(id)).targets, ["facebook", "tiktok"]);
  await scenario({ social: { ttFail: "spam_risk_too_many_posts", fbPolls: 20 } });
  publishTiming.waitMs = 20;
  const due = new Date(Date.now() + 11 * 60_000);
  assert.equal((await publishDue(due)).results[0].outcome, "retry");
  await scenario({ social: { ttFail: "" } });
  publishTiming.waitMs = 5_000;
  const last = (await publishDue(due)).results[0];
  assert.equal(last.outcome, "failed", "TikTok had refused it: not asked again");
  const p = await post(id), s = await arrived();
  assert.equal(p.facebook.state, "posted");
  assert.deepEqual([s.videos.length, s.inbox.length], [1, 0]);
  assert.match(last.error!, /posted too much today/);
  assert.equal((await onInstagram()).length, 0);
});

test("a post scheduled before there were other platforms still goes only to Instagram", async () => {
  await connectAll();
  const id = await draft(PHOTOS, "Tour");
  await cmd("posts.schedule", { id, at: inMinutes(10) });
  await db.update(ctx, "posts", id, { targets: null });
  assert.equal((await publishDue(new Date(Date.now() + 11 * 60_000))).results[0].outcome, "posted");
  const s = await arrived();
  assert.deepEqual([(await onInstagram()).length, s.feed.length, s.inbox.length], [1, 0, 0]);
});

test("Instagram by hand: nothing goes to Instagram; an admin is emailed the caption and a link, saves the photos from the post, and says when it's up", async () => {
  await connectInstagram();
  const nora = await makeUser("nora@example.com", "admin", { name: "Nora" });
  const who = await cmd("posts.accounts", {});
  assert.deepEqual([who.finishers.map((f: any) => f.name).sort(), who.me], [["Nora", "Rudy"], rudy.uid], "admins only");
  const id = await draft(PHOTOS, "Tour");
  await rejects(cmd("posts.updateDraft", { id, patch: { finisher: hugo.uid } }), "invalid_input");
  await cmd("posts.updateDraft", { id, patch: { modes: { instagram: "notify" }, finisher: nora.uid } });
  const r = await cmd("posts.publish", { id });
  assert.deepEqual([r.status, r.results], ["posted", [{ platform: "instagram", state: "posted", permalink: null, finish: true }]]);
  assert.equal((await onInstagram()).length, 0);
  const [mail] = await gmailClient().listMessages({ account: "rudy@example.com" });
  assert.deepEqual([mail.subject, mail.to], ["Ready for Instagram: Tour", ["nora@example.com"]]);
  assert.match(mail.body, new RegExp(`/artists/band/posts/${id}[^]*Thanks, Denver <3`));
  assert.deepEqual((await cmd("posts.list", {})).posts[0].finish, ["instagram"]);
  const { files } = await cmd("posts.get", { id });
  assert.equal(files.length, 2);
  const got = await fetch(`${process.env.APP_URL}${files[0].url}`);
  assert.deepEqual([got.status, got.headers.get("content-type")], [200, "image/jpeg"]);
  await rejects(cmd("posts.publish", { id }), "post_locked");
  await cmd("posts.markFinished", { id, platform: "instagram" });
  assert.equal((await cmd("posts.list", {})).posts[0].finish, undefined);
  assert.equal((await cmd("posts.get", { id })).files, undefined);
  await rejects(cmd("posts.markFinished", { id, platform: "instagram" }), "invalid_input");
});

test("Instagram by hand: an email that can't be sent leaves the post to try again", async () => {
  await connectInstagram();
  const id = await draft(PHOTOS, "Tour");
  await cmd("posts.updateDraft", { id, patch: { modes: { instagram: "notify" } } });
  await fetch(`${process.env.GMAIL_BASE_URL}/__fail`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: 500 }) });
  const r = await cmd("posts.publish", { id });
  assert.equal(r.status, "failed");
  assert.match(r.error, /couldn't email Rudy/);
});

const CHOICES = { privacy: "SELF_ONLY", comments: true, duet: true, stitch: false, ownBrand: true, paidPartnership: false };
test("TikTok straight to the profile: what the person chose goes with it, what the account has off stays off, and it links once public", async () => {
  await connect("tiktok");
  const o = await cmd("posts.tiktokOptions", {});
  assert.deepEqual([o.direct, o.name, o.duetOff, o.privacy.length], [true, "Nora Quill", true, 3]);
  const id = await draft([await video()]);
  await cmd("posts.updateDraft", { id, patch: { modes: { tiktok: "direct" } } });
  await rejects(cmd("posts.schedule", { id, at: inMinutes(10) }), "invalid_input", /who can see it/);
  assert.match((await cmd("posts.publish", { id })).error, /who can see it/);
  // Not audited yet: public is refused, in words that say what to do.
  await cmd("posts.updateDraft", { id, patch: { tiktokPost: { ...CHOICES, privacy: "PUBLIC_TO_EVERYONE" } } });
  assert.match((await cmd("posts.publish", { id })).error, /audited/);
  await scenario({ social: { ttAudited: true } });
  assert.equal((await cmd("posts.publish", { id })).status, "posted");
  assert.deepEqual((await arrived()).inbox[0].direct, { privacy_level: "PUBLIC_TO_EVERYONE", disable_comment: false, brand_organic_toggle: true, brand_content_toggle: false, title: "Thanks, Denver <3", disable_duet: true, disable_stitch: true });
  const t = (await post(id)).tiktok;
  assert.equal(t.permalink, "https://www.tiktok.com/@noraquill/video/7512345678901234567", "the long id is kept exactly");
  assert.equal(t.finish, undefined);

  const photos = await draft(PHOTOS, "Tour");
  await cmd("posts.updateDraft", { id: photos, patch: { modes: { tiktok: "direct" }, tiktokPost: CHOICES } });
  assert.equal((await cmd("posts.publish", { id: photos })).status, "posted");
  const d = (await arrived()).inbox[1].direct!;
  assert.deepEqual([d.title, d.description, d.privacy_level, "disable_duet" in d], ["Tour", "Thanks, Denver <3", "SELF_ONLY", false]);
  assert.equal((await post(photos)).tiktok.permalink, null, "private: no public link");
  await scenario({ social: { ttNoDirect: true } });
  assert.equal((await cmd("posts.tiktokOptions", {})).direct, false);
});

test("no answer to the call that publishes: said, and never tried again by itself", async () => {
  await connect("facebook");
  const id = await draft(PHOTOS, "Tour");
  await cmd("posts.schedule", { id, at: inMinutes(10) });
  const real = globalThis.fetch;
  // Facebook gets the post, but its answer is lost.
  globalThis.fetch = (async (u: any, o: any) => { const res = await real(u, o); if (String(u).endsWith("/feed")) throw new TypeError("fetch failed"); return res; }) as typeof fetch;
  let out;
  try { out = (await publishDue(new Date(Date.now() + 11 * 60_000))).results[0]; } finally { globalThis.fetch = real; }
  assert.equal(out.outcome, "failed");
  assert.match(out.error!, /may have gone out/);
  assert.equal((await arrived()).feed.length, 1);
});

test("Roadie: the card names every platform, and posting still asks", () => {
  assert.equal(summarize("posts.publish", { id: "p", targets: ["instagram", "facebook", "tiktok"] }, undefined, { title: "Tour", count: 3 }), "Post Tour (3 photos) to Instagram, Facebook and TikTok (its inbox, to finish there) now");
  assert.match(summarize("posts.publish", { id: "p", targets: ["instagram"] }, undefined, { title: "Tour", count: 3, modes: { instagram: "notify" } }), /to Instagram \(a person is emailed to finish it\)/);
  for (const n of ["posts.publish", "posts.schedule", "posts.skipFailed"]) assert.ok(needsConfirm(n, { id: "p" }), n);
});
