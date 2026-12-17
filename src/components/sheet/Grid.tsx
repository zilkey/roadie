"use client";
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { displayOrder, gridReduce, initialGrid, keyIntent, tabExits, type GridAction, type GridCtx, type GridState } from "@/lib/sheet/grid";
import { toTsv } from "@/lib/sheet/tsv";
import { CellEditor, type EditValue, type EditorSpec, type Then } from "./CellEditor";
import { Icon } from "@/components/ui/icons";

/**
 * A spreadsheet grid (docs/designs/campaign-sheet sections 6 and 8): a frozen header, row-number gutter and first column; one
 * highlighted cell you move with the keys (src/lib/sheet/grid.ts), Enter edits, ⌘Enter follows the cell's link, ⌘C copies, the
 * cell bar over it names the cell and shows its whole value. It knows nothing about pitches: the page hands it columns, rows by
 * id, the live order (with group bands between rows), and callbacks for saving, undo and links.
 *
 * Rows hold still while focus is in the grid: the order is frozen, and a row that would move or drop out stays, marked, until
 * the rows settle (focus leaves, or `settleKey` changes: the Re-sort chip, a sort, a filter). `onDirty` says a settle would
 * change something.
 */
export type SheetLink = { href: string; external?: boolean } | { onOpen(): void };
export interface GridColumn<R> {
  key: string; label: string; width: number;
  text(r: R): string;
  render?(r: R): ReactNode;
  edit?: EditorSpec & { value(r: R): string | string[] };
  /** A row whose cell in this column can't be typed into although the column can (Ongoing's name). */
  readOnly?(r: R): boolean;
  /** Delete / Backspace clears it (Status can't be cleared). */
  clearable?: boolean;
  link?(r: R): SheetLink | null;
  /** Where a fact you can't type into is changed (the cell bar's hint and link). */
  note?(r: R): { label: string; href: string } | null;
  /** More about the value, for the cell bar ("new thread", "+2 more"). */
  detail?(r: R): string;
  /** The header's ▾ menu. */
  menu?: boolean;
  /** Edit another column of the row first (Due with no Next step opens Next step). */
  editInstead?(r: R): string | undefined;
  /** A testid for a span around this cell's content (a list page's own cell testid, kept in the grid). */
  cellTestid?(r: R): string | undefined;
  /** Extra classes on the cell (`num` right-aligns in mono). */
  className?: string;
}
export type SheetItem = { type: "band"; key: string } | { type: "row"; id: string };
export type CellState = "saving" | "saved" | "failed" | "conflict";

interface Props<R> {
  label: string;
  cols: readonly GridColumn<R>[];
  /** The live order: rows (sorted, filtered) with the group bands between them. */
  items: readonly SheetItem[];
  /** Every row that exists, filtered out or not: a frozen row keeps showing while it does. */
  rows: ReadonlyMap<string, R>;
  rowName(r: R): string;
  /** A row's gutter mark: quiet (the list's yellow row). */
  quiet?(r: R): boolean;
  renderBand(key: string): ReactNode;
  sort: { key: string; dir: "asc" | "desc" } | null;
  onSort(key: string): void;
  headerMenu?(key: string, close: () => void): ReactNode;
  picked: readonly string[];
  onPicked(ids: string[]): void;
  cellState?(id: string, key: string): CellState | undefined;
  /** What the cell bar says about a cell's save (a failure, a conflict with Keep mine / Use theirs). */
  cellNote?(id: string, key: string): ReactNode;
  /** Return "stay" to keep the highlight on this cell after the edit (a commit that opens something to finish in, like Booked it). */
  onCommit(r: R, key: string, v: EditValue): void | "stay";
  onRetry?(r: R, key: string): void;
  onUndo?(): void;
  onNavigate(href: string, newTab: boolean): void;
  settleKey: number;
  onDirty?(dirty: boolean): void;
  /** What a "hidden" mark says: why the row would drop out. */
  hiddenWhy?: string;
  parseDate(text: string): string | null | undefined;
  today: string;
  /** Rows a PageUp / PageDown moves. */
  page?: number;
  empty?: ReactNode;
  /** What the cell bar says before a cell is picked. */
  hint?: string;
  /** A row's tint (the money sheets: "owe" for a line we still owe). */
  tone?(r: R): string | undefined;
  /** Shorter rows and smaller type (the money sheets). */
  dense?: boolean;
  /** Drag a header onto another to move the column: `from` takes `to`'s place. Without it the headers don't drag. */
  onReorder?(from: string, to: string): void;
  /** A row's own testid and attributes (a list page's, kept in the grid). */
  rowTestid?(r: R): string | undefined;
  rowAttrs?(r: R): Record<string, unknown> | undefined;
  /** Where Enter-with-⌘ takes a row whose cell has no link of its own: the record. */
  rowLink?(r: R): SheetLink | null;
}

