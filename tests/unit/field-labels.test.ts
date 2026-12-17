import { test } from "node:test";
import assert from "node:assert/strict";
import { fieldLabel, fieldLabels } from "../../src/lib/fieldLabels";

test("a toast names fields in words, never by their stored key", () => {
  assert.equal(fieldLabel("nextStep"), "next step");
  assert.equal(fieldLabel("pitchedAs"), "lineup");
  assert.equal(fieldLabel("name"), "name");
  assert.equal(fieldLabel("someNewThing"), "some new thing");
  assert.equal(fieldLabel("managerIds"), "manager");
  assert.equal(fieldLabels(["nextStep", "billedAs", "pitchedAs"]), "next step, lineup");
});
