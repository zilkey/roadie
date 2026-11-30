/** The campaign sheet's sorting and filters (src/lib/sheet/sort.ts, filter.ts) and copy text (tsv.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareValues, nextSort, readSort, sortRows, writeSort, type SortValue } from "@/lib/sheet/sort";
import { BLANK, applyFilters, clearFilter, readFilters, toggleValue, valueCounts, writeFilters } from "@/lib/sheet/filter";
import { toTsv } from "@/lib/sheet/tsv";

type R = { name: string; due?: string; status?: number; city: string[]; fu?: [number, string?] };
const rows: R[] = [
  { name: "cedar", due: "2026-12-10", status: 2, city: ["Boulder"], fu: [1, "2026-11-01"] },
  { name: "Aspen", city: [], status: 0, fu: [1, "2026-10-01"] },
  { name: "Birch", due: "2026-12-02", status: 2, city: ["Denver", "Boulder"] },
  { name: "Élan", due: "2026-12-02", city: ["Lyons"], fu: [0] },
];
const value = (r: R, k: string): SortValue => (k === "due" ? r.due : k === "status" ? r.status : k === "fu" ? r.fu : k === "city" ? r.city[0] : r.name);
const kind = (k: string) => (k === "name" || k === "city" ? "text" as const : "value" as const);
const names = (xs: R[]) => xs.map((r) => r.name);

test("no sort is Name, ignoring case and accents", () => {
  assert.deepEqual(names(sortRows(rows, null, value, kind, (r) => r.name)), ["Aspen", "Birch", "cedar", "Élan"]);
});

test("blanks sort last both ways, ties fall back to Name", () => {
  assert.deepEqual(names(sortRows(rows, { key: "due", dir: "asc" }, value, kind, (r) => r.name)), ["Birch", "Élan", "cedar", "Aspen"]);
  assert.deepEqual(names(sortRows(rows, { key: "due", dir: "desc" }, value, kind, (r) => r.name)), ["cedar", "Birch", "Élan", "Aspen"]);
  assert.deepEqual(names(sortRows(rows, { key: "status", dir: "asc" }, value, kind, (r) => r.name)), ["Aspen", "Birch", "cedar", "Élan"]);
  assert.deepEqual(names(sortRows(rows, { key: "city", dir: "desc" }, value, kind, (r) => r.name)), ["Élan", "Birch", "cedar", "Aspen"]);
});

test("an array value sorts by state, then date (Follow-up)", () => {
  assert.deepEqual(names(sortRows(rows, { key: "fu", dir: "asc" }, value, kind, (r) => r.name)), ["Élan", "Aspen", "cedar", "Birch"]);
  assert.equal(compareValues([1, undefined], [1, "2026-01-01"], "value"), 1);
  assert.equal(compareValues("", "x", "text", "desc"), 1);
});

test("a header click: ascending, descending, back to none", () => {
  const a = nextSort(null, "due");
  assert.deepEqual(a, { key: "due", dir: "asc" });
  const d = nextSort(a, "due");
  assert.deepEqual(d, { key: "due", dir: "desc" });
  assert.equal(nextSort(d, "due"), null);
  assert.deepEqual(nextSort(d, "city"), { key: "city", dir: "asc" });
});

test("?sort= round trip, the old ?by=, unknown keys", () => {
  const keys = ["due", "applyBy", "appOpens", "initial", "city"];
  const w = writeSort(new URLSearchParams("q=x&by=applyBy"), { key: "due", dir: "desc" });
  assert.equal(w.toString(), "q=x&sort=-due");
  assert.deepEqual(readSort(w, keys), { key: "due", dir: "desc" });
  assert.equal(writeSort(w, null).toString(), "q=x");
  assert.deepEqual(readSort(new URLSearchParams("by=nextStep"), keys), { key: "due", dir: "asc" });
  assert.deepEqual(readSort(new URLSearchParams("by=applyBy"), keys), { key: "applyBy", dir: "asc" });
  assert.equal(readSort(new URLSearchParams("by=name"), keys), null);
  assert.equal(readSort(new URLSearchParams("sort=bogus"), keys), null);
});

const values = (r: R, k: string) => (k === "city" ? r.city : k === "status" ? (r.status === undefined ? [] : [String(r.status)]) : []);

test("filters: any value of a row matches, blanks have their own tick, filters AND", () => {
  assert.deepEqual(names(applyFilters(rows, { city: ["Boulder"] }, values)), ["cedar", "Birch"]);
  assert.deepEqual(names(applyFilters(rows, { city: [BLANK] }, values)), ["Aspen"]);
  assert.deepEqual(names(applyFilters(rows, { city: ["Boulder"], status: ["2"] }, values)), ["cedar", "Birch"]);
  assert.deepEqual(names(applyFilters(rows, { city: ["Lyons"], status: ["2"] }, values)), []);
  assert.deepEqual(names(applyFilters(rows, { city: [] }, values)), []);
});

test("menu counts leave the column's own filter out and put blank last", () => {
  const f = { city: ["Lyons"], status: ["2", BLANK] };
  assert.deepEqual(valueCounts(rows, "city", f, values), [{ value: "Boulder", n: 2 }, { value: "Denver", n: 1 }, { value: "Lyons", n: 1 }]);
  assert.deepEqual(valueCounts(rows, "status", {}, values, (v) => -Number(v)), [{ value: "2", n: 2 }, { value: "0", n: 1 }, { value: BLANK, n: 1 }]);
});

test("toggle and clear", () => {
  const all = ["Boulder", "Denver", "Lyons", BLANK];
  const f = toggleValue({}, "city", "Lyons", all);
  assert.deepEqual(f.city, ["Boulder", "Denver", BLANK]);
  assert.deepEqual(toggleValue(f, "city", "Lyons", all).city, ["Boulder", "Denver", BLANK, "Lyons"]);
  assert.deepEqual(clearFilter(f, "city"), {});
});

test("the address round trip, with a default and odd values", () => {
  const keys = ["status", "city"], defaults = { status: ["idea", "toPitch"] };
  assert.deepEqual(readFilters(new URLSearchParams(""), keys, defaults), { status: ["idea", "toPitch"] });
  const f = { status: ["toPitch", "idea"], city: ["Boulder, CO", BLANK, "100%"] };
  const w = writeFilters(new URLSearchParams("sort=due"), f, keys, defaults);
  assert.equal(w.get("status"), null); // on its default
  assert.deepEqual(readFilters(w, keys, defaults), { status: ["idea", "toPitch"], city: ["Boulder, CO", BLANK, "100%"] });
  const cleared = writeFilters(w, {}, keys, defaults);
  assert.equal(cleared.get("status"), "*");
  assert.equal(cleared.get("city"), null);
  assert.deepEqual(readFilters(cleared, keys, defaults), {});
  const none = writeFilters(w, { status: [] }, keys, defaults);
  assert.deepEqual(readFilters(none, keys, defaults).status, []);
  assert.equal(writeFilters(new URLSearchParams(), { status: ["pitched"] }, keys, defaults).toString(), "status=pitched");
});

test("tab-separated copy quotes what Sheets would misread", () => {
  assert.equal(toTsv([["Name", "Next step"], ["Wibby", "Call\tTues"], ['Say "hi"', "two\nlines"]]), 'Name\tNext step\nWibby\t"Call\tTues"\n"Say ""hi"""\t"two\nlines"');
});
