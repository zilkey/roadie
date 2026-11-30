/**
 * The sheet's keyboard model as a pure reducer (campaign sheet, docs/designs/campaign-sheet section 6): the highlighted cell, the
 * open editor and the picked rows, all held by row id and column key, never by position. While focus is in the grid the row
 * order is frozen, so an edit that would re-sort or filter a row out leaves it where it is with a mark, until the rows settle.
 *
 * `ctx.rows` is the order on screen (displayOrder's ids) and `ctx.cols` the visible columns, Name first. Group bands aren't in
 * `ctx.rows`, so the arrows step over them.
 */

export interface Cell { row: string; col: string }
export interface GridState {
  cell: Cell | null;
  /** The row index the cell was last at: where it lands when its row goes away. */
  at: number;
  /** The open editor: its text, and whether it was opened by typing (a new value) rather than Enter (the value kept). */
  editing: { draft: string; fresh: boolean } | null;
  picked: string[];
  anchor: string | null;
  /** The row order while focus is in the grid; null when it follows the sort and filters live. */
  frozen: string[] | null;
}
export interface GridCtx { rows: readonly string[]; cols: readonly string[]; /** Rows a PageUp / PageDown moves. */ page?: number }

export type Move = "up" | "down" | "left" | "right" | "home" | "end" | "top" | "bottom" | "pageUp" | "pageDown" | "tab" | "shiftTab";
export type GridAction =
  | { type: "move"; move: Move }
  | { type: "click"; cell: Cell }
  | { type: "edit"; draft: string; fresh: boolean }
  | { type: "draft"; draft: string }
  | { type: "commit"; then: "down" | "right" | "left" | "stay" }
  | { type: "cancel" }
  | { type: "freeze" }
  | { type: "settle" }
  | { type: "pick"; row: string; mode: "one" | "range" | "toggle" }
  | { type: "pickCellRow" }
  | { type: "unpick" }
  | { type: "sync" };

export const initialGrid: GridState = { cell: null, at: 0, editing: null, picked: [], anchor: null, frozen: null };

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** Where the highlighted cell is now: its row and column index, falling back to where it was when its row or column went away. */
function position(s: GridState, ctx: GridCtx): { r: number; c: number } | null {
  if (!ctx.rows.length || !ctx.cols.length) return null;
  if (!s.cell) return null;
  const r = ctx.rows.indexOf(s.cell.row), c = ctx.cols.indexOf(s.cell.col);
  return { r: r >= 0 ? r : clamp(s.at, 0, ctx.rows.length - 1), c: c >= 0 ? c : 0 };
}
const at = (s: GridState, ctx: GridCtx, r: number, c: number): GridState => ({ ...s, cell: { row: ctx.rows[r], col: ctx.cols[c] }, at: r });

/** Whether Tab (or Shift-Tab, `back`) from the highlighted cell leaves the grid: the last cell forward, the first one back. */
export function tabExits(s: GridState, ctx: GridCtx, back: boolean): boolean {
  const p = position(s, ctx);
  if (!p) return true;
  return back ? p.r === 0 && p.c === 0 : p.r === ctx.rows.length - 1 && p.c === ctx.cols.length - 1;
}

function move(s: GridState, ctx: GridCtx, m: Move): GridState {
  const p = position(s, ctx);
  if (!ctx.rows.length || !ctx.cols.length) return s;
  if (!p) return at(s, ctx, 0, 0);
  const R = ctx.rows.length - 1, C = ctx.cols.length - 1, page = ctx.page ?? 10;
  let { r, c } = p;
  switch (m) {
    case "up": r = Math.max(0, r - 1); break;
    case "down": r = Math.min(R, r + 1); break;
    case "left": c = Math.max(0, c - 1); break;
    case "right": c = Math.min(C, c + 1); break;
    case "home": c = 0; break;
    case "end": c = C; break;
    case "top": r = 0; break;
    case "bottom": r = R; break;
    case "pageUp": r = Math.max(0, r - page); break;
    case "pageDown": r = Math.min(R, r + page); break;
    case "tab": if (c < C) c++; else if (r < R) { r++; c = 0; } break;
    case "shiftTab": if (c > 0) c--; else if (r > 0) { r--; c = C; } break;
  }
  return at(s, ctx, r, c);
}

export function gridReduce(s: GridState, a: GridAction, ctx: GridCtx): GridState {
  switch (a.type) {
    case "move": return move({ ...s, editing: null }, ctx, a.move);
    case "click": {
      const r = ctx.rows.indexOf(a.cell.row);
      if (r < 0 || !ctx.cols.includes(a.cell.col)) return s;
      return { ...s, cell: a.cell, at: r, editing: null };
    }
    case "edit": return s.cell ? { ...s, editing: { draft: a.draft, fresh: a.fresh } } : s;
    case "draft": return s.editing ? { ...s, editing: { ...s.editing, draft: a.draft } } : s;
    case "commit": {
      const done = { ...s, editing: null };
      return a.then === "down" ? move(done, ctx, "down") : a.then === "right" ? move(done, ctx, "tab") : a.then === "left" ? move(done, ctx, "shiftTab") : done;
    }
    case "cancel": return { ...s, editing: null };
    case "freeze": return s.frozen ? s : { ...s, frozen: [...ctx.rows] };
    case "settle": return s.frozen ? { ...s, frozen: null } : s;
    case "pick": {
      if (a.mode === "toggle") return { ...s, anchor: a.row, picked: s.picked.includes(a.row) ? s.picked.filter((x) => x !== a.row) : [...s.picked, a.row] };
      if (a.mode === "range" && s.anchor && ctx.rows.includes(s.anchor)) {
        const i = ctx.rows.indexOf(s.anchor), j = ctx.rows.indexOf(a.row);
        if (j >= 0) return { ...s, picked: ctx.rows.slice(Math.min(i, j), Math.max(i, j) + 1) };
      }
      return { ...s, anchor: a.row, picked: [a.row] };
    }
    case "pickCellRow": {
      const row = s.cell?.row;
      if (!row || !ctx.rows.includes(row)) return s;
      return gridReduce(s, { type: "pick", row, mode: "toggle" }, ctx);
    }
    case "unpick": return s.picked.length ? { ...s, picked: [], anchor: null } : s;
    case "sync": {
      // The highlighted row went away (deleted, or filtered out after a settle): the cell lands on the row now at its place.
      const p = position(s, ctx);
      if (!s.cell) return s;
      if (!p) return { ...s, cell: null, editing: null };
      if (ctx.rows[p.r] === s.cell.row && ctx.cols[p.c] === s.cell.col) return p.r === s.at ? s : { ...s, at: p.r };
      return { ...at(s, ctx, p.r, p.c), editing: null };
    }
  }
}

