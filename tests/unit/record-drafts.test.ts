import { test } from "node:test";
import assert from "node:assert/strict";
import { DRAFT_TITLE, FINISH, missingFor } from "@/lib/recordDrafts";

test("a draft show needs a date and a place; its finish button keeps the old create button's test id", () => {
  assert.equal(missingFor("shows", { date: "2026-12-20" }), "Choose a venue (or a festival, or the city for a house concert)");
  assert.equal(missingFor("shows", { date: "" , venue: { id: "v" } }), "Pick a date");
  assert.equal(missingFor("shows", { date: "2026-12-20", venue: { id: "v" } }), null);
  assert.equal(missingFor("shows", { date: "2026-12-20", place: { city: "Boulder" } }), null);
  assert.equal(missingFor("shows", { date: "2026-12-20", editionId: "e" }), null);
  assert.equal(FINISH.shows.testid, "show-save");
  assert.equal(FINISH.shows.label, "Add show");
});

test("a draft song, release or tour needs a real title; a rehearsal only a date", () => {
  assert.ok(missingFor("songs", { title: DRAFT_TITLE.songs }));
  assert.ok(missingFor("songs", { title: "  " }));
  assert.equal(missingFor("songs", { title: "Blue Door" }), null);
  assert.ok(missingFor("releases", { title: DRAFT_TITLE.releases }));
  assert.equal(missingFor("releases", { title: "Night Shift" }), null);
  assert.ok(missingFor("tours", { name: DRAFT_TITLE.tours }));
  assert.equal(missingFor("tours", { name: "Front Range" }), null);
  assert.equal(missingFor("rehearsals", { date: "2026-11-10" }), null);
  assert.ok(missingFor("rehearsals", {}));
});
