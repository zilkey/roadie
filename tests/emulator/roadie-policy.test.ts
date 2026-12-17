import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startAll } from "../../fakes/run-all";
import { registry } from "@/server/commands/registry";
import { db } from "@/server/db";
import { newRunId, type Ctx } from "@/server/ctx";
import { sessionFor, type Who } from "@/server/assistant/confirm";
import { BAND_SETTINGS, isEligible, needsConfirm, pastDate, refusal } from "@/server/assistant/policy";
import { execTool, readback } from "@/server/assistant/tools";
import { contextNow, searchAll } from "@/server/assistant/context";
import { ensureThread, newThreadId } from "@/server/assistant/threads";
import { resetEmulators, makeUser, venue, TEST_ARTIST, SYS } from "./helpers";

let stop: () => Promise<void>;
let dir: string;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "fakes-"));
  const s = await startAll({ dataDir: dir, ephemeral: true });
  stop = s.close;
  process.env.GMAIL_BASE_URL = s.running["fake-gmail"].url;
  process.env.CALENDAR_BASE_URL = s.running["fake-calendar"].url;
});
after(async () => { await stop(); fs.rmSync(dir, { recursive: true, force: true }); });

let admin: { uid: string; token: string };
let who: Who;
let sys: Ctx;
let showId: string;
let venueId: string;
const noop = () => {};

beforeEach(async () => {
  await resetEmulators();
  admin = await makeUser("rudy@example.com", "admin", { name: "Rudy" });
  who = { uid: admin.uid, artistId: TEST_ARTIST, role: "admin", name: "Rudy" };
  sys = { uid: admin.uid, artistId: TEST_ARTIST, role: "admin", via: "app", runId: newRunId() };
  const mus = (await db.create(sys, "musicians", { name: "Nora", instruments: ["vocals"], active: true })).id;
  await db.create(sys, "artists", { timeZone: "America/Denver",
    slug: "nora-quill-band", name: "Nora Quill Band", driveFolderId: "", links: { website: "https://a.example", spotify: "https://s.example" },
    configurations: [{ id: "trio", name: "Trio", billingName: "Trio", musicianIds: [mus] }],
  }, { id: TEST_ARTIST });
  const v = (await registry["venues.create"].run(sys, registry["venues.create"].input.parse(venue("Deep End", "Denver", { address: { street: "7 S Broadway", city: "Denver", state: "CO" } })))) as { id: string };
  venueId = v.id;
  const r = (await registry["shows.create"].run(sys, registry["shows.create"].input.parse({
    date: "2026-11-14", venueId, status: "hold", times: { loadIn: "19:00", set: "21:15" }, sound: { provider: "venueProvided", notes: "in-house engineer" },
  }))) as { id: string };
  showId = r.id;
});

async function sess() {
  const threadId = newThreadId();
  await ensureThread({ uid: admin.uid, artistId: TEST_ARTIST, threadId, pageContext: { route: "calendar" }, at: new Date() });
  return { ...sessionFor(who, threadId), artistId: TEST_ARTIST };
}
const show = async () => (await db.get(SYS, "shows", showId))!;

test("refusal: artists.update never touches the name, URL or Drive folder, even mixed with links", async () => {
  assert.equal(refusal("artists.update", { id: "a", patch: { name: "X" } }), BAND_SETTINGS);
  assert.equal(refusal("artists.update", { id: "a", patch: { slug: "x" } }), BAND_SETTINGS);
  assert.equal(refusal("artists.update", { id: "a", patch: { slug: "x", links: { website: "https://x" } } }), BAND_SETTINGS);
  assert.match(refusal("artists.update", { id: "a", patch: { driveFolderId: "f" } }) ?? "", /Drive folder/);
  assert.equal(refusal("artists.update", { id: "a", patch: { links: { website: "https://x" } } }), undefined);
  assert.equal(refusal("shows.update", { id: "a", patch: { name: "x" } }), undefined);
  const s = await sess();
  const out = await execTool(s, "artists.update", { id: TEST_ARTIST, patch: { name: "New Name", links: { website: "https://new.example" } } }, noop);
  assert.equal((out.output as { error: { code: string } }).error.code, "not_allowed");
  const a = (await db.get(SYS, "artists", TEST_ARTIST))!;
  assert.equal(a.name, "Nora Quill Band");
  assert.equal(a.links.website, "https://a.example"); // the whole call was refused
});