/** Why a row is out of place while the order is frozen: it would sort elsewhere, or the filters now leave it out. */
export type RowMark = "moved" | "hidden";

/**
 * The rows on screen. Live (`frozen` null): the live order. Frozen: the frozen order, less rows that no longer exist at all;
 * a row the filters now leave out is marked "hidden", and the fewest rows that explain the new order are marked "moved" (those
 * off the longest run already in live order). `dirty` says the rows would change on a settle (a mark, or a new row waiting).
 */
export function displayOrder(frozen: readonly string[] | null, live: readonly string[], exists: (id: string) => boolean): { ids: string[]; marks: Map<string, RowMark>; dirty: boolean } {
  if (!frozen) return { ids: [...live], marks: new Map(), dirty: false };
  const ids = frozen.filter(exists);
  const pos = new Map(live.map((id, i) => [id, i]));
  const marks = new Map<string, RowMark>();
  for (const id of ids) if (!pos.has(id)) marks.set(id, "hidden");
  const kept = ids.filter((id) => pos.has(id));
  const steady = longestRun(kept.map((id) => pos.get(id)!));
  kept.forEach((id, i) => { if (!steady.has(i)) marks.set(id, "moved"); });
  const shown = new Set(ids);
  const dirty = marks.size > 0 || live.some((id) => !shown.has(id));
  return { ids, marks, dirty };
}

/** Indexes of a longest strictly increasing subsequence of `xs`. */
function longestRun(xs: readonly number[]): Set<number> {
  const len = xs.map(() => 1), prev = xs.map(() => -1);
  let best = -1;
  for (let i = 0; i < xs.length; i++) {
    for (let j = 0; j < i; j++) if (xs[j] < xs[i] && len[j] + 1 > len[i]) { len[i] = len[j] + 1; prev[i] = j; }
    if (best < 0 || len[i] > len[best]) best = i;
  }
  const out = new Set<number>();
  for (let i = best; i >= 0; i = prev[i]) out.add(i);
  return out;
}

/** A key press, as the grid reads it. */
export interface KeyLike { key: string; shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }
export type Intent =
  | GridAction
  | { type: "startEdit"; char?: string }
  | { type: "follow"; newTab: boolean }
  | { type: "clear" }
  | { type: "copy" }
  | { type: "undo" };

/**
 * What a key does. While editing only Enter (save, down), Tab / Shift-Tab (save, right / left) and Esc (cancel) are the grid's;
 * every other key belongs to the text box. ⌘ is Ctrl off a Mac. Keys the browser keeps (⌘F, ⌘L, ...) give null.
 */
export function keyIntent(e: KeyLike, editing: boolean): Intent | null {
  const mod = !!(e.metaKey || e.ctrlKey);
  if (editing) {
    if (e.key === "Enter" && !mod && !e.altKey) return { type: "commit", then: e.shiftKey ? "stay" : "down" };
    if (e.key === "Tab") return { type: "commit", then: e.shiftKey ? "left" : "right" };
    if (e.key === "Escape") return { type: "cancel" };
    return null;
  }
  switch (e.key) {
    case "ArrowUp": return { type: "move", move: mod ? "top" : "up" };
    case "ArrowDown": return { type: "move", move: mod ? "bottom" : "down" };
    case "ArrowLeft": return { type: "move", move: mod ? "home" : "left" };
    case "ArrowRight": return { type: "move", move: mod ? "end" : "right" };
    case "Home": return { type: "move", move: mod ? "top" : "home" };
    case "End": return { type: "move", move: mod ? "bottom" : "end" };
    case "PageUp": return { type: "move", move: "pageUp" };
    case "PageDown": return { type: "move", move: "pageDown" };
    case "Tab": return { type: "move", move: e.shiftKey ? "shiftTab" : "tab" };
    case "Enter": return mod ? { type: "follow", newTab: !!e.shiftKey } : { type: "startEdit" };
    case "F2": return { type: "startEdit" };
    case "Delete": case "Backspace": return mod ? null : { type: "clear" };
    case "Escape": return { type: "unpick" };
  }
  if (e.key === " " && e.shiftKey && !mod) return { type: "pickCellRow" };
  if (mod && !e.altKey && e.key.toLowerCase() === "c") return { type: "copy" };
  if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "z") return { type: "undo" };
  if (!mod && !e.altKey && e.key.length === 1 && /[\p{L}\p{N}\p{P}\p{S}]/u.test(e.key)) return { type: "startEdit", char: e.key };
  return null;
}
