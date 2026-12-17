import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL_PAGES, arrange, bandRows, cleanPrefs, dropKey, effectivePrefs, mergePrefs, moveKey, orderPatch, readListViews, swapWithNeighbour } from "@/lib/listView";
import { nodeText } from "@/lib/nodeText";
import { createElement } from "react";

const cols = [{ key: "sel", fixed: true }, { key: "title" }, { key: "status" }, { key: "key" }, { key: "bpm" }, { key: "len", off: true }];
const keys = (cs: { key: string }[]) => cs.map((c) => c.key);

test("readListViews: one band's pages, cleaned; another band's and junk are left out", () => {
  const data = { listViews: { A: { songs: { view: "list", order: ["a", "b", "a", 3], hidden: ["x"], groupBy: "status", extra: 1 }, [ALL_PAGES]: { view: "grid" }, bad: "nope" }, B: { songs: { view: "grid" } } } };
  assert.deepEqual(readListViews(data, "A"), {
    songs: { view: "list", order: ["a", "b"], hidden: ["x"], groupBy: "status" }, [ALL_PAGES]: { view: "grid" }, bad: {},
  });
  assert.deepEqual(readListViews(data, "C"), {});
  assert.deepEqual(readListViews(undefined, "A"), {});
  assert.deepEqual(cleanPrefs({ view: "sheet", groupBy: "" }), {});
});

test("effectivePrefs: a page's own view wins, the person's * view backs it, no view means the page's default", () => {
  const all = { songs: { view: "grid" as const }, [ALL_PAGES]: { view: "list" as const }, tours: { order: ["a"] } };
  assert.equal(effectivePrefs(all, "songs").view, "grid");
  assert.equal(effectivePrefs(all, "tours").view, "list");
  assert.deepEqual(effectivePrefs(all, "tours").order, ["a"]);
  assert.equal(effectivePrefs({}, "songs").view, undefined);
});

test("mergePrefs: a field sent replaces, a field left out stays, junk is dropped", () => {
  const cur = { view: "list" as const, order: ["a", "b"], hidden: ["c"], groupBy: "status" };
  assert.deepEqual(mergePrefs(cur, { view: "grid" }), { view: "grid", order: ["a", "b"], hidden: ["c"], groupBy: "status" });
  assert.deepEqual(mergePrefs(cur, { order: ["b", "a"], hidden: [] }), { view: "list", order: ["b", "a"], hidden: [], groupBy: "status" });
  assert.deepEqual(mergePrefs(undefined, { groupBy: "none" }), { groupBy: "none" });
  assert.deepEqual(mergePrefs(cur, { groupBy: undefined }), cur);
});

test("arrange: the page's order until the person arranges; off columns start hidden; fixed ones never move", () => {
  const a = arrange(cols, undefined);
  assert.deepEqual(keys(a.shown), ["sel", "title", "status", "key", "bpm"]);
  assert.deepEqual(a.menu.map((m) => [m.col.key, m.on]), [["title", true], ["status", true], ["key", true], ["bpm", true], ["len", false]]);
  const b = arrange(cols, { order: ["title", "bpm", "status", "key", "len"], hidden: ["status"] });
  assert.deepEqual(keys(b.shown), ["sel", "title", "bpm", "key", "len"]);
  assert.deepEqual(b.menu.map((m) => m.col.key), ["title", "bpm", "status", "key", "len"]);
  assert.equal(b.menu.find((m) => m.col.key === "status")!.on, false);
});

test("arrange: columns the page gained since keep their place, keys it lost are dropped, a hidden column stays hidden", () => {
  const saved = { order: ["title", "bpm", "gone", "status"], hidden: ["key"] };
  const a = arrange(cols, saved);
  // "key" and "len" were never arranged: each goes after the column before it on the page (key after status, len after bpm).
  assert.deepEqual(a.menu.map((m) => m.col.key), ["title", "bpm", "len", "status", "key"]);
  assert.deepEqual(keys(a.shown).filter((k) => k !== "sel"), ["title", "bpm", "len", "status"].filter((k) => k !== "len" || a.menu.find((m) => m.col.key === "len")!.on));
  assert.equal(a.menu.find((m) => m.col.key === "key")!.on, false);
});

test("moving columns: neighbour swap skips hidden ones, a drop takes the target's place, ends stay put", () => {
  assert.deepEqual(moveKey(["a", "b", "c"], "b", -1), ["b", "a", "c"]);
  assert.deepEqual(moveKey(["a", "b", "c"], "a", -1), ["a", "b", "c"]);
  assert.deepEqual(moveKey(["a", "b", "c"], "c", 1), ["a", "b", "c"]);
  assert.deepEqual(dropKey(["a", "b", "c", "d"], "d", "b"), ["a", "d", "b", "c"]);
  assert.deepEqual(dropKey(["a", "b", "c", "d"], "a", "c"), ["b", "c", "a", "d"]);
  assert.deepEqual(dropKey(["a", "b"], "a", "a"), ["a", "b"]);
  // b is hidden: moving c left swaps it with a, the column it sits next to on screen.
  assert.deepEqual(swapWithNeighbour(["a", "b", "c"], ["a", "c"], "c", -1), ["c", "b", "a"]);
  assert.deepEqual(swapWithNeighbour(["a", "b", "c"], ["a", "c"], "a", -1), ["a", "b", "c"]);
  assert.deepEqual(orderPatch(["a", "b", "c"], new Set(["a", "c"])), { order: ["a", "b", "c"], hidden: ["b"] });
});

test("bandRows: rows split by group in the page's order; bands sort by their sort key when given", () => {
  const rows = [{ n: "x", g: "b" }, { n: "y", g: "a" }, { n: "z", g: "b" }];
  const plain = bandRows(rows, (r) => ({ key: r.g, label: r.g.toUpperCase() }));
  assert.deepEqual(plain.map((b) => [b.key, b.label, b.rows.map((r) => r.n)]), [["b", "B", ["x", "z"]], ["a", "A", ["y"]]]);
  const sorted = bandRows(rows, (r) => ({ key: r.g, label: r.g, sort: r.g }));
  assert.deepEqual(sorted.map((b) => b.key), ["a", "b"]);
  assert.deepEqual(bandRows([], () => ({ key: "k", label: "k" })), []);
});

test("nodeText: strings, numbers, nested children, a label prop; dashes and components with nothing are blank", () => {
  assert.equal(nodeText("Hi"), "Hi");
  assert.equal(nodeText(104), "104");
  assert.equal(nodeText(createElement("span", null, "A ", createElement("b", null, "bold"), " word")), "A bold word");
  assert.equal(nodeText(createElement("span", { className: "dash" })), "");
  assert.equal(nodeText(createElement((_: { label: string }) => null, { label: "Playing" })), "Playing");
  assert.equal(nodeText([createElement("i", { key: 1 }, "x"), null, false, "y"]), "xy");
});
