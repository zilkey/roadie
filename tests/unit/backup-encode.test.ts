import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DocumentReference, GeoPoint, Timestamp, getFirestore } from "firebase-admin/firestore";
import { initializeApp } from "firebase-admin/app";
import { decode, encode, validateRow } from "@/server/backup";

// A backup is JSON on disk: every Firestore value type has to come back from encode → JSON → decode as what it was.
// 2026-11-29: site image bytes were written as {"0": 137, "1": 80, ...} (a Uint8Array's own entries), so 19 siteAssets
// docs failed validation on restore.

const viaJson = (v: unknown) => JSON.parse(JSON.stringify(encode(v)));
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255, 128, 7]);

test("bytes round-trip losslessly, as Buffer or plain Uint8Array (offset views included)", () => {
  const padded = Buffer.concat([Buffer.from([1, 2, 3]), png]);
  const view = new Uint8Array(padded.buffer, padded.byteOffset + 3, png.length);
  for (const bytes of [png, new Uint8Array(png), view, png.subarray(0)]) {
    const back = decode(viaJson({ data: bytes })) as { data: Uint8Array };
    assert.ok(back.data instanceof Uint8Array);
    assert.deepEqual(Buffer.from(back.data), png);
  }
  assert.deepEqual(viaJson(png), { __bytes: png.toString("base64") });
  const empty = decode(viaJson(new Uint8Array())) as Uint8Array;
  assert.ok(empty instanceof Uint8Array && empty.length === 0);
});

test("timestamps, dates, geopoints and nested values round-trip", () => {
  const ts = new Timestamp(1_700_000_000, 123_456_789);
  const back = decode(viaJson({ at: ts, when: new Date(1_700_000_000_500), where: new GeoPoint(39.74, -104.99), list: [{ at: ts, raw: png }], plain: { a: 1, b: null, c: "x" } })) as Record<string, unknown>;
  assert.ok((back.at as Timestamp).isEqual(ts));
  assert.ok((back.when as Timestamp).isEqual(Timestamp.fromMillis(1_700_000_000_500)));
  assert.ok((back.where as GeoPoint).isEqual(new GeoPoint(39.74, -104.99)));
  const [item] = back.list as { at: Timestamp; raw: Uint8Array }[];
  assert.ok(item.at.isEqual(ts));
  assert.deepEqual(Buffer.from(item.raw), png);
  assert.deepEqual(back.plain, { a: 1, b: null, c: "x" });
});

test("document references round-trip into the database restore writes to", () => {
  const db = getFirestore(initializeApp({ projectId: "demo-backup-encode" }, "backup-encode"));
  const ref = db.doc("artists/A/shows/s1");
  const enc = viaJson({ ref });
  assert.deepEqual(enc, { ref: { __ref: "artists/A/shows/s1" } });
  const back = decode(enc, db) as { ref: DocumentReference };
  assert.ok(back.ref instanceof DocumentReference && back.ref.isEqual(ref));
  assert.equal((decode(enc) as { ref: unknown }).ref, "artists/A/shows/s1", "without a database (validation) a reference is its path");
});

test("a map that merely has a tag-like key is left alone", () => {
  const v = { __bytes: "AAAA", other: 1 };
  assert.deepEqual(decode(viaJson(v)), v);
});

test("a site image from a backup validates", () => {
  const sha = createHash("sha256").update(png).digest("hex");
  const ts = { __ts: { seconds: 1_700_000_000, nanoseconds: 0 } };
  const data = viaJson({ artistId: "A", type: "image/png", size: png.length, data: png, name: "logo.png" });
  const row = { path: `sites/A/siteAssets/${sha}`, data: { ...data, id: sha, schemaVersion: 1, createdAt: ts, updatedAt: ts, createdBy: "u", updatedBy: "u", via: "app", runId: "r", deletedAt: null, rev: 1 } };
  assert.deepEqual(validateRow(row), []);
  const broken = { ...row, data: { ...row.data, data: Object.fromEntries([...png].map((b, i) => [String(i), b])) } };
  assert.ok(validateRow(broken).some((e) => e.includes("data")), "the old index-map form is what failed");
});
