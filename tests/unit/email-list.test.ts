import { test } from "node:test";
import assert from "node:assert/strict";
import { choicesOf, matchesSearch, widthFor, type Person } from "@/lib/emailList";

const p: Person = { id: 1, email: "zoe@example.com", firstName: "Zoë", state: "cancelled", addedAt: null, fields: { zip: "80302", notes: "Met at the Creamery" } };

test("search looks in every column, any case, accents or not, and needs every word", () => {
  for (const q of ["", "  ", "zoe", "ZOË", "80302", "creamery", "zoe creamery", "unsubscribed"]) assert.ok(matchesSearch(p, q), q);
  for (const q of ["zoe denver", "81000"]) assert.ok(!matchesSearch(p, q), q);
});

test("a column that repeats a few values offers them, most used first; notes, zips and empty columns don't", () => {
  assert.deepEqual(choicesOf(["Yes", "", "No", "Yes", "Yes", "Yes", "Maybe", "No", "Maybe", "Yes"]), ["Yes", "Maybe", "No"]);
  assert.deepEqual(choicesOf(["80302", "80301", "80302", "80026"]), []);
  assert.deepEqual(choicesOf(["", ""]), []);
});

test("a column is wide enough for its name and nearly all its values, within limits", () => {
  assert.equal(widthFor("Zip", []), 90);
  assert.ok(widthFor("House concert", []) > 120);
  assert.equal(widthFor("Notes", ["x".repeat(500)]), 240);
});