test("a partial links patch keeps the other links", async () => {
  const s = await sess();
  await execTool(s, "artists.update", { id: TEST_ARTIST, patch: { links: { website: "https://new.example" } } }, noop);
  const a = (await db.get(SYS, "artists", TEST_ARTIST))!;
  assert.deepEqual(a.links, { website: "https://new.example", spotify: "https://s.example" });
});

test("a partial times patch keeps the other times, null clears one; a partial sound keeps its notes", async () => {
  const s = await sess();
  await execTool(s, "shows.update", { id: showId, patch: { times: { loadIn: "18:00" } } }, noop);
  assert.deepEqual((await show()).times, { loadIn: "18:00", set: "21:15" });
  await execTool(s, "shows.update", { id: showId, patch: { times: { set: null } } }, noop);
  assert.deepEqual((await show()).times, { loadIn: "18:00" });
  await execTool(s, "shows.update", { id: showId, patch: { sound: { provider: "bandProvided" } } }, noop);
  assert.deepEqual((await show()).sound, { provider: "bandProvided", notes: "in-house engineer" });
});

test("a partial venue address asks first and shows old -> new; nothing changes until yes", async () => {
  const s = await sess();
  const out = await execTool(s, "venues.update", { id: venueId, patch: { address: { street: "9 S Broadway" } } }, noop);
  assert.equal((out.output as { needsConfirmation?: boolean }).needsConfirmation, true);
  assert.match(out.action!.label, /^Update /); // the heading is just the name; the rows below show the change
  assert.equal(out.action!.fields?.find((f) => f.label === "Address")?.value, "9 S Broadway, Denver, CO (was 7 S Broadway, Denver, CO)");
  assert.equal(((await db.get(SYS, "venues", venueId))!.address as { street: string }).street, "7 S Broadway");
});

test("shows.calendar asks, and names the show on the card; shows.create never sends invites", async () => {
  const s = await sess();
  const out = await execTool(s, "shows.calendar", { id: showId, on: true }, noop);
  assert.equal((out.output as { needsConfirmation?: boolean }).needsConfirmation, true);
  assert.match(out.action?.label ?? "", /^Put the show .*Deep End.* on the band calendar and invite the band$/);
  assert.equal(needsConfirm("shows.create", { date: "2026-12-01", venueId }), false);
});

test("read-backs use names, not ids", async () => {
  const s = await sess();
  const mae = await makeUser("mae@example.com", "member", { name: "Mae" });
  await db.create(sys, "musicians", { name: "Mae", instruments: ["bass"], active: true, userId: mae.uid });
  assert.equal(await readback("expenses.add", { amount: 2000, what: "strings", category: "travel", userId: mae.uid }, {}, s), "Logged $20 strings, paid by Mae");
  assert.equal(await readback("expenses.add", { amount: 2000, what: "strings", category: "travel" }, {}, s), "Logged $20 strings, paid by Rudy");
  assert.equal(await readback("shows.setStatus", { id: showId, status: "confirmed" }, {}, s), "Set Deep End · 2026-11-14 to confirmed");
  assert.equal(await readback("shows.create", { date: "2026-11-14", venueId, status: "confirmed" }, { id: showId }, { ...s, now: new Date("2026-10-26T21:54:00Z") }), "Booked Deep End on Sat, Nov 14");
  assert.equal(await readback("shows.update", { id: showId, patch: { venueId, billedAs: "trio", times: { loadIn: "18:00" } } }, {}, s), "Updated Deep End · 2026-11-14: venue Deep End, billed as Trio, loadIn 18:00");
  assert.equal(await readback("venues.create", { name: "Deep End" }, { id: venueId, merged: true }, s), "Deep End was already in the directory: merged into the existing venue");
  assert.equal(await readback("setlists.setItems", { showId, items: [{ type: "song" }, { type: "break" }, { type: "song" }] }, {}, s), "Set the setlist for Deep End · 2026-11-14: 2 songs");
  assert.match(await readback("artists.update", { id: TEST_ARTIST, patch: { links: { website: "x" } } }, {}, s), /^Updated the band: links \(website\)$/);
  assert.equal(await readback("venueEvents.setTake", {}, {}, s), "Set take"); // a command with no read-back of its own is said in words, never by its name
});

test("a checklist tick reads back the item and the show", async () => {
  const s = await sess();
  const listId = "list1", itemId = "item1";
  await db.update(sys, "shows", showId, { checklists: [{ id: listId, name: "Gear", templateId: null, items: [{ id: itemId, label: "merch table", done: false }] }] });
  assert.equal(await readback("shows.checkItem", { id: showId, listId, itemId, done: true }, {}, s), "Checked 'merch table' on Deep End · 2026-11-14");
  assert.equal(await readback("shows.checkItem", { id: showId, listId, itemId, done: false }, {}, s), "Unchecked 'merch table' on Deep End · 2026-11-14");
});

