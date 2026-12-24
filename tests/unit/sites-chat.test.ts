import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { HEIC_HELP, PHOTO_LONG_SIDE, PHOTO_TARGET_BYTES, photoStem, processPhoto } from "@/server/sites/photos";
import { CHAT_KEYS, isPlainPath, lockedPart, mergeChatConfig } from "@/server/sites/config";
import { linkProblem } from "@/server/sites/links";
import { importConflicts } from "@/server/sites/importGuard";
import { siteGuide } from "@/server/sites/guide";
import { BLOCKS, EMBED_HOSTS, sanitizeCss } from "@/server/sites/sanitize";
import { referencedImages, type SiteFile } from "@/server/sites/render";

// docs/designs/sites/mcp-site-editing.md: the pure parts of editing a website from chat.

const solid = (width: number, height: number, channels: 3 | 4 = 3, alpha = 1) =>
  sharp({ create: { width, height, channels, background: { r: 20, g: 90, b: 140, alpha } } });
const refused = (p: Promise<unknown>, message: RegExp) => assert.rejects(p, (e: Error) => (assert.match(e.message, message), true));

test("a photo is turned upright, stripped of EXIF and made small enough", async () => {
  const rotated = await solid(300, 200).jpeg().withExif({ IFD0: { Copyright: "secret place" } }).withMetadata({ orientation: 6 }).toBuffer();
  const out = await processPhoto(rotated);
  assert.deepEqual([out.width, out.height, out.ext], [200, 300, "jpg"]);
  const meta = await sharp(out.bytes).metadata();
  assert.equal(meta.exif, undefined);
  assert.equal(meta.orientation, undefined);
  const big = await processPhoto(await solid(5000, 2500).jpeg().toBuffer());
  assert.equal(big.width, PHOTO_LONG_SIDE);
  assert.ok(big.bytes.length <= PHOTO_TARGET_BYTES);
});

test("a see-through photo stays PNG; saving over a path keeps its format", async () => {
  const clear = await solid(40, 40, 4, 0.5).png().toBuffer();
  assert.equal((await processPhoto(clear)).ext, "png");
  assert.equal((await processPhoto(await solid(40, 40, 4).png().toBuffer())).ext, "jpg");
  assert.equal((await processPhoto(clear, "webp")).type, "image/webp");
});

test("what isn't a still JPEG, PNG or WebP is refused", async () => {
  await refused(processPhoto(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>")), /JPEG, PNG or WebP/);
  await refused(processPhoto(Buffer.from("hello")), /JPEG, PNG or WebP/);
  await refused(processPhoto(await solid(10, 10).gif().toBuffer()), /JPEG, PNG or WebP/);
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(16)]);
  await assert.rejects(processPhoto(heic), (e: Error) => e.message === HEIC_HELP);
  const two = await sharp(Buffer.alloc(10 * 20 * 3, 200).fill(0, 0, 300), { raw: { width: 10, height: 20, channels: 3, pageHeight: 10 } }).webp({ loop: 0, delay: [100, 100] }).toBuffer();
  await refused(processPhoto(two), /animated/);
  await refused(processPhoto(Buffer.alloc(26_000_000, 1)), /25 MB/);
});

test("the test fixtures go through", async () => {
  for (const f of ["tests/fixtures/photo-landscape.jpg", "tests/fixtures/photo-rotated.jpg"]) assert.equal((await processPhoto(readFileSync(f))).ext, "jpg", f);
});

test("photo names", () => {
  assert.equal(photoStem("Band on the Porch!.HEIC"), "band-on-the-porch");
  assert.equal(photoStem("../../Été.jpeg"), "ete");
  assert.equal(photoStem("🎸.png"), "photo");
});

