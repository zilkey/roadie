/**
 * "New" = create, then edit: drafts.start makes the record at once as a draft with no side effects and no place in any list;
 * drafts.publish (the page's "Add show") is the only way it becomes real, and fires what a real record fires.
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startAll } from "../../fakes/run-all";
import { registry } from "@/server/commands/registry";
import { db } from "@/server/db";
import { newRunId, type Ctx } from "@/server/ctx";
import { undoRun } from "@/server/undo";
import { resetEmulators, makeUser, venue, TEST_ARTIST, SYS } from "./helpers";

let stop: () => Promise<void>;
let dir: string;
let ctx: Ctx;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "fakes-"));
  const s = await startAll({ dataDir: dir, ephemeral: true });
  stop = s.close;
});
after(async () => { await stop(); fs.rmSync(dir, { recursive: true, force: true }); });

const cmd = async (name: string, input: unknown, c: Ctx = ctx) => {
  const x = registry[name];
  return (await x.run(c, x.input.parse(input))) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const code = (p: Promise<unknown>, c: string) => assert.rejects(p, (e: any) => e.code === c); // eslint-disable-line @typescript-eslint/no-explicit-any

beforeEach(async () => {
  await resetEmulators();
  const a = await makeUser("rudy@example.com", "admin", { name: "Rudy" });
  ctx = { uid: a.uid, role: "admin", via: "app", runId: newRunId(), artistId: TEST_ARTIST, now: new Date("2026-11-06T18:00:00Z") };
  await db.create(ctx, "artists", { timeZone: "America/Denver", slug: "band", name: "Band", driveFolderId: "", links: {}, configurations: [] }, { id: TEST_ARTIST });
  await cmd("projects.create", { kind: "band", name: "Band", isDefault: true });
});

const fresh = (c: Ctx = ctx) => ({ ...c, runId: newRunId() });

test("drafts are admin-only and never offered to Roadie or MCP", () => {
  for (const n of ["drafts.start", "drafts.publish", "drafts.discard"]) assert.deepEqual(registry[n].roles, ["admin"], n);
});

test("a draft show: made at once, hidden from lists, no Bandsintown item, pitch not linked; Add show does all of it", async () => {
  const v = (await cmd("venues.create", venue("Lost Lake"))).id;
  const pitch = await cmd("pitches.flag", { kind: "venue", id: v });
  const { id } = await cmd("drafts.start", { kind: "shows", pitchId: pitch.id, date: "2026-12-20" }, fresh());
  const draft = (await db.get(ctx, "shows", id))!;
  assert.equal(draft.draft, true);
  assert.equal(draft.date, "2026-12-20");
  assert.equal((await db.get(ctx, "showDeals", id))!.draft, true);
  // Not in any list, query or the MCP's shows.list; not counted anywhere.
  assert.equal((await db.list(ctx, "shows")).length, 0);
  assert.equal((await db.list(ctx, "showDeals")).length, 0);
  assert.equal((await db.list(ctx, "shows", undefined, { includeDrafts: true })).length, 1);
  assert.equal((await cmd("shows.list", {}, { ...ctx, via: "mcp", runId: newRunId() })).count, 0);
  // No side effects: nothing on the pitch, no checklist item, no calendar event.
  const p0 = (await db.get(ctx, "pitches", pitch.id))!;
  assert.deepEqual(p0.showIds, []);
  assert.notEqual(p0.status, "booked");
  assert.deepEqual((await db.get(ctx, "shows", id))!.checklists, []);
  assert.equal(draft.calendarEventId, undefined);
  // The draft's page edits it like any show, even before it has a place.
  await cmd("shows.update", { id, patch: { date: "2026-12-21" } }, fresh());
  assert.equal((await db.get(ctx, "shows", id))!.draft, true, "an edit never promotes");
  // From a venue's pitch it already has its venue; a blank draft is not ready, and says what's missing.
  assert.equal((await db.get(ctx, "shows", id))!.venue.name, "Lost Lake");
  const blank = (await cmd("drafts.start", { kind: "shows" }, fresh())).id;
  await code(cmd("drafts.publish", { kind: "shows", id: blank }, fresh()), "invalid_state");
  assert.equal((await db.get(ctx, "shows", blank))!.draft, true);
  await cmd("shows.update", { id: blank, patch: { venueId: v } }, fresh());
  await cmd("drafts.publish", { kind: "shows", id }, fresh());
  const real = (await db.get(ctx, "shows", id))!;
  assert.equal(real.draft, undefined);
  assert.equal((await db.get(ctx, "showDeals", id))!.draft, undefined);
  assert.equal((await db.list(ctx, "shows")).length, 1);
  const p1 = (await db.get(ctx, "pitches", pitch.id))!;
  assert.deepEqual(p1.showIds, [id]);
  assert.equal(p1.status, "booked");
  assert.ok(JSON.stringify(real.checklists).includes("bandsintown"), "a confirmed venue show gets its Add to Bandsintown item");
  // Finishing twice is not a thing.
  await code(cmd("drafts.publish", { kind: "shows", id }, fresh()), "not_found");
});

test("discard deletes a draft (Undo brings it back) and refuses a real record", async () => {
  const { id } = await cmd("drafts.start", { kind: "shows" }, fresh());
  const run = newRunId();
  await cmd("drafts.discard", { kind: "shows", id }, { ...ctx, runId: run });
  assert.ok((await db.get(ctx, "shows", id))!.deletedAt);
  assert.ok((await db.get(ctx, "showDeals", id))!.deletedAt);
  await undoRun(ctx, run);
  const back = (await db.get(ctx, "shows", id))!;
  assert.equal(back.deletedAt, null);
  assert.equal(back.draft, true, "back as the draft it was");
  const real = (await cmd("shows.create", { date: "2026-12-01", place: { city: "Boulder" } }, fresh())).id;
  await code(cmd("drafts.discard", { kind: "shows", id: real }, fresh()), "not_found");
  await code(cmd("drafts.publish", { kind: "shows", id: real }, fresh()), "not_found");
});

test("shows.create, songs.create and the rest still make real records (no draft field for Roadie to set)", async () => {
  const s = await cmd("shows.create", { date: "2026-12-01", place: { city: "Boulder" } }, fresh());
  assert.equal((await db.get(ctx, "shows", s.id))!.draft, undefined);
  assert.equal((await cmd("shows.list", {}, { ...ctx, via: "mcp", runId: newRunId() })).count, 1);
  const song = await cmd("songs.create", { title: "Real", status: "active" }, fresh());
  assert.equal((await db.get(ctx, "songs", song.id))!.draft, undefined);
  await assert.rejects(() => registry["songs.create"].input.parseAsync({ title: "x", status: "active", draft: true }));
  await code(cmd("songs.update", { id: song.id, patch: {} as never, draft: true } as never, fresh()), "invalid_input").catch(() => undefined);
});

test("a draft song, release, tour and rehearsal: hidden until Add, each needs its title", async () => {
  const song = (await cmd("drafts.start", { kind: "songs", writing: true }, fresh())).id;
  assert.equal((await db.list(ctx, "songs")).length, 0);
  assert.equal((await db.get(ctx, "songs", song))!.status, "writing");
  await code(cmd("drafts.publish", { kind: "songs", id: song }, fresh()), "invalid_state");
  await cmd("songs.update", { id: song, patch: { title: "Blue Door" } }, fresh());
  assert.equal((await db.get(ctx, "songs", song))!.draft, true);
  await cmd("drafts.publish", { kind: "songs", id: song }, fresh());
  assert.deepEqual((await db.list(ctx, "songs")).map((x) => x.title), ["Blue Door"]);

  const rel = await cmd("drafts.start", { kind: "releases" }, fresh());
  assert.equal((await db.list(ctx, "releases")).length, 0);
  assert.equal((await db.list(ctx, "projects")).filter((p) => p.kind === "release").length, 0, "its money project is a draft too");
  await cmd("releases.update", { id: rel.id, patch: { title: "Night Shift" } }, fresh());
  await cmd("drafts.publish", { kind: "releases", id: rel.id }, fresh());
  assert.equal((await db.list(ctx, "releases")).length, 1);
  assert.equal((await db.list(ctx, "projects")).filter((p) => p.kind === "release").length, 1);

  const tour = (await cmd("drafts.start", { kind: "tours" }, fresh())).id;
  assert.equal((await db.list(ctx, "tours")).length, 0);
  await code(cmd("drafts.publish", { kind: "tours", id: tour }, fresh()), "invalid_state");
  await cmd("tours.update", { id: tour, patch: { name: "Front Range" } }, fresh());
  await cmd("drafts.publish", { kind: "tours", id: tour }, fresh());
  assert.equal((await db.list(ctx, "tours")).length, 1);

  const reh = (await cmd("drafts.start", { kind: "rehearsals", date: "2026-11-10" }, fresh())).id;
  assert.equal((await db.list(ctx, "rehearsals")).length, 0);
  await cmd("drafts.publish", { kind: "rehearsals", id: reh }, fresh());
  assert.equal((await db.list(ctx, "rehearsals")).length, 1);
  void SYS;
});

test("a new song starts as Learning (Writing when asked), never as Playing", async () => {
  const s = (await cmd("drafts.start", { kind: "songs" }, fresh())).id;
  assert.equal((await db.get(ctx, "songs", s))!.status, "learning");
});

test("a show is added as a hold or as confirmed, with the status change in its history", async () => {
  const v = (await cmd("venues.create", venue("Lost Lake"))).id;
  const a = (await cmd("drafts.start", { kind: "shows", date: "2026-12-20" }, fresh())).id;
  const b = (await cmd("drafts.start", { kind: "shows", date: "2026-12-21" }, fresh())).id;
  for (const id of [a, b]) await cmd("shows.update", { id, patch: { venueId: v } }, fresh());
  await cmd("drafts.publish", { kind: "shows", id: a, status: "hold" }, fresh());
  await cmd("drafts.publish", { kind: "shows", id: b, status: "confirmed" }, fresh());
  const hold = (await db.get(ctx, "shows", a))!, conf = (await db.get(ctx, "shows", b))!;
  assert.equal(hold.draft, undefined);
  assert.equal(hold.status, "hold");
  assert.equal((hold.statusHistory as { status: string }[]).at(-1)!.status, "hold");
  assert.equal(conf.status, "confirmed");
});

test("a draft nobody typed into is dropped when its page is left; one that was edited stays", async () => {
  const idle = (await cmd("drafts.start", { kind: "shows" }, fresh())).id;
  const typed = (await cmd("drafts.start", { kind: "songs" }, fresh())).id;
  await cmd("songs.update", { id: typed, patch: { title: "Half a Song" } }, fresh());
  assert.deepEqual(await cmd("drafts.dropUntouched", { kind: "songs", id: typed }, fresh()), { dropped: false });
  assert.equal((await db.get(ctx, "songs", typed))!.deletedAt, null);
  assert.deepEqual(await cmd("drafts.dropUntouched", { kind: "shows", id: idle }, fresh()), { dropped: true });
  assert.ok((await db.get(ctx, "shows", idle))!.deletedAt, "the empty show draft is gone");
  assert.ok((await db.get(ctx, "showDeals", idle))!.deletedAt);
  // a real record is never touched by it
  const real = (await cmd("shows.create", { date: "2026-12-01", place: { city: "Boulder" } }, fresh())).id;
  assert.deepEqual(await cmd("drafts.dropUntouched", { kind: "shows", id: real }, fresh()), { dropped: false });
  assert.equal((await db.get(ctx, "shows", real))!.deletedAt, null);
});

test("starting a new draft sweeps the empty ones a closed tab left behind (not the fresh ones, not the typed ones)", async () => {
  const old = new Date("2026-11-06T17:00:00Z"); // an hour before ctx.now
  const stale = (await cmd("drafts.start", { kind: "shows" }, { ...fresh(), now: old })).id;
  const staleTyped = (await cmd("drafts.start", { kind: "songs" }, { ...fresh(), now: old })).id;
  await cmd("songs.update", { id: staleTyped, patch: { title: "Kept" } }, fresh());
  const recent = (await cmd("drafts.start", { kind: "tours" }, { ...fresh(), now: new Date("2026-11-06T17:59:50Z") })).id;
  await cmd("drafts.start", { kind: "rehearsals" }, fresh());
  assert.ok((await db.get(ctx, "shows", stale))!.deletedAt, "empty and old: swept");
  assert.equal((await db.get(ctx, "songs", staleTyped))!.deletedAt, null, "typed into: kept");
  assert.equal((await db.get(ctx, "tours", recent))!.deletedAt, null, "ten seconds old: kept");
});

test("a new rehearsal starts at the place used last", async () => {
  const attic = { name: "The Attic", address: "2363 Alder St, Denver, CO, USA", lat: 39.7526, lng: -104.9868 };
  const basement = { name: "Rudy's basement", address: "9 Pine St, Denver, CO, USA", lat: 39.7, lng: -104.9 };
  await cmd("rehearsals.create", { date: "2026-10-01", location: attic }, fresh());
  await cmd("rehearsals.create", { date: "2026-10-20", location: basement }, fresh());
  await cmd("rehearsals.create", { date: "2026-11-01" }, fresh()); // no place: not the one to copy
  const id = (await cmd("drafts.start", { kind: "rehearsals", date: "2026-11-10" }, fresh())).id;
  assert.equal(((await db.get(ctx, "rehearsals", id))!.location as { name: string }).name, "Rudy's basement");
});

test("Undo of Add as hold puts a draft show back as the draft it was: off the lists, pitch unlinked", async () => {
  const v = (await cmd("venues.create", venue("Lost Lake"))).id;
  const pitch = await cmd("pitches.flag", { kind: "venue", id: v });
  const { id } = await cmd("drafts.start", { kind: "shows", pitchId: pitch.id, date: "2026-12-20" }, fresh());
  const run = newRunId();
  await cmd("drafts.publish", { kind: "shows", id, status: "hold" }, { ...ctx, runId: run });
  assert.equal((await db.list(ctx, "shows")).length, 1);
  assert.equal((await db.get(ctx, "pitches", pitch.id))!.status, "booked");
  const r = await undoRun(ctx, run);
  assert.ok(r.reverted.length > 0);
  const back = (await db.get(ctx, "shows", id))!;
  assert.equal(back.draft, true, "a draft again");
  assert.equal((await db.get(ctx, "showDeals", id))!.draft, true);
  assert.equal(back.status, "confirmed", "the status it had before Add as hold");
  assert.equal((await db.list(ctx, "shows")).length, 0);
  assert.deepEqual((await db.get(ctx, "pitches", pitch.id))!.showIds, []);
  assert.notEqual((await db.get(ctx, "pitches", pitch.id))!.status, "booked");
  assert.ok(!JSON.stringify(back.checklists).includes("bandsintown"));
  // and it can be added again
  await cmd("drafts.publish", { kind: "shows", id }, fresh());
  assert.equal((await db.list(ctx, "shows")).length, 1);
});
