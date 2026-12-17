import { test } from "node:test";
import assert from "node:assert/strict";
import { addressKey, pickerPlaces } from "@/lib/places";

const attic = { name: "The Attic", address: "2363 Alder St, Denver, CO, USA" };
const bare = { address: "2363 Alder St, Denver, CO, USA" };
const home = { address: "742 Evergreen Terrace, Denver, CO, USA" };

test("addressKey ignores case, punctuation and the country", () => {
  assert.equal(addressKey("742 Evergreen Terrace, Denver, CO, USA"), addressKey("742 EVERGREEN TERRACE Denver CO"));
});

test("a bare address is dropped when a named place has it, and repeats collapse", () => {
  assert.deepEqual(pickerPlaces([bare, attic, attic], new Set()), [attic]);
  assert.deepEqual(pickerPlaces([bare], new Set()), [bare], "alone, a bare address stays");
});

test("a bandmate's home address never appears, unless the home field asks", () => {
  const homes = new Set([addressKey(home.address)]);
  assert.deepEqual(pickerPlaces([attic, home], homes), [attic]);
  assert.deepEqual(pickerPlaces([attic, home], homes, true), [attic, home]);
});