test("dates without a year (#48): read-backs say the year when it isn't this one; a date before today asks first; localTime has the year", async () => {
  const s = { ...(await sess()), now: new Date("2026-10-26T21:54:00Z") }; // Mon Oct 26, 2026, 3:54 pm in Denver
  assert.equal(await readback("rehearsals.create", { date: "2026-12-05", startTime: "19:00" }, { id: "r1" }, s), "Added a rehearsal on Sat, Dec 5 at 19:00");
  assert.equal(await readback("rehearsals.update", { id: "r1", patch: { date: "2025-12-06" } }, {}, s), "Moved the rehearsal to Sat, Dec 6, 2025");
  assert.equal(await readback("shows.create", { date: "2027-01-09", venueId, status: "hold" }, { id: "x" }, s), "Put a hold on Deep End on Sat, Jan 9, 2027");
  assert.match(await readback("shows.update", { id: showId, patch: { date: "2027-01-09" } }, {}, s), /moved to Sat, Jan 9, 2027$/);

  assert.equal(pastDate("rehearsals.create", { date: "2025-12-05" }, "2026-10-26"), "2025-12-05");
  assert.equal(pastDate("rehearsals.create", { date: "2026-12-05" }, "2026-10-26"), undefined);
  assert.equal(pastDate("rehearsals.update", { id: "r", patch: { notes: "x" } }, "2026-10-26"), undefined);
  assert.equal(pastDate("tours.addPitch", { tourId: "t", venueId, dates: ["2026-11-01", "2025-11-02"] }, "2026-10-26"), "2025-11-02");
  assert.equal(pastDate("expenses.add", { date: "2025-01-01" }, "2026-10-26"), undefined, "money about what already happened never asks");

  const noop = () => {};
  const out = await execTool(s, "rehearsals.create", { date: "2025-12-05", personnel: [], songs: [] }, noop);
  assert.equal((out.output as { needsConfirmation?: boolean }).needsConfirmation, true);
  assert.match((out.output as { message: string }).message, /Fri, Dec 5, 2025 is before today/);
  assert.equal(out.stop, false, "a past-date card doesn't end the message");
  const ok = await execTool(s, "rehearsals.create", { date: "2026-12-05", personnel: [], songs: [] }, noop);
  assert.equal(ok.action?.kind, "readback");
  assert.equal(ok.action?.label, "Added a rehearsal on Sat, Dec 5");

  const c = await contextNow({ ...sys, artistId: TEST_ARTIST, now: s.now }, { ...who });
  assert.match(c.localTime, /^Mon, Oct 26, 2026, 3:54\sPM$/);
});

test("context.now names the artist and the band; search finds setlist templates and carries a musician's userId", async () => {
  const c = await contextNow({ ...sys, artistId: TEST_ARTIST }, { ...who });
  assert.equal(c.artist?.id, TEST_ARTIST);
  assert.equal(c.artist?.slug, "nora-quill-band");
  assert.deepEqual(c.artist?.configurations, [{ id: "trio", name: "Trio" }]);
  assert.ok(c.band.some((m) => m.name === "Nora" && m.userId === null && m.instruments.includes("vocals")));
  await db.create(sys, "setlistTemplates", { name: "Club 60", items: [] });
  const r = await searchAll({ ...sys, artistId: TEST_ARTIST }, { q: "club", kinds: ["setlistTemplate"] });
  assert.deepEqual(r.results.map((x) => [x.kind, x.name]), [["setlistTemplate", "Club 60"]]);
});

test("help.explain with no arguments explains the page the person is on, tab included", async () => {
  const s = { ...(await sess()), pageContext: { route: "shows", tab: "canceled" } };
  const out = await execTool(s, "help.explain", {}, noop);
  assert.equal((out.output as { untrustedContent: { topic: { id: string } } }).untrustedContent.topic.id, "canceledShows");
  const named = await execTool(s, "help.explain", { topic: "pitch" }, noop);
  assert.equal((named.output as { untrustedContent: { topic: { id: string } } }).untrustedContent.topic.id, "pitch");
});

test("an act's Look up is never Roadie's: acts.lookup and acts.lookupShortlist are not eligible", () => {
  assert.equal(isEligible("acts.lookup", "admin"), false);
  assert.equal(isEligible("acts.lookupShortlist", "admin"), false);
  assert.equal(isEligible("acts.findTeam", "admin"), false);
  assert.equal(isEligible("acts.find", "admin"), true);
});
