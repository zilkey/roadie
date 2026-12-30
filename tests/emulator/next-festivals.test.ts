/**
 * The band's home town (artists.update) and a campaign's Next 10 festivals (campaigns.nextFestivals): who is in the running, the
 * scores with real distances, the map lookups it charges for, and that it stays inside the band and the campaign.
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startAll } from "../../fakes/run-all";
import { registry } from "@/server/commands/registry";
import { db } from "@/server/db";
import { firestore } from "@/server/admin";
import { newRunId, type Ctx } from "@/server/ctx";
import { isExcluded, isReadOnly } from "@/server/assistant/policy";
import { groupOf } from "@/server/assistant/toolset";
import type { NextFestivals } from "@/lib/nextFestivals";
import { resetEmulators, makeUser, TEST_ARTIST, SYS } from "./helpers";

const OTHER = "other-band";
const NOW = new Date("2026-12-30T18:00:00Z");
const BOULDER = { city: "Boulder", state: "CO" };
let ctx: Ctx, octx: Ctx, campaign: string;
let stop: () => Promise<void>, dir: string;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "fakes-"));
  const s = await startAll({ dataDir: dir, ephemeral: true });
  stop = s.close;
  process.env.ORS_BASE_URL = s.running["fake-ors"].url;
});
after(async () => { await stop(); fs.rmSync(dir, { recursive: true, force: true }); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const cmd = async <T = Record<string, any>>(name: string, input: unknown, c: Ctx = ctx) => (await registry[name].run(c, registry[name].input.parse(input))) as T;
const next = (id: string = campaign, c: Ctx = ctx) => cmd<NextFestivals>("campaigns.nextFestivals", { id }, c);
const setHome = (homeTown: unknown, c: Ctx = ctx) => cmd("artists.update", { id: c.artistId, patch: { homeTown } }, c);
/** Put a town on the map (the geocode cache), where it really is. */
const place = (text: string, lat: number, lng: number) =>
  firestore().doc(`geocodes/${createHash("sha256").update(text.toLowerCase()).digest("hex")}`).set({ text: text.toLowerCase(), lat, lng, at: NOW });
const lookups = async () => Number((await firestore().doc(`usage/${TEST_ARTIST}_2026-12-30`).get()).get("maps") ?? 0);

type Fest = { city?: string; genres?: string; startDate?: string; year?: number; appDeadline?: unknown; status?: string; campaignId?: string | null; festivalId?: string };
async function fest(name: string, o: Fest = {}, c: Ctx = ctx) {
  const festivalId = o.festivalId ?? (await cmd("festivals.create", { name, type: "festival", address: { city: o.city ?? "Boulder", state: "CO" }, ...(o.genres ? { genres: o.genres } : {}) }, c)).id as string;
  const year = o.year ?? 2027;
  const editionId = (await cmd("editions.create", { festivalId, year, label: String(year), ...(o.startDate ? { startDate: o.startDate } : {}), ...(o.appDeadline ? { appDeadline: o.appDeadline } : {}) }, c)).id as string;
  const into = o.campaignId === undefined ? campaign : o.campaignId;
  const pitchId = (await cmd("pitches.flag", { kind: "edition", id: editionId, ...(into ? { campaignId: into } : {}) }, c)).id as string;
  if (o.status) await cmd("pitches.move", { id: pitchId, status: o.status }, c);
  return { festivalId, editionId, pitchId };
}

beforeEach(async () => {
  await resetEmulators();
  const a = await makeUser("rudy@example.com", "admin", { name: "Rudy" });
  ctx = { uid: a.uid, role: "admin", via: "app", runId: newRunId(), artistId: TEST_ARTIST, now: NOW };
  const o = await makeUser("olga@example.com", "admin", { name: "Olga", artistId: OTHER });
  octx = { uid: o.uid, role: "admin", via: "app", runId: newRunId(), artistId: OTHER, now: NOW };
  await db.create(ctx, "artists", { timeZone: "America/Denver", slug: "band", name: "Band", driveFolderId: "", links: {}, configurations: [], genres: ["indie pop", "indie rock"] }, { id: TEST_ARTIST });
  await db.create(octx, "artists", { timeZone: "America/Denver", slug: "other", name: "Other", driveFolderId: "", links: {}, configurations: [] }, { id: OTHER });
  campaign = (await cmd("campaigns.create", { name: "Festivals 2027" })).id;
});

test("home town: a city and a state, null clears it, both parts needed", async () => {
  await setHome({ city: " Boulder ", state: "CO" });
  assert.deepEqual((await db.get(SYS, "artists", TEST_ARTIST))!.homeTown, BOULDER);
  await setHome(null);
  assert.equal((await db.get(SYS, "artists", TEST_ARTIST))!.homeTown, undefined);
  for (const bad of [{ city: "Boulder" }, { city: "Boulder", state: " " }, { ...BOULDER, zip: "80302" }, "Boulder, CO"]) {
    assert.throws(() => registry["artists.update"].input.parse({ id: TEST_ARTIST, patch: { homeTown: bad } }), JSON.stringify(bad));
  }
  await assert.rejects(cmd("artists.update", { id: OTHER, patch: { homeTown: BOULDER } }), (e: { status?: number }) => e.status === 403);
});

test("nextFestivals: admins only, a read, in Roadie's campaigns group", () => {
  assert.deepEqual(registry["campaigns.nextFestivals"].roles, ["admin"]);
  assert.ok(!isExcluded("campaigns.nextFestivals"));
  assert.ok(isReadOnly("campaigns.nextFestivals"));
  assert.equal(groupOf("campaigns.nextFestivals"), "campaigns");
});

