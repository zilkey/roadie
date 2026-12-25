import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { startAll } from "../../fakes/run-all";
import { db } from "@/server/db";
import { firestore } from "@/server/admin";
import { registry } from "@/server/commands/registry";
import { newRunId, type Ctx } from "@/server/ctx";
import { driveClient } from "@/server/integrations";
import { handleChat } from "@/server/assistant/chat";
import { chatPhotoBytes, chatPhotos, saveChatPhoto } from "@/server/assistant/photos";
import { handleChatPhoto } from "@/server/assistant/photosRoute";
import { isEligible, needsConfirm } from "@/server/assistant/policy";
import { splitPhotoNote } from "@/lib/chat-photos";
import { resetEmulators, makeUser, venue, TEST_ARTIST, SYS } from "./helpers";

let stop: () => Promise<void>;
let dir: string;
let admin: { uid: string; token: string };
let ctx: Ctx;
let showId: string;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "fakes-"));
  const s = await startAll({ dataDir: dir, ephemeral: true });
  stop = s.close;
  process.env.DRIVE_BASE_URL = s.running["fake-drive"].url;
});
after(async () => { await stop(); fs.rmSync(dir, { recursive: true, force: true }); });

const cmd = async (name: string, input: unknown, c: Ctx = ctx) => {
  const x = registry[name];
  return (await x.run(c, x.input.parse(input))) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const code = (p: Promise<unknown>, c: string) => assert.rejects(p, (e: any) => e.code === c); // eslint-disable-line @typescript-eslint/no-explicit-any
/** Noise doesn't compress, so this is several parts long. */
const bigPng = () => { const w = 900, h = 800; const raw = Buffer.alloc(w * h * 3); for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761 >>> 13) & 255 ^ (Math.random() * 256); return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer(); };

beforeEach(async () => {
  await resetEmulators();
  await fetch(process.env.DRIVE_BASE_URL + "/__reset", { method: "POST" });
  admin = await makeUser("rudy@example.com", "admin", { name: "Rudy" });
  ctx = { uid: admin.uid, role: "admin", via: "app", runId: newRunId(), artistId: TEST_ARTIST };
  await db.create(ctx, "artists", { timeZone: "America/Denver", slug: "band", name: "Band", driveFolderId: "fake-band-folder", links: {}, configurations: [] }, { id: TEST_ARTIST });
  await cmd("projects.create", { kind: "band", name: "Band", isDefault: true });
  const venueId = (await cmd("venues.create", venue("Deep End", "Denver"))).id;
  showId = (await cmd("shows.create", { date: "2027-01-16", venueId, times: {}, needs: { poster: true, backline: false, merch: false } })).id;
});

const upload = (data: Buffer, name: string, token = admin.token) => {
  const f = new FormData();
  f.append("image", new File([new Uint8Array(data)], name, { type: "image/png" }));
  return handleChatPhoto(`Bearer ${token}`, f, TEST_ARTIST);
};

test("a picture is kept byte for byte, for its own sender only; anything that isn't a picture is refused", async () => {
  const png = await bigPng();
  assert.ok(png.length > 1_800_000, "more than two parts");
  const res = await upload(png, "Deep End poster.png");
  assert.equal(res.status, 200);
  const { id, name } = (await res.json()) as { id: string; name: string };
  assert.equal(name, "Deep End poster.png");
  const [p] = await chatPhotos(ctx, [id]);
  assert.ok((await chatPhotoBytes(p)).equals(png));
  assert.ok((await firestore().collection("chatPhotos").doc(id).get()).get("expiresAt"));

  await code(chatPhotos({ ...ctx, uid: "someone-else" }, [id]), "not_found");
  await code(chatPhotos({ ...ctx, artistId: "another-band" }, [id]), "not_found");
  assert.equal((await upload(Buffer.from("not a picture"), "x.png")).status, 400);
  const m = await makeUser("hugo@example.com", "member", { name: "Hugo" });
  assert.equal((await upload(png, "x.png", m.token)).status, 403);
});

test("shows.posters.addFromChat: the original goes in the show's folder and on its Posters card; a pasted one gets a real name", async () => {
  const png = await sharp({ create: { width: 40, height: 60, channels: 3, background: "#f0b400" } }).png().toBuffer();
  const { id } = await saveChatPhoto(ctx, png, "image.png");
  await code(cmd("shows.posters.addFromChat", { showId, photoIds: [id] }), "no_shows_folder");
  await cmd("google.setShowsFolder", { folder: "fake-folder-shows" });
  const out = await cmd("shows.posters.addFromChat", { showId, photoIds: [id] });
  assert.equal(out.ids.length, 1);
  const file = (await db.get(SYS, "files", out.ids[0]))!;
  assert.equal(file.kind, "poster");
  assert.equal(file.showId, showId);
  assert.equal(file.title, "2027-01-16 Deep End poster.png");
  assert.equal(file.mimeType, "image/png"); // (the fake Drive keeps no image bytes; that they come back whole is the test above)
  const [folder] = (await driveClient({ artistId: TEST_ARTIST }).get(file.driveFileId as string)).parents;
  assert.equal((await db.get(SYS, "shows", showId))!.driveFolderId, folder);
  await code(cmd("shows.posters.addFromChat", { showId: "nope", photoIds: [id] }), "not_found");
  assert.equal(isEligible("shows.posters.addFromChat", "admin"), true);
  assert.equal(needsConfirm("shows.posters.addFromChat", { showId, photoIds: Array(6).fill(id) }), false);
});

test("chat: a poster attached on a show's page goes on that show, and the picture's words are never read out", async () => {
  await cmd("google.setShowsFolder", { folder: "fake-folder-shows" });
  const { id } = await saveChatPhoto(ctx, await sharp({ create: { width: 40, height: 60, channels: 3, background: "#000" } }).png().toBuffer(), "flyer.png");
  const send = async (message: string, attachments: string[]) => {
    const res = await handleChat(`Bearer ${admin.token}`, { message, attachments, pageContext: { route: "show", recordKind: "show", recordId: showId } }, TEST_ARTIST);
    return { status: res.status, body: await res.text() };
  };
  const { status, body } = await send("add this poster", [id]);
  assert.equal(status, 200);
  assert.match(body, /Added a poster to/);
  const posters = (await db.list(SYS, "files")).filter((f) => f.showId === showId);
  assert.deepEqual(posters.map((f) => f.title), ["flyer.png"]);
  const threads = await firestore().collectionGroup("messages").get();
  const mine = threads.docs.map((d) => d.data()).find((m) => m.role === "user")!;
  assert.deepEqual(splitPhotoNote(mine.text), { text: "add this poster", photos: [{ id, name: "flyer.png" }] });

  // Somebody else's (or a made-up) picture: refused before anything is saved.
  assert.equal((await send("add this poster", ["a".repeat(20)])).status, 404);
});