test("settings a chat may change, and what stays locked", () => {
  const current = { title: "Old", canonicalHost: "a.example", signupUrl: "https://s.example", redirects: [{ from: "/shop", to: "https://shop.example" }, { from: "/m", to: "/listen" }] };
  const merged = mergeChatConfig(current, { title: "New", canonicalHost: "evil.example", signupUrl: "https://evil.example", redirects: [{ from: "/x", to: "/y" }, { from: "/shop", to: "/z" }] });
  assert.equal(merged.title, "New");
  assert.equal(merged.canonicalHost, "a.example");
  assert.equal(lockedPart(JSON.stringify(merged)), lockedPart(JSON.stringify(current)));
  assert.deepEqual(merged.redirects, [{ from: "/shop", to: "https://shop.example" }, { from: "/x", to: "/y" }]);
  assert.notEqual(lockedPart(JSON.stringify({ ...current, signupForm: { action: "x" } })), lockedPart(JSON.stringify(current)));
  assert.equal(CHAT_KEYS.includes("signupUrl" as never), false);
  for (const p of ["//evil.example", "/a b", "/a:b", "/*", "https://x", "/a\\b", "x"]) assert.equal(isPlainPath(p), false, p);
  assert.equal(isPlainPath("/music/live.html"), true);
});

test("band links stay on their own service", () => {
  assert.equal(linkProblem("bandcamp", "https://nora.bandcamp.com/album/one"), undefined);
  assert.equal(linkProblem("youtube", "https://youtu.be/abc"), undefined);
  for (const [k, v] of [["bandcamp", "https://evilbandcamp.com/a"], ["instagram", "https://instagram.com.evil.example/a"], ["spotify", "https://open.spotify.com:444/a"], ["youtube", "https://www.youtube.com/redirect?q=x"], ["tiktok", "//tiktok.com/a"]] as const) {
    assert.ok(linkProblem(k, v), v);
  }
});

test("an import says no when it would lose a change made since the last one", () => {
  const imported = { "index.html": "1", "style.css": "1" };
  assert.deepEqual(importConflicts({ imported, draft: imported, incoming: { "index.html": "2", "style.css": "1" }, prune: true }), []);
  assert.equal(importConflicts({ imported, draft: { ...imported, "index.html": "chat" }, incoming: { "index.html": "2" }, prune: false }).length, 1);
  assert.equal(importConflicts({ imported, draft: { "style.css": "1" }, incoming: { "index.html": "1" }, prune: false }).length, 1, "removed in the draft");
  assert.equal(importConflicts({ imported, draft: { ...imported, "new.html": "x" }, incoming: { "index.html": "1", "style.css": "1" }, prune: true }).length, 1);
  assert.equal(importConflicts({ imported: {}, draft: { "index.html": "a" }, incoming: { "index.html": "b" }, prune: false }).length, 1);
});

test("only photos something refers to are published; CSS removals can't rebuild each other", () => {
  const files: SiteFile[] = [
    { path: "index.html", kind: "page", body: `<img src="/img/a.jpg">` },
    { path: "style.css", kind: "css", body: `body{background:url(img/b.png)}` },
    { path: "img/a.jpg", kind: "image", body: "a" }, { path: "img/b.png", kind: "image", body: "b" },
    { path: "img/c.jpg", kind: "image", body: "c" }, { path: "img/favicon.png", kind: "image", body: "f" },
  ];
  assert.deepEqual([...referencedImages(files)].sort(), ["img/a.jpg", "img/b.png", "img/favicon.png"]);
  assert.doesNotMatch(sanitizeCss("@imp@import x;ort url(//evil.example/x.css);"), /@import/i);
});

test("the guide names every block and embed host, and tells an AI-only login it can't publish", () => {
  const urls = { live: "https://l.example", staging: "https://s.example" };
  const guide = siteGuide({ name: "Nora", files: [{ path: "style.css", kind: "css", body: ".hero{}" }], isAdmin: true, urls });
  for (const x of [...BLOCKS, ...EMBED_HOSTS, "hero", "script.js", "site.publishStaging", "site.publishLive", "site.restore"]) assert.ok(guide.includes(x), x);
  assert.match(siteGuide({ name: "Nora", files: [], isAdmin: false, urls }), /can't publish/);
  assert.match(siteGuide({ name: "Nora", files: [], isAdmin: false, urls }), /script\.js[^\n]*not change it/);
});