/** The one hint every grid shows (the cell bar says more once a cell is picked: whether Enter edits it, whether ⌘Enter opens it). */
export const GRID_HINT = "Click a cell; the arrows move, Enter edits.";

export function Grid<R>(p: Props<R>) {
  const { cols, rows, items } = p;
  const [g, setG] = useState<GridState>(initialGrid);
  const gRef = useRef(g);
  gRef.current = g;
  const keys = useMemo(() => cols.map((c) => c.key), [cols]);

  // The order on screen: frozen while focus is in the grid. A frozen band whose group is gone goes with it.
  const [frozenItems, setFrozenItems] = useState<SheetItem[] | null>(null);
  const liveIds = useMemo(() => items.flatMap((i) => (i.type === "row" ? [i.id] : [])), [items]);
  const bandKeys = useMemo(() => new Set(items.flatMap((i) => (i.type === "band" ? [i.key] : []))), [items]);
  const view = useMemo(() => {
    const frozenIds = frozenItems?.flatMap((i) => (i.type === "row" ? [i.id] : [])) ?? null;
    const d = displayOrder(frozenIds, liveIds, (id) => rows.has(id));
    const shown = frozenItems ? frozenItems.filter((i) => (i.type === "row" ? rows.has(i.id) : bandKeys.has(i.key))) : [...items];
    return { ...d, shown };
  }, [frozenItems, liveIds, rows, items, bandKeys]);
  const ctx: GridCtx = useMemo(() => ({ rows: view.ids, cols: keys, page: p.page ?? 10 }), [view.ids, keys, p.page]);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const dispatch = (a: GridAction) => {
    const next = gridReduce({ ...gRef.current, picked: [...p.picked] }, a, ctxRef.current);
    gRef.current = next;
    setG(next);
    if (next.picked.join("\n") !== p.picked.join("\n")) p.onPicked(next.picked);
  };
  useEffect(() => { p.onDirty?.(view.dirty); }, [view.dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  // Keep the highlighted cell on its row (by id) when rows come and go.
  useEffect(() => { if (g.cell) dispatch({ type: "sync" }); }, [ctx]); // eslint-disable-line react-hooks/exhaustive-deps

  const wrap = useRef<HTMLDivElement>(null);
  const focusIn = useRef(false);
  const settle = () => { setFrozenItems(null); };
  const settleSeen = useRef(p.settleKey);
  useEffect(() => { if (settleSeen.current !== p.settleKey) { settleSeen.current = p.settleKey; if (focusIn.current) setFrozenItems([...items]); else settle(); } }, [p.settleKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const onFocus = () => { if (!focusIn.current) { focusIn.current = true; setFrozenItems([...items]); } };
  const onBlur = (e: FocusEvent) => {
    const to = e.relatedTarget as Node | null;
    if (to && wrap.current?.contains(to)) return;
    // The editor floats outside the table but inside the wrapper; a dialog the grid opened takes focus away and the rows settle.
    focusIn.current = false;
    settle();
  };

  // The highlighted cell takes focus (roving tabindex) and stays in view.
  const cellEls = useRef(new Map<string, HTMLTableCellElement>());
  const byPointer = useRef(false);
  const cellKey = (id: string, k: string) => `${id}\u0000${k}`;
  useLayoutEffect(() => {
    if (!g.cell || g.editing) return;
    const el = cellEls.current.get(cellKey(g.cell.row, g.cell.col));
    if (!el) return;
    if (focusIn.current && document.activeElement !== el) el.focus({ preventScroll: true });
    // A click or tap is on a cell already in view: leave the scroll alone (a wide cell's button scrolled the grid sideways, so the next click missed).
    if (byPointer.current) { byPointer.current = false; return; }
    el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [g.cell, g.editing]);

  const byKey = useMemo(() => new Map(cols.map((c) => [c.key, c])), [cols]);
  const cur = g.cell ? { row: rows.get(g.cell.row), col: byKey.get(g.cell.col) } : null;
  const [notice, setNotice] = useState<string | null>(null); // a cell key whose "changed on" hint shows in the cell bar
  useEffect(() => { setNotice(null); }, [g.cell]);

  const follow = (r: R, c: GridColumn<R>, newTab: boolean) => {
    const l = c.link?.(r) ?? cols[0].link?.(r) ?? p.rowLink?.(r);
    if (!l) return;
    if ("onOpen" in l) l.onOpen(); else p.onNavigate(l.href, newTab || !!l.external);
  };
  const startEdit = (char?: string) => {
    const s = gRef.current;
    if (!s.cell) return;
    const r = rows.get(s.cell.row), c = byKey.get(s.cell.col);
    if (!r || !c) return;
    if (!char && p.cellState?.(s.cell.row, s.cell.col) === "failed" && p.onRetry) { p.onRetry(r, c.key); return; }
    if (!c.edit || c.readOnly?.(r)) {
      // Nothing to type into: Enter moves down; either way the cell bar says where this is changed.
      if (!char) dispatch({ type: "move", move: "down" });
      setTimeout(() => setNotice(cellKey(s.cell!.row, s.cell!.col)), 0);
      return;
    }
    const other = c.editInstead?.(r);
    if (other && other !== c.key && byKey.get(other)?.edit) {
      dispatch({ type: "click", cell: { row: s.cell.row, col: other } });
      const o = byKey.get(other)!.edit!.value(r);
      dispatch({ type: "edit", draft: Array.isArray(o) ? o.join(",") : o, fresh: false });
      return;
    }
    const v = c.edit.value(r);
    dispatch({ type: "edit", draft: char ?? (Array.isArray(v) ? v.join(",") : v), fresh: !!char });
  };
  const commit = (v: EditValue, then: Then) => {
    const s = gRef.current;
    let stay = false;
    if (s.cell) { const r = rows.get(s.cell.row); if (r) stay = p.onCommit(r, s.cell.col, v) === "stay"; }
    dispatch({ type: "commit", then: stay || then === "up" ? "stay" : then });
    if (then === "up" && !stay) dispatch({ type: "move", move: "up" });
    focusCellSoon();
  };
  const focusCellSoon = () => requestAnimationFrame(() => {
    const s = gRef.current;
    if (s.cell) cellEls.current.get(cellKey(s.cell.row, s.cell.col))?.focus({ preventScroll: true });
  });
  const copy = () => {
    const s = gRef.current;
    const picked = view.ids.filter((id) => p.picked.includes(id));
    const text = picked.length
      ? toTsv([cols.map((c) => c.label), ...picked.map((id) => rows.get(id)!).filter(Boolean).map((r) => cols.map((c) => c.text(r)))])
      : s.cell && cur?.row && cur.col ? cur.col.text(cur.row) : "";
    if (text) void navigator.clipboard?.writeText(text).catch(() => {});
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    byPointer.current = false;
    // Only a cell's keys are the grid's: header buttons, the gutter and the menus keep their own Enter and Space.
    if (!(e.target as HTMLElement).closest("td[role=gridcell]")) return;
    const s = gRef.current;
    const it = keyIntent(e, !!s.editing);
    if (!it) return;
    if (it.type === "move" && (it.move === "tab" || it.move === "shiftTab") && tabExits(s, ctxRef.current, it.move === "shiftTab")) return; // Tab out of the grid
    e.preventDefault();
    const r = s.cell ? rows.get(s.cell.row) : undefined, c = s.cell ? byKey.get(s.cell.col) : undefined;
    switch (it.type) {
      case "startEdit": startEdit(it.char); return;
      case "follow": if (r && c) follow(r, c, it.newTab); return;
      case "clear": if (r && c?.edit && !c.readOnly?.(r)) { if (c.clearable === false) { setNotice(cellKey(s.cell!.row, c.key)); return; } p.onCommit(r, c.key, c.edit.kind === "dates" ? [] : c.edit.kind === "date" ? null : ""); } return;
      case "copy": copy(); return;
      case "undo": p.onUndo?.(); return;
      default: dispatch(it);
    }
  };

  const onCellClick = (e: MouseEvent, id: string, k: string) => {
    const s = gRef.current;
    const again = s.cell?.row === id && s.cell.col === k;
    if ((e.target as HTMLElement).closest("a, [data-cell-link]")) return; // a link's own click follows it
    byPointer.current = !again;
    dispatch({ type: "click", cell: { row: id, col: k } });
    // On a phone a second tap opens the editor.
    if (again && (e.nativeEvent as PointerEvent).pointerType === "touch") startEdit();
  };
  const onRowNumber = (e: MouseEvent, id: string) => {
    dispatch({ type: "pick", row: id, mode: e.shiftKey ? "range" : e.metaKey || e.ctrlKey ? "toggle" : p.picked.length === 1 && p.picked[0] === id ? "toggle" : "one" });
  };

  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ from: string; over: string | null } | null>(null);
  const uid = useId();
  const barId = `${uid}-bar`;
  const total = view.ids.length;
  const firstCell = !g.cell && view.ids.length ? cellKey(view.ids[0], keys[0]) : null;
  let rowIndex = 1;

  const editingCol = g.editing && cur?.col;
  const editorAnchor = g.cell ? cellEls.current.get(cellKey(g.cell.row, g.cell.col)) ?? null : null;
  const noteFor = notice && g.cell && cellKey(g.cell.row, g.cell.col) === notice && cur?.row && cur.col?.note?.(cur.row);

  return (
    <div ref={wrap} className="sheet-wrap" onFocus={onFocus} onBlur={onBlur}>
      <div className="sheet-bar" id={barId} data-testid="cell-bar" aria-live="polite">
        {cur?.row && cur.col ? (<>
          <span className="sheet-bar-where">{cur.col.label}{cur.col.text(cur.row) === p.rowName(cur.row) ? "" : ` · ${p.rowName(cur.row)}`}</span>
          <span className="sheet-bar-value">{cur.col.text(cur.row) || <span className="s">Blank</span>}{cur.col.detail?.(cur.row) ? <span className="s"> · {cur.col.detail(cur.row)}</span> : null}</span>
          {p.cellNote?.(g.cell!.row, g.cell!.col) ?? (noteFor ? <span className="sheet-bar-note">{cur.col.edit ? "" : "Not changed here. "}<a href={noteFor.href} onClick={(e) => { e.preventDefault(); p.onNavigate(noteFor.href, e.metaKey || e.ctrlKey); }}>{noteFor.label}</a></span>
            : cur.col.edit && !cur.col.readOnly?.(cur.row) ? <span className="sheet-bar-hint s">Enter edits</span> : cur.col.link?.(cur.row) ? <span className="sheet-bar-hint s">⌘Enter opens it</span> : null)}
        </>) : <span className="s">{p.hint ?? GRID_HINT}</span>}
      </div>
      <div className="sheet-scroll">
        <table className={p.dense ? "sheet dense" : "sheet"} role="grid" aria-label={p.label} aria-rowcount={total + 1} aria-colcount={cols.length + 1} aria-multiselectable data-testid="sheet" onKeyDown={onKeyDown}>
          <colgroup><col style={{ width: 44 }} />{cols.map((c) => <col key={c.key} style={{ width: c.width }} />)}</colgroup>
          <thead>
            <tr role="row" aria-rowindex={1}>
              <th className="gut" role="columnheader" aria-label="Row" />
              {cols.map((c, i) => {
                const on = p.sort?.key === c.key;
                return (
                  <th key={c.key} id={`${uid}-h-${c.key}`} role="columnheader" aria-sort={on ? (p.sort!.dir === "asc" ? "ascending" : "descending") : undefined}
                    className={[i === 0 ? "frz" : "", drag && drag.from !== c.key && drag.over === c.key ? "drop" : "", drag?.from === c.key ? "dragging" : ""].filter(Boolean).join(" ") || undefined}
                    draggable={!!p.onReorder && i > 0} data-testid={`th-${c.key}`}
                    onDragStart={(e) => { if (!p.onReorder || i === 0) return; e.dataTransfer.setData("text/plain", c.key); e.dataTransfer.effectAllowed = "move"; setDrag({ from: c.key, over: null }); }}
                    onDragOver={(e) => { if (!drag || i === 0 || drag.from === c.key) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (drag.over !== c.key) setDrag({ from: drag.from, over: c.key }); }}
                    onDrop={(e) => { if (!drag || i === 0) return; e.preventDefault(); if (drag.from !== c.key) p.onReorder?.(drag.from, c.key); setDrag(null); }}
                    onDragEnd={() => setDrag(null)}>
                    <span className="sheet-th">
                      <button type="button" className="sheet-th-sort" tabIndex={-1} onClick={() => p.onSort(c.key)} data-testid={`col-${c.key}`}>
                        {c.label}{on && <span aria-hidden> {p.sort!.dir === "asc" ? "▲" : "▼"}</span>}
                      </button>
                      {c.menu !== false && p.headerMenu && <button type="button" className="sheet-th-menu" tabIndex={-1} aria-label={`${c.label} menu`} aria-haspopup="menu" aria-expanded={menuOpen === c.key}
                        onClick={() => setMenuOpen(menuOpen === c.key ? null : c.key)} data-testid={`col-menu-${c.key}`}><Icon name="chevronDown" size={16} /></button>}
                    </span>
                    {menuOpen === c.key && p.headerMenu && <HeaderMenu onClose={() => setMenuOpen(null)}>{p.headerMenu(c.key, () => setMenuOpen(null))}</HeaderMenu>}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {view.shown.map((it) => {
              if (it.type === "band") return (
                <tr key={`band:${it.key}`} role="row" className="band">
                  <td role="rowheader" colSpan={cols.length + 1}><div className="band-in">{p.renderBand(it.key)}</div></td>
                </tr>
              );
              const r = rows.get(it.id);
              if (!r) return null;
              const idx = ++rowIndex;
              const mark = view.marks.get(it.id);
              return <SheetRow key={it.id} id={it.id} r={r} idx={idx} cols={cols} rowTestid={p.rowTestid?.(r)} rowAttrs={p.rowAttrs?.(r)} uid={uid} barId={barId} rowName={p.rowName} quiet={!!p.quiet?.(r)} tone={p.tone?.(r)} mark={mark} hiddenWhy={p.hiddenWhy}
                picked={p.picked.includes(it.id)} cell={g.cell?.row === it.id ? g.cell.col : null} first={firstCell} cellState={p.cellState}
                setEl={(k, el) => { if (el) cellEls.current.set(cellKey(it.id, k), el); else cellEls.current.delete(cellKey(it.id, k)); }}
                onCellClick={onCellClick} onCellFocus={(k) => { const s = gRef.current; if (s.cell?.row !== it.id || s.cell.col !== k) dispatch({ type: "click", cell: { row: it.id, col: k } }); }} onDouble={(k) => { dispatch({ type: "click", cell: { row: it.id, col: k } }); startEdit(); }} onRowNumber={onRowNumber}
                onLink={(c, e) => { e.preventDefault(); follow(r, c, e.metaKey || e.ctrlKey); }} />;
            })}
          </tbody>
        </table>
        {!view.shown.length && p.empty}
      </div>
      {g.editing && editingCol && editingCol.edit && cur?.row && (
        <CellEditor key={`${g.cell!.row}:${g.cell!.col}`} spec={editingCol.edit} label={editingCol.label} anchor={editorAnchor}
          start={g.editing.fresh ? g.editing.draft : editingCol.edit.value(cur.row)} fresh={g.editing.fresh}
          parseDate={p.parseDate} today={p.today} onCommit={commit} onCancel={() => { dispatch({ type: "cancel" }); focusCellSoon(); }} />
      )}
    </div>
  );
}

function HeaderMenu({ children, onClose }: { children: ReactNode; onClose(): void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest?.(".sheet-th-menu")) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc); };
  }, [onClose]);
  return <div ref={box} className="sheet-menu" role="menu" onKeyDown={(e) => e.stopPropagation()}>{children}</div>;
}

interface RowProps<R> {
  id: string; r: R; idx: number; cols: readonly GridColumn<R>[]; rowTestid?: string; rowAttrs?: Record<string, unknown>; uid: string; barId: string; rowName(r: R): string; quiet: boolean; tone?: string; mark?: "moved" | "hidden"; hiddenWhy?: string;
  picked: boolean; cell: string | null; first: string | null; cellState?(id: string, key: string): CellState | undefined;
  setEl(k: string, el: HTMLTableCellElement | null): void;
  onCellClick(e: MouseEvent, id: string, k: string): void; onCellFocus(k: string): void; onDouble(k: string): void; onRowNumber(e: MouseEvent, id: string): void;
  onLink(c: GridColumn<R>, e: MouseEvent): void;
}
function SheetRowImpl<R>({ id, r, idx, cols, rowTestid, rowAttrs, uid, barId, rowName, quiet, tone, mark, hiddenWhy, picked, cell, first, cellState, setEl, onCellClick, onCellFocus, onDouble, onRowNumber, onLink }: RowProps<R>) {
  const name = rowName(r);
  const markText = mark === "moved" ? "Moves on re-sort" : mark === "hidden" ? hiddenWhy ?? "Hidden by a filter" : quiet ? "Gone quiet" : undefined;
  return (
    <tr role="row" aria-rowindex={idx} aria-selected={picked} className={picked ? "picked" : undefined} data-mark={mark} data-quiet={quiet ? "1" : undefined} data-tone={tone} data-testid={rowTestid} {...rowAttrs}>
      <th role="rowheader" className="gut" scope="row">
        <button type="button" tabIndex={-1} className="sheet-rownum" onClick={(e) => onRowNumber(e, id)} aria-pressed={picked} aria-label={`Select ${name}`} title={markText} data-testid={`row-${id}`}>
          {idx - 1}{(mark || quiet) && <span className={`sheet-mark ${mark ?? "quiet"}`} aria-hidden />}
        </button>
      </th>
      {cols.map((c, i) => {
        const on = cell === c.key, st = cellState?.(id, c.key);
        const l = c.link?.(r);
        const inner = c.render ? c.render(r) : c.text(r);
        const tid = c.cellTestid?.(r);
        const body = tid ? <span data-testid={tid} className="contents">{inner}</span> : inner;
        const k = `${id}\u0000${c.key}`;
        return (
          <td key={c.key} ref={(el) => setEl(c.key, el)} role="gridcell" id={i === 0 ? `${uid}-n-${id}` : undefined}
            className={[i === 0 ? "frz" : "", c.className ?? "", on ? "on" : "", st ? `st-${st}` : ""].filter(Boolean).join(" ") || undefined}
            tabIndex={on || k === first ? 0 : -1} aria-readonly={!c.edit || !!c.readOnly?.(r)} aria-labelledby={`${uid}-n-${id} ${uid}-h-${c.key}`} aria-describedby={on ? barId : undefined}
            onClick={(e) => onCellClick(e, id, c.key)} onFocus={(e) => { if (e.target === e.currentTarget) onCellFocus(c.key); }} onDoubleClick={() => onDouble(c.key)} data-testid={`cell-${id}-${c.key}`}>
            {l && inner !== "" ? ("href" in l
              ? <a href={l.href} tabIndex={-1} target={l.external ? "_blank" : undefined} rel={l.external ? "noreferrer" : undefined} onClick={(e) => { if (!l.external) onLink(c, e); }}>{body}</a>
              : <span role="link" data-cell-link className="sheet-link" onClick={(e) => onLink(c, e)}>{body}</span>)
              : body}
          </td>
        );
      })}
    </tr>
  );
}
const SheetRow = memo(SheetRowImpl) as typeof SheetRowImpl;

/** The old name. */
export const Sheet = Grid;
