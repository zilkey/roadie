// Covers the pure festivalRows list builder.

import { test } from "node:test";
import assert from "node:assert/strict";
import { festivalRows } from "@/lib/festivalPage";

test("festivalRows: by name keeps each festival's newest year first", () => {
  const rows = festivalRows({
    festivals: [{ id: "b", name: "Beta" }, { id: "a", name: "Alpha" }],
    editions: [{ id: "a1", festivalId: "a", year: 2026 }, { id: "a2", festivalId: "a", year: 2027 }],
    contacts: [],
  }, "", "name");
  assert.deepEqual(rows, [{ kind: "edition", id: "a2" }, { kind: "edition", id: "a1" }, { kind: "festival", id: "b" }]);
});

test("festivalRows: a year keeps that year's editions and festivals with no edition; editionYears lists newest first", async () => {
  const { editionYears } = await import("@/lib/festivalPage");
  const d = {
    festivals: [{ id: "a", name: "Alpha" }, { id: "b", name: "Beta" }, { id: "c", name: "Gamma" }],
    editions: [{ id: "a1", festivalId: "a", year: 2026 }, { id: "a2", festivalId: "a", year: 2027 }, { id: "c1", festivalId: "c", year: 2026 }],
    contacts: [],
  };
  assert.deepEqual(festivalRows(d, "", "name", 2027), [{ kind: "edition", id: "a2" }, { kind: "festival", id: "b" }]); // Gamma has only 2026
  assert.deepEqual(festivalRows(d, "", "name", null).length, 4);
  assert.deepEqual(editionYears(d.editions), [2027, 2026]);
  assert.deepEqual(editionYears(d.editions, 2024), [2027, 2026, 2024]);
});
