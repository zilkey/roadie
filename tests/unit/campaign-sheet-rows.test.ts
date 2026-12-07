/** The campaign sheet's rows: one per pitch, joined to its place (src/lib/campaignSheet/rows.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { sheetRows, type RowCache, type SheetBooking, type SheetPitch } from "@/lib/campaignSheet/rows";
import { inCampaign, liveCampaigns, ONGOING } from "@/lib/campaigns";
import type { ThreadLike } from "@/lib/emailCells";

const zone = "America/Denver", today = "2026-12-01";
const at = (iso: string) => ({ toMillis: () => Date.parse(iso) });
const pitch = (id: string, kind: string, target: string, status: string, campaignId?: string, extra: Partial<SheetPitch> = {}): SheetPitch & { status: string } =>
  ({ id, target: { kind, id: target, name: target }, status, campaignId, createdAt: at("2026-11-01T12:00:00Z"), rev: 1, ...extra });

const b: SheetBooking = {
  venues: [
    { id: "wibby", name: "Wibby Brewing", address: { city: "Longmont", state: "CO" }, type: "brewery", promoterIds: ["nobo"], contactIds: ["c1"], website: " wibby.com " },
    { id: "fox", name: "Fox Theatre", address: { city: "Boulder", state: "CO" }, promoterIds: [], contactIds: [] },
  ],
  promoters: [{ id: "nobo", name: "NoBo Presents", venueIds: ["wibby", "fox"], contactIds: ["c2"] }],
  festivals: [{ id: "rmf", name: "Rocky Mtn Fest", address: { city: "Lyons", state: "CO" }, contactIds: [], website: "rmf.org" }],
  editions: [{ id: "rmf27", festivalId: "rmf", label: "2027", appDeadline: { date: "2027-02-01", sure: "confirmed" }, startDate: "2027-07-10", endDate: "2027-07-12" }],
  contacts: [{ id: "c1", emails: ["book@wibby.com"], phones: ["3035550100"] }, { id: "c2", emails: [], phones: [] }],
  pitches: [
    pitch("p1", "venue", "wibby", "pitched", "spring", { nextStep: { text: "Call", due: "2026-12-05" } }),
    pitch("p2", "venue", "wibby", "declined", "spring"), // an old pitch on the same place in the same campaign
    pitch("p3", "promoter", "nobo", "toPitch", "spring"),
    pitch("p4", "edition", "rmf27", "idea", "spring"),
    pitch("p5", "venue", "fox", "talking"), // Ongoing
    pitch("p6", "venue", "fox", "booked", "fall"),
  ],
};
const live = liveCampaigns([{ id: "spring", name: "Spring", status: "active" as const }, { id: "fall", name: "Fall", status: "closed" as const }]);
const scope = (key: string) => (p: SheetPitch) => inCampaign(p as SheetPitch & { status: string }, key, live);
const threads: ThreadLike[] = [{ id: "t1", subject: "Booking at RMF", firstDate: "2026-11-10T16:00:00Z", lastDate: "2026-11-10T16:00:00Z", lastDirection: "sent", messageCount: 1, target: { kind: "festival", id: "rmf" } }];

test("one row per pitch in scope, a place twice when it has two pitches", () => {
  const rows = sheetRows(b, scope("spring"), threads, today, zone);
  assert.deepEqual(rows.map((r) => r.id), ["p1", "p2", "p3", "p4"]);
  assert.equal(rows.filter((r) => r.placeId === "wibby").length, 2);
});

test("venue rows: place facts, first promoter, first contact, the site trimmed", () => {
  const [r] = sheetRows(b, scope("spring"), [], today, zone, { weKnow: new Set(["wibby"]) });
  assert.equal(r.name, "Wibby Brewing");
  assert.equal(r.type, "Venue");
  assert.deepEqual([r.cities, r.states, r.venueType], [["Longmont"], ["CO"], "brewery"]);
  assert.deepEqual(r.promoter, { id: "nobo", name: "NoBo Presents" });
  assert.deepEqual([r.email, r.phone, r.hasContact, r.website, r.weKnow], ["book@wibby.com", "3035550100", true, "wibby.com", true]);
});

test("a promoter's own row: itself as promoter, every town of its venues", () => {
  const r = sheetRows(b, scope("spring"), [], today, zone).find((x) => x.id === "p3")!;
  assert.deepEqual([r.type, r.promoter?.id, r.cities, r.hasContact], ["Promoter", "nobo", ["Longmont", "Boulder"], false]);
});

test("edition rows: the festival's name and town, the edition's dates, threads on the festival", () => {
  const r = sheetRows(b, scope("spring"), threads, today, zone).find((x) => x.id === "p4")!;
  assert.equal(r.name, "Rocky Mtn Fest 2027");
  assert.deepEqual([r.type, r.cities, r.festival?.id, r.deadline?.date, r.startDate, r.endDate], ["Festival", ["Lyons"], "rmf", "2027-02-01", "2027-07-10", "2027-07-12"]);
  assert.equal(r.cells.initial?.threadId, "t1");
});

test("Ongoing: no campaign, and the active pitches of a closed one", () => {
  assert.deepEqual(sheetRows(b, scope(ONGOING), [], today, zone).map((r) => r.id), ["p5"]);
  assert.deepEqual(sheetRows(b, scope("fall"), [], today, zone).map((r) => r.id), ["p6"]);
});

test("a row object is reused while its pitch, place and threads are unchanged", () => {
  const cache: RowCache = new Map();
  const one = sheetRows(b, scope("spring"), threads, today, zone, { cache });
  const two = sheetRows(b, scope("spring"), threads, today, zone, { cache });
  two.forEach((r, i) => assert.equal(r, one[i]));
  // p1's pitch changes; the edition's thread gets a reply; Wibby's contact gets a new phone (p2 shares the place).
  const b2: SheetBooking = { ...b, pitches: b.pitches.map((p) => (p.id === "p1" ? { ...p, rev: 2, status: "talking" } : p)), contacts: [{ id: "c1", emails: ["book@wibby.com"], phones: ["1"] }, b.contacts[1]] };
  const replied = [{ ...threads[0], lastDirection: "received", lastDate: "2026-11-20T16:00:00Z", messageCount: 2 }];
  const three = sheetRows(b2, scope("spring"), replied, today, zone, { cache });
  assert.notEqual(three[0], one[0]);
  assert.notEqual(three[1], one[1]);
  assert.equal(three[2], one[2]);
  assert.notEqual(three[3], one[3]);
  assert.equal(three[3].cells.followUp?.kind, "replied");
  // Rows that leave the scope leave the cache.
  sheetRows(b, scope(ONGOING), [], today, zone, { cache });
  assert.deepEqual([...cache.keys()], ["p5"]);
});

test("Phone: a venue's booking contact's, else the room's own line, else any contact's; Submission form: the venue's, a festival year's application link", () => {
  const rowOf = (venue: Partial<SheetBooking["venues"][number]>, contacts: SheetBooking["contacts"], extra: Partial<SheetBooking> = {}) =>
    sheetRows({ ...b, venues: [{ ...b.venues[0], ...venue }], contacts, ...extra }, scope("spring"), [], today, zone)[0];
  const people = [{ id: "c1", emails: ["info@wibby.com"], phones: [] }, { id: "c2", emails: [], phones: ["+13035550102"] }, { id: "c3", emails: [], phones: ["+13035550103"] }];
  const all = { contactIds: ["c1", "c2", "c3"], phone: "+13035550199", submissionForm: " https://wibby.com/play " };
  assert.deepEqual([rowOf({ ...all, bookingContactIds: ["c1", "c3"] }, people).phone, rowOf(all, people).phone], ["+13035550103", "+13035550199"], "booking contact first, then the room's line");
  assert.equal(rowOf({ contactIds: ["c1", "c2", "c3"] }, people).phone, "+13035550102", "no booking phone, no line: the first contact that has one");
  assert.equal(rowOf({ contactIds: ["c1"], bookingContactIds: ["c2"] }, people).phone, undefined, "a booking role only counts while the person is linked");
  assert.deepEqual([rowOf(all, people).form, rowOf({}, people).form, rowOf(all, people).email], ["https://wibby.com/play", undefined, "info@wibby.com"]);
  const fest = sheetRows({ ...b, editions: [{ ...b.editions[0], applyUrl: "rmf.org/apply" }] }, scope("spring"), [], today, zone).find((r) => r.id === "p4")!;
  assert.deepEqual([fest.form, sheetRows(b, scope("spring"), [], today, zone).find((r) => r.id === "p3")!.form], ["rmf.org/apply", undefined]);
});

test("Responses: each pitched show and its answer, best answer first in the sort, filter by answer", async () => {
  const { columnDefs, responsesText } = await import("@/lib/campaignSheet/columns");
  const shows = new Map([
    ["p1", [{ eventId: "e1", name: "Anna Shoemaker", date: "2027-03-02", response: "onList" }, { eventId: "e2", name: "Rio Romeo", date: "2027-03-19" }]],
    ["p5", [{ eventId: "e3", name: "Jack & Jack", date: "2027-04-06", response: "noLocals" }]],
  ]);
  const rows = sheetRows(b, () => true, threads, today, zone, { shows });
  const r1 = rows.find((r) => r.id === "p1")!, r5 = rows.find((r) => r.id === "p5")!, r3 = rows.find((r) => r.id === "p3")!;
  assert.equal(responsesText(r1), "Anna Shoemaker: On the list; Rio Romeo: No response");
  assert.equal(responsesText(r5), "Jack & Jack: No locals");
  assert.equal(responsesText(r3), "", "a pitch with no shows is blank");
  const col = columnDefs({ configs: [], venueTypes: [], zone }).responses;
  assert.equal(col.label, "Responses");
  assert.ok((col.value(r1) as number) < (col.value(r5) as number), "On the list sorts before No locals");
  assert.equal(col.value(r3), null);
  assert.deepEqual(col.filter!.values(r1).sort(), ["none", "onList"]);
  assert.equal(col.filter!.label("none"), "No response");
  assert.deepEqual(col.link!(r1), { href: "/booking/venues/wibby?tab=events" });
  const cache: RowCache = new Map();
  const a = sheetRows(b, () => true, threads, today, zone, { shows, cache }).find((r) => r.id === "p1");
  const shows2 = new Map(shows); shows2.set("p1", [{ eventId: "e1", name: "Anna Shoemaker", date: "2027-03-02", response: "considering" }]);
  const c = sheetRows(b, () => true, threads, today, zone, { shows: shows2, cache }).find((r) => r.id === "p1");
  assert.notEqual(a, c, "a changed answer makes a new row");
  assert.equal(responsesText(c!), "Anna Shoemaker: Considering");
});
