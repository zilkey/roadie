/** Booking helpers (templates, search, application dates), with no database. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ruledOutEditions, canBookIt, editionDays, placeLabels, templateLabels, fillTemplate, unfilledFields, buildTemplateContext, buildSearchItems, searchItems, appsOpenThisMonth, upcomingDeadlines } from "@/lib/booking";

test("pure helpers: fill, unfilled, context, search, application dates", () => {
  assert.equal(fillTemplate("Hi {{contact.firstName}} at {{ venue.name }} {{nope}}", { "contact.firstName": "Rosa", "venue.name": "Pine Hollow" }), "Hi Rosa at Pine Hollow {{nope}}");
  assert.deepEqual(unfilledFields("{{a}} {{b.c}} {{a}}"), ["a", "b.c"]);
  const c = buildTemplateContext({ target: { kind: "venue", name: "Pine Hollow" }, contact: { name: "Rosa Jackson" }, user: { name: "Rudy Smith" } });
  assert.equal(c["venue.name"], "Pine Hollow");
  assert.equal(c["contact.firstName"], "Rosa");
  assert.equal(c["user.firstName"], "Rudy");
  const items = buildSearchItems({
    venues: [{ id: "v1", name: "Pine Hollow", address: { city: "Denver" }, contactIds: ["c1"] }, { id: "v2", name: "Fox", address: { city: "Boulder" }, contactIds: [] }],
    promoters: [], festivals: [], contacts: [{ id: "c1", name: "Rosa Jackson", emails: ["h@x.com"] }],
  });
  assert.deepEqual(searchItems(items, "denver").map((i) => i.id), ["v1"]);
  assert.deepEqual(searchItems(items, "rosa").map((i) => i.id).sort(), ["c1", "v1"]);
  assert.equal(searchItems(items, "boulder fox").length, 1);
  const eds = [
    { id: "a", appOpens: { date: "2026-10-30" }, appDeadline: { date: "2027-01-15" } },
    { id: "b", appOpens: { date: "2026-12-01" } }, { id: "c", appOpens: { date: "2026-09-01" }, appDeadline: { date: "2026-10-01" } },
    { id: "d", appOpens: { date: "2026-09-01" }, appDeadline: { date: "2026-11-01" } },
  ];
  assert.deepEqual(appsOpenThisMonth(eds, "2026-10-23").map((e) => e.id), ["a", "d"]);
  assert.deepEqual(upcomingDeadlines(eds, "2026-10-23", 30).map((e) => e.id), ["d"]);
});

test("bookingPlaceOf: a venue pitch books the venue, a festival-year pitch the edition, a promoter pitch neither", async () => {
  const { bookingPlaceOf } = await import("@/lib/booking");
  assert.deepEqual(bookingPlaceOf({ kind: "venue", id: "v1" }), { venueId: "v1" });
  assert.deepEqual(bookingPlaceOf({ kind: "edition", id: "e1" }), { editionId: "e1" });
  assert.deepEqual(bookingPlaceOf({ kind: "promoter", id: "p1" }), {});
});

test("canBookIt: open pitches and booked ones with no show; a booked pitch with a show books another date from the menu", () => {
  for (const status of ["idea", "toPitch", "pitched", "talking"]) assert.equal(canBookIt({ status }), true, status);
  assert.equal(canBookIt({ status: "booked" }), true);
  assert.equal(canBookIt({ status: "booked", showIds: [] }), true);
  assert.equal(canBookIt({ status: "booked", showIds: ["s1"] }), false);
  assert.equal(canBookIt({ status: "declined" }), false);
  assert.equal(canBookIt({ status: "dropped" }), false);
});

test("editionDays: each day a festival year runs, capped at two weeks", () => {
  assert.deepEqual(editionDays(), []);
  assert.deepEqual(editionDays("2031-08-14"), ["2031-08-14"]);
  assert.deepEqual(editionDays("2031-08-14", "2031-08-14"), ["2031-08-14"]);
  assert.deepEqual(editionDays("2031-08-30", "2031-09-02"), ["2031-08-30", "2031-08-31", "2031-09-01", "2031-09-02"]);
  assert.equal(editionDays("2031-08-01", "2031-12-31").length, 14);
});

test("placeLabels and templateLabels tell same-named things apart and leave the rest alone", () => {
  assert.deepEqual(placeLabels([{ kind: "venue", name: "Deep End" }, { kind: "promoter", name: "Deep End" }, { kind: "venue", name: "Fox" }]), ["Deep End (venue)", "Deep End (promoter)", "Fox"]);
  const m = templateLabels([{ id: "a", name: "Follow up", targetKinds: ["venue"] }, { id: "b", name: "Follow up", targetKinds: [] }, { id: "c", name: "Intro", targetKinds: ["venue"] }]);
  assert.equal(m.get("a"), "Follow up · venues");
  assert.equal(m.get("b"), "Follow up · any place");
  assert.equal(m.get("c"), "Intro");
});

test("ruledOutEditions: a declined festival year, unless another pitch there is open or booked", () => {
  const p = (status: string, id = "e1", kind = "edition") => ({ status, target: { kind, id } });
  const out = (...ps: ReturnType<typeof p>[]) => [...ruledOutEditions(ps)];
  assert.deepEqual(out(), []);
  assert.deepEqual(out(p("dropped")), ["e1"]);
  assert.deepEqual(out(p("declined")), ["e1"]);
  for (const s of ["idea", "toPitch", "pitched", "talking", "booked"]) {
    assert.deepEqual(out(p(s)), [], s);
    assert.deepEqual(out(p("declined"), p(s)), [], `declined, then ${s}`);
    assert.deepEqual(out(p(s), p("dropped")), [], `${s}, then dropped`);
  }
  assert.deepEqual(out(p("dropped", "v1", "venue"), p("declined", "p1", "promoter")), []);
  assert.deepEqual(out(p("dropped", "e1"), p("pitched", "e2")), ["e1"], "only that year");
});
