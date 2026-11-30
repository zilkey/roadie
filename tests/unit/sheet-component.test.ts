import "./dom";
/** The campaign sheet's grid (components/sheet/Sheet.tsx): the keyboard loop of arrows, Enter, typing, Enter saves and moves down, Esc cancels. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import { Sheet, type GridColumn } from "@/components/sheet/Sheet";

type R = { id: string; name: string; status: string; notes: string };
const data: R[] = [{ id: "a", name: "Aspen", status: "idea", notes: "old a" }, { id: "b", name: "Birch", status: "pitched", notes: "" }, { id: "c", name: "Cedar", status: "talking", notes: "" }];
const cols: GridColumn<R>[] = [
  { key: "name", label: "Name", width: 200, text: (r) => r.name },
  { key: "status", label: "Status", width: 120, text: (r) => r.status, edit: { kind: "pick", options: [["idea", "Future Pitch"], ["pitched", "Pitched"], ["talking", "Talking"]], value: (r) => r.status } },
  { key: "notes", label: "Notes", width: 200, text: (r) => r.notes, edit: { kind: "text", value: (r) => r.notes } },
];

function mount(columns: GridColumn<R>[] = cols) {
  const commits: [string, string, unknown][] = [];
  const props = {
    label: "Pitches", cols: columns, items: data.map((r) => ({ type: "row" as const, id: r.id })), rows: new Map(data.map((r) => [r.id, r])), rowName: (r: R) => r.name,
    renderBand: () => null, sort: null, onSort: () => {}, picked: [] as string[], onPicked: () => {},
    onCommit: (r: R, k: string, v: unknown) => { commits.push([r.id, k, v]); }, onNavigate: () => {}, settleKey: 0,
    parseDate: () => undefined, today: "2026-12-01",
  };
  render(createElement(Sheet<R>, props));
  return { commits };
}
const cell = (id: string) => screen.getByTestId(`cell-${id}`);
const key = (k: string, el: Element = document.activeElement!) => act(() => { fireEvent.keyDown(el, { key: k }); });
const raf = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

test.afterEach(() => cleanup());

test("arrow to a cell, Enter, type, Enter saves and moves down; Esc cancels", async () => {
  const { commits } = mount();
  act(() => { cell("a-name").focus(); });
  await key("ArrowRight");
  await key("ArrowRight");
  assert.equal(document.activeElement, cell("a-notes"));
  assert.match(cell("a-notes").className, /\bon\b/);
  assert.equal(screen.getByTestId("cell-bar").textContent?.includes("Notes · Aspen"), true);

  await key("Enter");
  const input = screen.getByTestId("cell-editor-input") as HTMLInputElement;
  assert.equal(input.value, "old a", "Enter keeps the value");
  act(() => { fireEvent.change(input, { target: { value: "new a" } }); });
  await key("Enter", input);
  await raf();
  assert.deepEqual(commits, [["a", "notes", "new a"]]);
  assert.equal(screen.queryByTestId("cell-editor"), null);
  assert.equal(document.activeElement, cell("b-notes"), "save moves down");

  // Typing a letter opens the editor with it; Esc cancels and stays.
  await key("x");
  const typed = screen.getByTestId("cell-editor-input") as HTMLInputElement;
  assert.equal(typed.value, "x");
  await key("Escape", typed);
  await raf();
  assert.equal(screen.queryByTestId("cell-editor"), null);
  assert.equal(commits.length, 1);
  assert.equal(document.activeElement, cell("b-notes"));

  // A pick list: arrows move the choice, Enter saves it and moves down.
  await key("ArrowLeft");
  assert.equal(document.activeElement, cell("b-status"));
  await key("Enter");
  const pick = screen.getByTestId("cell-editor-input");
  await key("ArrowDown", pick);
  await key("Enter", pick);
  await raf();
  assert.deepEqual(commits[1], ["b", "status", "talking"]);
  assert.equal(document.activeElement, cell("c-status"));

  // A cell you can't type into: Enter moves down and the cell bar says nothing is changed here.
  await key("ArrowUp");
  await key("Home");
  assert.equal(document.activeElement, cell("b-name"));
  await key("Enter");
  assert.equal(document.activeElement, cell("c-name"));
  assert.equal(commits.length, 2);
});

test("a row that's read only in a column (All campaigns' Ongoing) doesn't open the editor or clear", async () => {
  const ro = cols.map((c) => (c.key === "notes" ? { ...c, readOnly: (r: R) => r.id === "a" } : c));
  const { commits } = mount(ro);
  act(() => { cell("a-notes").focus(); });
  assert.equal(cell("a-notes").getAttribute("aria-readonly"), "true");
  await key("x");
  assert.equal(screen.queryByTestId("cell-editor"), null);
  await key("Backspace");
  assert.equal(commits.length, 0);
  await key("Enter");
  assert.equal(document.activeElement, cell("b-notes"), "Enter moves down");
  await key("Enter");
  assert.ok(screen.getByTestId("cell-editor-input"), "the next row edits as usual");
});
