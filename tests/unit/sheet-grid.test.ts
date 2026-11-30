/** The campaign sheet's keyboard model (src/lib/sheet/grid.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { displayOrder, gridReduce, initialGrid, keyIntent, tabExits, type GridAction, type GridCtx, type GridState } from "@/lib/sheet/grid";

const ctx: GridCtx = { rows: ["a", "b", "c", "d"], cols: ["name", "status", "due"], page: 2 };
const run = (acts: GridAction[], c = ctx, s: GridState = initialGrid) => acts.reduce((st, a) => gridReduce(st, a, c), s);
const mv = (move: Extract<GridAction, { type: "move" }>["move"]): GridAction => ({ type: "move", move });
const cell = (s: GridState) => s.cell && `${s.cell.row}.${s.cell.col}`;

test("the first move lands on the first cell; arrows clamp at the edges", () => {
  assert.equal(cell(run([mv("down")])), "a.name");
  assert.equal(cell(run([mv("down"), mv("up"), mv("left")])), "a.name");
  assert.equal(cell(run([mv("down"), mv("down"), mv("right"), mv("right"), mv("right")])), "b.due");
  assert.equal(cell(run([mv("down"), mv("bottom"), mv("down")])), "d.name");
});

test("Home / End, ⌘↑ / ⌘↓, PageUp / PageDown", () => {
  const s = run([{ type: "click", cell: { row: "b", col: "status" } }]);
  assert.equal(cell(run([mv("end")], ctx, s)), "b.due");
  assert.equal(cell(run([mv("home")], ctx, s)), "b.name");
  assert.equal(cell(run([mv("top")], ctx, s)), "a.status");
  assert.equal(cell(run([mv("bottom")], ctx, s)), "d.status");
  assert.equal(cell(run([mv("pageDown")], ctx, s)), "d.status");
  assert.equal(cell(run([mv("pageDown"), mv("pageUp")], ctx, s)), "b.status");
});

test("Tab wraps to the next row, Shift-Tab back; Tab out of the ends leaves the grid", () => {
  const s = run([{ type: "click", cell: { row: "a", col: "due" } }, mv("tab")]);
  assert.equal(cell(s), "b.name");
  assert.equal(cell(run([mv("shiftTab")], ctx, s)), "a.due");
  const last = run([{ type: "click", cell: { row: "d", col: "due" } }]);
  assert.ok(tabExits(last, ctx, false));
  assert.ok(!tabExits(last, ctx, true));
  assert.ok(tabExits(run([{ type: "click", cell: { row: "a", col: "name" } }]), ctx, true));
});

test("editing: Enter saves and moves down, Tab right, Esc cancels and stays", () => {
  const s = run([{ type: "click", cell: { row: "a", col: "status" } }, { type: "edit", draft: "x", fresh: true }, { type: "draft", draft: "xy" }]);
  assert.deepEqual(s.editing, { draft: "xy", fresh: true });
  const down = gridReduce(s, { type: "commit", then: "down" }, ctx);
  assert.equal(cell(down), "b.status");
  assert.equal(down.editing, null);
  assert.equal(cell(gridReduce(s, { type: "commit", then: "right" }, ctx)), "a.due");
  const esc = gridReduce(s, { type: "cancel" }, ctx);
  assert.equal(cell(esc), "a.status");
  assert.equal(esc.editing, null);
  assert.equal(run([{ type: "edit", draft: "", fresh: false }]).editing, null); // nothing highlighted: no editor
});

test("group bands aren't rows: arrows step from one band's last row to the next band's first", () => {
  // The sheet passes the rows on screen without the bands, so b → c crosses a band.
  assert.equal(cell(run([{ type: "click", cell: { row: "b", col: "name" } }, mv("down")])), "c.name");
});

test("the cell is held by pitch id: it stays on its pitch when the rows re-sort", () => {
  const s = run([{ type: "click", cell: { row: "b", col: "status" } }]);
  const resorted: GridCtx = { ...ctx, rows: ["d", "c", "b", "a"] };
  const synced = gridReduce(s, { type: "sync" }, resorted);
  assert.equal(cell(synced), "b.status");
  assert.equal(synced.at, 2);
  assert.equal(cell(gridReduce(synced, mv("down"), resorted)), "a.status");
});

test("a row that goes away: the cell lands on the row now in its place", () => {
  const s = run([{ type: "click", cell: { row: "b", col: "due" } }]);
  assert.equal(cell(gridReduce(s, { type: "sync" }, { ...ctx, rows: ["a", "c", "d"] })), "c.due");
  assert.equal(cell(gridReduce(s, { type: "sync" }, { ...ctx, rows: ["a"] })), "a.due");
  assert.equal(gridReduce(s, { type: "sync" }, { ...ctx, rows: [] }).cell, null);
});

test("frozen order: an edit that re-sorts or filters a row out leaves it, marked, until the settle", () => {
  const frozen = run([{ type: "freeze" }]).frozen!;
  assert.deepEqual(frozen, ["a", "b", "c", "d"]);
  // b's new due date sorts it last; c no longer passes the Status filter.
  const live = ["a", "d", "b"];
  const v = displayOrder(frozen, live, () => true);
  assert.deepEqual(v.ids, ["a", "b", "c", "d"]);
  assert.equal(v.marks.get("c"), "hidden");
  assert.equal(v.marks.size, 2);
  assert.ok(v.marks.get("b") === "moved" || v.marks.get("d") === "moved");
  assert.ok(v.dirty);
  // Enter's "save and move down" from b lands on c, the row under it on screen.
  const s = run([{ type: "click", cell: { row: "b", col: "due" } }, { type: "commit", then: "down" }], { ...ctx, rows: v.ids });
  assert.equal(cell(s), "c.due");
  // A deleted pitch goes even while frozen; a new one waits for the settle.
  const gone = displayOrder(frozen, ["a", "b", "c", "e"], (id) => id !== "d");
  assert.deepEqual(gone.ids, ["a", "b", "c"]);
  assert.equal(gone.marks.size, 0);
  assert.ok(gone.dirty);
  assert.deepEqual(displayOrder(frozen, frozen, () => true), { ids: frozen, marks: new Map(), dirty: false });
  // The settle: live order again.
  const settled = gridReduce({ ...initialGrid, frozen }, { type: "settle" }, ctx);
  assert.equal(settled.frozen, null);
  assert.deepEqual(displayOrder(settled.frozen, live, () => true).ids, live);
});

test("picked rows: click, Shift-click range, ⌘-click toggle, Shift-Space, Esc", () => {
  let s = run([{ type: "pick", row: "b", mode: "one" }, { type: "pick", row: "d", mode: "range" }]);
  assert.deepEqual(s.picked, ["b", "c", "d"]);
  s = gridReduce(s, { type: "pick", row: "c", mode: "toggle" }, ctx);
  assert.deepEqual(s.picked, ["b", "d"]);
  s = gridReduce(gridReduce(s, { type: "click", cell: { row: "a", col: "due" } }, ctx), { type: "pickCellRow" }, ctx);
  assert.deepEqual(s.picked, ["b", "d", "a"]);
  assert.deepEqual(gridReduce(s, { type: "unpick" }, ctx).picked, []);
});

test("keys: what each does, and what's left to the text box and the browser", () => {
  assert.deepEqual(keyIntent({ key: "ArrowDown" }, false), { type: "move", move: "down" });
  assert.deepEqual(keyIntent({ key: "ArrowDown", metaKey: true }, false), { type: "move", move: "bottom" });
  assert.deepEqual(keyIntent({ key: "ArrowUp", ctrlKey: true }, false), { type: "move", move: "top" });
  assert.deepEqual(keyIntent({ key: "Tab", shiftKey: true }, false), { type: "move", move: "shiftTab" });
  assert.deepEqual(keyIntent({ key: "Enter" }, false), { type: "startEdit" });
  assert.deepEqual(keyIntent({ key: "F2" }, false), { type: "startEdit" });
  assert.deepEqual(keyIntent({ key: "Enter", metaKey: true }, false), { type: "follow", newTab: false });
  assert.deepEqual(keyIntent({ key: "k" }, false), { type: "startEdit", char: "k" });
  assert.deepEqual(keyIntent({ key: "7" }, false), { type: "startEdit", char: "7" });
  assert.deepEqual(keyIntent({ key: "+" }, false), { type: "startEdit", char: "+" });
  assert.deepEqual(keyIntent({ key: "Backspace" }, false), { type: "clear" });
  assert.deepEqual(keyIntent({ key: "c", metaKey: true }, false), { type: "copy" });
  assert.deepEqual(keyIntent({ key: "z", metaKey: true }, false), { type: "undo" });
  assert.deepEqual(keyIntent({ key: " ", shiftKey: true }, false), { type: "pickCellRow" });
  assert.equal(keyIntent({ key: "f", metaKey: true }, false), null);
  assert.equal(keyIntent({ key: "Shift", shiftKey: true }, false), null);
  // Editing: Enter, Tab and Esc are the grid's; the rest (⌘Z included) is the text box's.
  assert.deepEqual(keyIntent({ key: "Enter" }, true), { type: "commit", then: "down" });
  assert.deepEqual(keyIntent({ key: "Tab" }, true), { type: "commit", then: "right" });
  assert.deepEqual(keyIntent({ key: "Escape" }, true), { type: "cancel" });
  assert.equal(keyIntent({ key: "ArrowLeft" }, true), null);
  assert.equal(keyIntent({ key: "z", metaKey: true }, true), null);
});
