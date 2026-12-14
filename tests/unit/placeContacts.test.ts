import { test } from "node:test";
import assert from "node:assert/strict";
import { contactPlaceOf } from "../../src/lib/placeContacts";

const lists = {
  venues: [{ id: "v1", name: "Fox", contactIds: ["a", "b"], bookingContactIds: ["b"], dayOfContactIds: [] }],
  promoters: [{ id: "p1", name: "Presents", contactIds: ["c"] }],
  festivals: [{ id: "f1", name: "Fest", contactIds: ["d"] }, { id: "f2", name: "Empty Fest" }],
  editions: [{ id: "e1", festivalId: "f1" }, { id: "e2", festivalId: "f2" }],
};

test("a venue pitch shows the venue's contacts, with their roles there", () => {
  const p = contactPlaceOf(lists, { kind: "venue", id: "v1" })!;
  assert.deepEqual([p.kind, p.id, p.name, p.contactIds, p.roles?.bookingContactIds], ["venues", "v1", "Fox", ["a", "b"], ["b"]]);
});

test("a promoter pitch shows the promoter's contacts, no roles", () => {
  assert.deepEqual(contactPlaceOf(lists, { kind: "promoter", id: "p1" }), { kind: "promoters", id: "p1", name: "Presents", contactIds: ["c"] });
});

test("a festival-year pitch shows its festival's contacts, none when the festival has none", () => {
  assert.deepEqual(contactPlaceOf(lists, { kind: "edition", id: "e1" }), { kind: "festivals", id: "f1", name: "Fest", contactIds: ["d"] });
  assert.deepEqual(contactPlaceOf(lists, { kind: "edition", id: "e2" })?.contactIds, []);
});

test("a place that isn't in the lists has no card", () => {
  for (const kind of ["venue", "promoter", "edition"] as const) assert.equal(contactPlaceOf(lists, { kind, id: "gone" }), undefined);
});