test("scores with real distances, best first", async () => {
  await setHome(BOULDER);
  await place("Boulder, CO", 40.015, -105.2705);
  await place("Denver, CO", 39.7392, -104.9903);
  await place("Durango, CO", 37.2753, -107.8801);
  await fest("Far Fest", { city: "Durango", genres: "Indie Rock", startDate: "2027-12-30" });
  await fest("Home Fest", { genres: "Indie", startDate: "2026-12-30" });
  await fest("City Fest", { city: "Denver", genres: "Bluegrass" });
  const r = await next();
  assert.deepEqual([r.homeTown, r.homeFound, r.total], ["Boulder, CO", true, 3]);
  assert.deepEqual(r.rows.map((x) => x.name), ["Home Fest", "Far Fest", "City Fest"]);
  const [home, far, city] = r.rows;
  assert.deepEqual([home.miles, home.scores], [0, { genre: 0.75, location: 1, date: 1, total: 2.75 }]);
  assert.ok(far.miles! > 200 && far.miles! < 260, `Durango is ${far.miles} mi`);
  assert.deepEqual(far.scores, { genre: 1, location: 0, date: 0, total: 1 });
  assert.ok(city.miles! >= 23 && city.miles! <= 26, `Denver is ${city.miles} mi`);
  assert.ok(city.scores.location > 0.86 && city.scores.location < 0.89);
  assert.deepEqual([city.scores.genre, city.scores.date, city.startDate], [0, 0, undefined], "no date: still listed, 0 for date");
  assert.equal(await lookups(), 0, "every town was already on the map");
});

test("who is left out: pitched ones, past ones, a confirmed deadline gone by, other campaigns, venues; and a year is a row once", async () => {
  await fest("Pitched", { status: "pitched" });
  await fest("Over", { startDate: "2026-12-01", year: 2026 });
  await fest("Closed", { appDeadline: { date: "2026-12-01", sure: "confirmed" } });
  await fest("Guess", { appDeadline: { date: "2026-12-01", sure: "estimated" } });
  await fest("Someday", { status: "idea" });
  await fest("Elsewhere", { campaignId: null });
  const two = await fest("Twice", { startDate: "2027-11-01" });
  await fest("Twice", { festivalId: two.festivalId, year: 2028, startDate: "2028-11-01" });
  const r = await next();
  assert.deepEqual(r.rows.map((x) => x.name).sort(), ["Guess", "Someday", "Twice"]);
  assert.equal(r.rows.find((x) => x.name === "Twice")!.year, 2027);
  assert.deepEqual((await next("ongoing")).rows.map((x) => x.name), ["Elsewhere"]);
});

test("ten at most; marking one pitched moves the next one up", async () => {
  const all = [];
  for (let i = 0; i < 11; i++) all.push(await fest(`Fest ${String(i).padStart(2, "0")}`, { startDate: `2027-0${1 + Math.floor(i / 3)}-${10 + i}` }));
  const r = await next();
  assert.deepEqual([r.total, r.rows.length, r.rows[0].name], [11, 10, "Fest 00"]);
  assert.ok(!r.rows.some((x) => x.name === "Fest 10"));
  await cmd("pitches.move", { id: all[0].pitchId, status: "pitched" });
  const after_ = await next();
  assert.deepEqual([after_.total, after_.rows[0].name, after_.rows[9].name], [10, "Fest 01", "Fest 10"]);
});

test("no home town: nothing is looked up and location is 0", async () => {
  await fest("Fest", { startDate: "2026-12-30" });
  const r = await next();
  assert.deepEqual([r.homeTown, r.homeFound, r.rows[0].miles, r.rows[0].scores.location], [null, false, null, 0]);
  assert.equal(await lookups(), 0);
});

test("each new town is looked up and charged once, then remembered", async () => {
  await setHome(BOULDER);
  await fest("A", { city: "Lyons" });
  await fest("B", { city: "Lyons" });
  await fest("C", { city: "Salida" });
  assert.ok((await next()).rows.every((x) => x.miles !== null));
  assert.equal(await lookups(), 3, "Boulder, Lyons, Salida");
  await next();
  assert.equal(await lookups(), 3);
});

test("a town the map can't answer for is unknown and scores 0; past the day's map limit the list still comes", async () => {
  await setHome(BOULDER);
  await place("Boulder, CO", 40.015, -105.2705);
  await fest("Near");
  await fest("Lost", { city: "Nowhereville" });
  await firestore().doc("platform/limits").set({ maps: 0 });
  const r = await next();
  const lost = r.rows.find((x) => x.name === "Lost")!;
  assert.deepEqual([lost.town, lost.miles, lost.scores.location], ["Nowhereville, CO", null, 0]);
  assert.equal(r.rows.find((x) => x.name === "Near")!.miles, 0);
  await setHome({ city: "Atlantis", state: "CO" });
  const lostHome = await next();
  assert.deepEqual([lostHome.homeTown, lostHome.homeFound, lostHome.rows.every((x) => x.miles === null)], ["Atlantis, CO", false, true]);
});

test("another band's campaign isn't found", async () => {
  await assert.rejects(next(campaign, octx), (e: { status?: number }) => e.status === 404);
  await assert.rejects(next("nope"), (e: { status?: number }) => e.status === 404);
});
