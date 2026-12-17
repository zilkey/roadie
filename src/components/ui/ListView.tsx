"use client";
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useArtist, useArtistRouter, useHref } from "@/lib/artist";
import { runCommand, runCommandFull } from "@/lib/commands";
import { todayStr } from "@/lib/booking";
import { parseCellDate } from "@/lib/sheet/dates";
import { nodeText } from "@/lib/nodeText";
import { DEFAULT_VIEW, arrange, type ListViewMode, bandRows, dropKey, orderPatch, swapWithNeighbour, type GroupOf } from "@/lib/listView";
import { Segmented } from "./Segmented";
import { useListView } from "@/lib/useListViews";
import { Grid, type CellState, type GridColumn, type SheetItem } from "@/components/sheet/Grid";
import type { EditValue } from "@/components/sheet/CellEditor";
import { toast, UNDO_MS } from "@/components/Toasts";
import { DataTable, TableLoading, usePhone, type DataColumn, type DataTableProps } from "./DataTable";
import { Icon } from "./icons";

/**
 * A cell you can type into (the grid only): which editor it opens, the value it opens with, and the command that saves it. The
 * page decides who may (`can`) and which command, the same ones the record's own page uses, so History and Undo work as there.
 */
export interface ListEdit<T> {
  kind: "text" | "pick" | "date";
  /** Pick lists: [value, label] pairs. */
  options?: readonly (readonly [string, string])[];
  value(row: T): string;
  /** The command that saves `v`, or null when nothing changes. */
  save(row: T, v: string): { cmd: string; input: Record<string, unknown> } | null;
  /** False for a row whose cell the person can't change (a shared fact they aren't approved to edit). */
  can?(row: T): boolean;
  /** Said in the cell bar when it can't be typed into: where it is changed. */
  note?(row: T): { label: string; href: string } | null;
  /** Delete clears it; false for a value that can't be empty. */
  clearable?: boolean;
}

/** A DataTable column, plus what the grid needs to show and (sometimes) edit it. */
export interface ListColumn<T> extends DataColumn<T> {
  /** The cell's plain text for the grid's cell bar and copy; read from `cell` when left out. */
  text?(row: T): string;
  /** The grid's column width in px. */
  width?: number;
  /** Always shown, not in the Columns menu, and it keeps its own place (a checkbox or flag column). */
  fixed?: boolean;
  /** The grid puts it at the far right, after every other column (a row's trash button). Implies `fixed`. */
  last?: boolean;
  /** Starts switched off; the Columns menu turns it on. */
  off?: boolean;
  /** `false`: the grid leaves this column out (the list's selection checkbox). */
  grid?: boolean;
  /** The cell in the grid, when its rows are one line tall and `cell` (a picture, two lines) would be cut off. */
  gridCell?(row: T, index: number): ReactNode;
  edit?: ListEdit<T>;
}

/** A way to group rows into bands (the grid): the Group by menu lists these, and remembers the person's choice. */
export interface ListGroup<T> {
  key: string;
  label: string;
  of(row: T): GroupOf;
}

export interface ListViewProps<T> extends Omit<DataTableProps<T>, "columns"> {
  /** The page's own key for what the person remembers (grid or list, columns, grouping): "venues", "songs". */
  pageKey: string;
  columns: readonly ListColumn<T>[];
  groups?: readonly ListGroup<T>[];
  /** Grouping a page starts with, until the person picks one. */
  defaultGroup?: string;
  /** Names a row (the cell bar, Undo toast); the title column's text when left out. */
  rowName?(row: T): string;
  /** What a band counts: "shows" in "3 shows". */
  noun?: string;
  /** A row quiet in the list gets the grid's yellow mark. */
  quiet?(row: T): boolean;
  /** `false`: no toolbar (a page's second list under the first, which holds the buttons for both). */
  tools?: boolean;
  /** The toolbar's left end: the page's search and filters (SearchBox, selects, filter chips). Shown in every state, phone included. */
  toolbar?: ReactNode;
  /** `false`: no Group menu (a list that is never grouped). */
  grouping?: boolean;
  /** `false`: no Columns menu (a list whose columns are fixed). */
  columnPicker?: boolean;
  /** Always this view on a desktop: no Grid/List toggle and nothing remembered (a small list inside a card). */
  fixedView?: ListViewMode;
  /** The count beside the controls; "7 venues" from the rows when left out, `null` for none. */
  count?: ReactNode;
  /** The grid's picked rows (by `rowKey`), for a page whose bulk action reads them: the row number is the grid's one select control. */
  onPicked?(ids: string[]): void;
}

const widthOf = (c: ListColumn<never>) => c.width ?? (c.priority === "title" ? 240 : c.priority === "status" ? 130 : c.align === "end" ? 100 : 150);
const labelOf = (c: { key: string; label?: string; header?: ReactNode }) => c.label ?? (typeof c.header === "string" ? c.header : c.key);

/**
 * The one list page body: every record list (venues, songs, rehearsals, …) declares its columns here and gets the spreadsheet
 * Grid on a desktop (until the person switches to the list), the DataTable list when they do, and cards on a phone. The
 * grid, the Columns menu (drag to reorder, tick to show), Group by and the choice of view are remembered per person and page
 * (src/lib/listView.ts). Sort and filters stay the page's own, in its address. Editable columns save through the page's own
 * commands with an Undo toast, like the campaign sheet.
 */
export function ListView<T>(p: ListViewProps<T>) {
  const { pageKey, columns, groups, defaultGroup, rowName: rowNameOf, noun = "rows", quiet, tools = true, toolbar, grouping = true, columnPicker = true, fixedView, count, rows, rowKey, rowTestid, rowAttrs, rowHref, empty, loading, label, testid, ...table } = p;
  const phone = usePhone();
  const { prefs, loaded, set } = useListView(pageKey);
  const view = fixedView ?? prefs.view ?? DEFAULT_VIEW;
  const { shown, menu } = useMemo(() => arrange(columns, prefs), [columns, prefs]);
  const base = { rows, rowKey, rowTestid, rowAttrs, rowHref, label, testid, ...table };

  // The toolbar's left end (search, filters) stays in every state: a filter that matches nothing still has to be changeable.
  const lead = tools && toolbar ? <ListToolbar left={toolbar} /> : null;
  const around = (body: ReactNode) => (lead ? <div className="lv">{lead}{body}</div> : <>{body}</>);
  if (loading) return around(<DataTable {...base} columns={columns} loading />);
  if (!rows.length && empty) return around(empty);
  if (phone) return around(<DataTable {...base} columns={columns} empty={empty} />);
  if (!loaded && !fixedView) return around(<TableLoading testid={testid ? `${testid}-loading` : undefined} />);

  const menuKeys = menu.map((m) => m.col.key);
  const on = new Set(menu.filter((m) => m.on).map((m) => m.col.key));
  const save = (keys: string[], onSet: ReadonlySet<string> = on) => set(orderPatch(keys, onSet));
  const group = groups?.find((g) => g.key === (prefs.groupBy ?? defaultGroup)) ?? null;

  return (
    <div className="lv" data-testid={testid ? `${testid}-view` : undefined} data-view={view}>
      {tools && <ListToolbar left={toolbar} count={count === undefined ? `${rows.length} ${rows.length === 1 ? noun.replace(/s$/, "") : noun}` : count}
        group={grouping && groups && groups.length > 0 && view === "grid" ? { groups, value: group?.key ?? "none", onChange: (k) => set({ groupBy: k }) } : null}
        columns={columnPicker ? <ColumnsMenu menu={menu} onSave={save} /> : null} view={fixedView ? null : <ViewToggle view={view} onChange={(v) => set({ view: v })} />} />}
      {view === "list"
        ? <DataTable {...base} columns={shown} empty={empty} />
        : <GridView {...p} columns={columns} shown={shown} menuKeys={menuKeys} on={on} save={save} group={group} onGroup={(k) => set({ groupBy: k })} noun={noun} quiet={quiet} />}
    </div>
  );
}

/**
 * The one toolbar above every grid: the page's search and filters on the left; the count, Group, Columns and the Grid/List
 * toggle on the right. ListView builds it; the campaign pages (spreadsheet and list) and the Email list use it directly.
 */
export function ListToolbar({ left, count, group, columns, view, testid = "list-tools" }: {
  left?: ReactNode; count?: ReactNode;
  group?: { groups: readonly { key: string; label: string }[]; value: string; onChange(k: string): void } | null;
  columns?: ReactNode; view?: ReactNode; testid?: string;
}) {
  return (
    <div className="lv-tools" data-testid={testid}>
      <div className="lv-left">{left}</div>
      <div className="lv-right">
        {count != null && count !== false && <span className="lv-count" role="status" data-testid="list-count">{count}</span>}
        {group && <GroupMenu groups={group.groups} value={group.value} onChange={group.onChange} />}
        {columns}
        {view}
      </div>
    </div>
  );
}

/** The two icon buttons: Grid and List. `testids` lets the campaign pages keep their own. */
export function ViewToggle({ view, onChange, testids }: { view: "grid" | "list"; onChange(v: "grid" | "list"): void; testids?: { grid: string; list: string } }) {
  return (
    <Segmented label="View" value={view} onChange={(v) => v !== view && onChange(v)}
      options={[{ value: "grid", label: <Icon name="grid" size={18} />, ariaLabel: "Grid", testid: testids?.grid ?? "list-view-grid" }, { value: "list", label: <Icon name="list" size={18} />, ariaLabel: "List", testid: testids?.list ?? "list-view-list" }]} />
  );
}

/** A Columns button that opens the page's own chooser (a dialog), looking like the menu's. */
export function ColumnsButton({ onClick, testid = "list-columns" }: { onClick(): void; testid?: string }) {
  return <button type="button" className="btn ghost sm" onClick={onClick} data-testid={testid}>Columns<Icon name="chevronDown" size={16} /></button>;
}

/** A small button and the panel under it; closes on Escape or a click outside. */
function Popover({ label, testid, children, icon }: { label: string; testid: string; icon: "grid" | "list" | "chevronDown"; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  return (
    <div className="lv-pop" ref={root} onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); } }}>
      <button type="button" className="btn ghost sm" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} data-testid={testid}>
        {label}<Icon name={icon} size={16} />
      </button>
      {open && <div className="lv-panel" role="dialog" aria-label={label} data-testid={`${testid}-panel`}>{children}</div>}
    </div>
  );
}

/** Group by: None, or one of the page's ways. */
export function GroupMenu<T>({ groups, value, onChange }: { groups: readonly { key: string; label: string }[]; value: string; onChange(k: string): void }) {
  const current = groups.find((g) => g.key === value);
  return (
    <Popover label={`Group: ${current?.label ?? "None"}`} icon="chevronDown" testid="list-group">
      <div className="lv-opts" role="radiogroup" aria-label="Group by">
        {[{ key: "none", label: "None" }, ...groups].map((g) => (
          <label key={g.key} className="lv-opt">
            <input type="radio" name="lv-group" checked={value === g.key} onChange={() => onChange(g.key)} data-testid={`group-${g.key}`} />{g.label}
          </label>
        ))}
      </div>
    </Popover>
  );
}

/**
 * The Columns menu: tick a column to show it, drag it (or Alt+↑ / Alt+↓ on its handle) to move it. Name always comes first.
 * testids: `list-columns`, `column-<key>` (the tick), `column-handle-<key>`.
 */
export function ColumnsMenu({ menu, onSave }: { menu: { col: { key: string; label?: string; header?: ReactNode }; on: boolean }[]; onSave(keys: string[], on: ReadonlySet<string>): void }) {
  const keys = menu.map((m) => m.col.key);
  const on = new Set(menu.filter((m) => m.on).map((m) => m.col.key));
  const [from, setFrom] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const drop = (e: DragEvent, to: string) => { e.preventDefault(); if (from && from !== to) onSave(dropKey(keys, from, to), on); setFrom(null); setOver(null); };
  return (
    <Popover label="Columns" icon="chevronDown" testid="list-columns">
      <p className="s lv-note">Name always comes first. Tick the columns to show; drag one to move it.</p>
      <ul className="lv-cols" data-testid="list-columns-list">
        {menu.map(({ col, on: isOn }) => (
          <li key={col.key} className={`lv-col${over === col.key && from !== col.key ? " drop" : ""}`} draggable data-testid={`column-row-${col.key}`}
            onDragStart={(e) => { e.dataTransfer.setData("text/plain", col.key); e.dataTransfer.effectAllowed = "move"; setFrom(col.key); }}
            onDragOver={(e) => { if (from) { e.preventDefault(); if (over !== col.key) setOver(col.key); } }} onDrop={(e) => drop(e, col.key)} onDragEnd={() => { setFrom(null); setOver(null); }}>
            <button type="button" className="lv-grip" aria-label={`Move ${labelOf(col)}: Alt and the up or down arrow`} data-testid={`column-handle-${col.key}`}
              onKeyDown={(e) => {
                if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                e.preventDefault();
                const i = keys.indexOf(col.key), j = i + (e.key === "ArrowUp" ? -1 : 1);
                if (j >= 0 && j < keys.length) onSave(dropKey(keys, col.key, keys[j]), on);
              }}><Icon name="grip" size={18} /></button>
            <label className="lv-col-name">
              <input type="checkbox" checked={isOn} onChange={() => { const n = new Set(on); if (isOn) n.delete(col.key); else n.add(col.key); onSave(keys, n); }} data-testid={`column-${col.key}`} />
              {labelOf(col)}
            </label>
          </li>
        ))}
      </ul>
    </Popover>
  );
}

type Saved = { status: CellState; error?: string };

/** The grid body: columns mapped from the page's, bands, saving through the page's commands. */
function GridView<T>({ onPicked, columns, groups, shown, menuKeys, on, save, group, onGroup, noun, quiet, rowName: rowNameOf, rows, rowKey, rowTestid, rowAttrs, rowHref, label }: ListViewProps<T> & {
  shown: ListColumn<T>[]; menuKeys: string[]; on: ReadonlySet<string>; save(keys: string[], on?: ReadonlySet<string>): void; group: ListGroup<T> | null; onGroup(k: string): void; noun: string;
}) {
  const artist = useArtist();
  const zone = artist.timeZone;
  const router = useArtistRouter();
  const href = useHref();
  const today = todayStr(zone);

  const titleCol = columns.find((c) => c.priority === "title") ?? columns[0];
  const ids = useMemo(() => new Map(rows.map((r, i) => [r, { id: rowKey(r, i), i }])), [rows, rowKey]);
  const byId = useMemo(() => new Map(rows.map((r, i) => [rowKey(r, i), r])), [rows, rowKey]);
  const idOf = (r: T) => ids.get(r)?.id ?? "";
  const indexOf = (r: T) => ids.get(r)?.i ?? 0;
  const nameOf = (r: T) => rowNameOf?.(r) ?? (titleCol.text?.(r) ?? nodeText(titleCol.cell(r, 0)));

  // The grid's columns: Name first (it is frozen), then the page's fixed ones (a select box), then the rest in the person's order, then the `last` ones (a trash button).
  const gridCols = useMemo(() => {
    const ok = (c: ListColumn<T>) => c.grid !== false && c !== titleCol;
    return [titleCol, ...shown.filter((c) => c !== titleCol && ok(c) && c.fixed && !c.last), ...shown.filter((c) => c !== titleCol && ok(c) && !c.fixed), ...shown.filter((c) => c !== titleCol && ok(c) && c.last)];
  }, [shown, titleCol]);
  const shownKeys = gridCols.filter((c) => !c.fixed && c !== titleCol).map((c) => c.key);
  // A far-right column with an empty header (a row's trash icon) has no title in the grid either.
  const header = (c: ListColumn<T>) => (typeof c.header === "string" && c.header ? c.header : c.last && c.header === "" ? "" : labelOf(c));

  const cols: GridColumn<T>[] = useMemo(() => gridCols.map((c): GridColumn<T> => ({
    key: c.key, label: header(c), width: widthOf(c),
    text: (r) => c.text?.(r) ?? nodeText((c.gridCell ?? c.cell)(r, indexOf(r))),
    render: (r) => (c.gridCell ?? c.cell)(r, indexOf(r)),
    cellTestid: c.cellTestid, className: c.align === "end" ? "r" : undefined,
    menu: c !== titleCol && !c.fixed,
    edit: c.edit ? { kind: c.edit.kind, ...(c.edit.kind === "pick" ? { options: c.edit.options ?? [] } : {}), value: c.edit.value } as GridColumn<T>["edit"] : undefined,
    readOnly: c.edit?.can ? (r) => !c.edit!.can!(r) : undefined,
    clearable: c.edit?.clearable,
    note: c.edit?.note,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  })), [gridCols, ids]);

  // ---------- sort: the page's own (its address); the grid only shows and asks ----------
  const sortCol = gridCols.find((c) => c.sort?.dir);
  const sort = sortCol ? { key: sortCol.key, dir: sortCol.sort!.dir! } : null;
  const onSort = (k: string) => gridCols.find((c) => c.key === k)?.sort?.onSort();

  // ---------- bands ----------
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const bands = useMemo(() => (group ? bandRows(rows, group.of) : []), [rows, group]);
  const items: SheetItem[] = useMemo(() => group
    ? bands.flatMap((b) => [{ type: "band" as const, key: b.key }, ...(folded.has(b.key) ? [] : b.rows.map((r) => ({ type: "row" as const, id: idOf(r) })))])
    : rows.map((r) => ({ type: "row" as const, id: idOf(r) })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [group, bands, folded, rows]);
  const renderBand = (key: string) => {
    const b = bands.find((x) => x.key === key);
    if (!b) return null;
    const isFolded = folded.has(key);
    return (
      <span className="band-row" data-testid={`band-${key}`}>
        <button type="button" className="band-fold" aria-expanded={!isFolded} aria-label={`${isFolded ? "Unfold" : "Fold"} ${b.label}`}
          onClick={() => setFolded((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; })} data-testid={`band-fold-${key}`}><Icon name={isFolded ? "chevronRight" : "chevronDown"} size={16} /></button>
        <b>{b.label}</b>
        <span className="s" data-testid={`band-count-${key}`}>{b.rows.length} {b.rows.length === 1 ? noun.replace(/s$/, "") : noun}</span>
      </span>
    );
  };

  // ---------- selection and settling ----------
  const [picked, setPicked] = useState<string[]>([]);
  const onPickedProp = useRef(onPicked);
  onPickedProp.current = onPicked;
  useEffect(() => { onPickedProp.current?.(picked); }, [picked]);
  const [settleKey, setSettleKey] = useState(0);
  const sig = `${group?.key ?? ""}|${sort?.key ?? ""}${sort?.dir ?? ""}`;
  const seen = useRef(sig);
  useEffect(() => { if (seen.current !== sig) { seen.current = sig; setSettleKey((n) => n + 1); } }, [sig]);

  // ---------- saving: one command per cell, like the campaign sheet; Undo in the toast and with ⌘Z ----------
  const [cells, setCells] = useState<Map<string, Saved>>(new Map());
  const undoStack = useRef<string[]>([]);
  const failed = useRef(new Map<string, () => void>());
  const key = (id: string, col: string) => `${id}\u0000${col}`;
  const setCell = (k: string, v: Saved | null) => setCells((m) => { const n = new Map(m); if (v) n.set(k, v); else n.delete(k); return n; });
  const commit = (r: T, colKey: string, v: EditValue) => {
    const c = gridCols.find((x) => x.key === colKey);
    if (!c?.edit) return;
    const text = typeof v === "string" ? v : Array.isArray(v) ? v.join(",") : "";
    const job = c.edit.save(r, text);
    if (!job) return;
    const id = idOf(r), k = key(id, colKey), what = header(c), name = nameOf(r);
    const go = async () => {
      setCell(k, { status: "saving" });
      try {
        const out = await runCommandFull(job.cmd, job.input);
        failed.current.delete(k);
        undoStack.current.push(out.runId);
        toast({ key: `list:${k}`, text: `Saved ${what} on ${name}`, undoRunId: out.runId, ms: UNDO_MS });
        setCell(k, { status: "saved" });
        setTimeout(() => setCells((m) => (m.get(k)?.status === "saved" ? (() => { const n = new Map(m); n.delete(k); return n; })() : m)), 1500);
      } catch (e) {
        failed.current.set(k, () => void go());
        setCell(k, { status: "failed", error: e instanceof Error ? e.message : "error" });
      }
    };
    void go();
  };
  const undo = async () => {
    const runId = undoStack.current.pop();
    if (!runId) { toast({ key: "list:undo", text: "Nothing to undo on this page", ms: 4000 }); return; }
    try {
      await runCommand("history.undoRun", { runId });
      toast({ key: "list:undo", text: "Undone", ms: 4000 });
    } catch (e) { toast({ key: "list:undo", text: `Couldn't undo: ${e instanceof Error ? e.message : "error"}`, ms: 6000 }); }
  };
  const navigate = (to: string, newTab: boolean) => {
    if (/^(https?:|mailto:|tel:)/.test(to)) { if (to.startsWith("mailto:")) window.location.href = to; else window.open(to, "_blank", "noreferrer"); return; }
    if (newTab) window.open(href(to), "_blank", "noreferrer"); else router.push(to);
  };

  const headerMenu = (colKey: string, close: () => void) => {
    const i = shownKeys.indexOf(colKey);
    return (<>
      <button type="button" role="menuitem" disabled={i <= 0} onClick={() => { save(swapWithNeighbour(menuKeys, shownKeys, colKey, -1)); close(); }} data-testid={`col-left-${colKey}`}>Move left</button>
      <button type="button" role="menuitem" disabled={i < 0 || i >= shownKeys.length - 1} onClick={() => { save(swapWithNeighbour(menuKeys, shownKeys, colKey, 1)); close(); }} data-testid={`col-right-${colKey}`}>Move right</button>
      <button type="button" role="menuitem" onClick={() => { const n = new Set(on); n.delete(colKey); save(menuKeys, n); close(); }} data-testid={`col-hide-${colKey}`}>Hide column</button>
      {groups?.some((g) => g.key === colKey) && <button type="button" role="menuitem" onClick={() => { onGroup(colKey); close(); }} data-testid={`col-group-${colKey}`}>Group by this column</button>}
    </>);
  };

  return (
    <Grid<T> label={label} cols={cols} items={items} rows={byId} rowName={nameOf} quiet={quiet}
      renderBand={renderBand} sort={sort} onSort={onSort} headerMenu={headerMenu} onReorder={(from, to) => save(dropKey(menuKeys, from, to))}
      picked={picked} onPicked={setPicked} cellState={(id, c) => { const s = cells.get(key(id, c))?.status; return s; }}
      cellNote={(id, c) => { const s = cells.get(key(id, c)); return s?.status === "failed" ? <span className="sheet-bar-note bad" data-testid="cell-failed">Not saved: {s.error}. Enter tries again.</span> : null; }}
      onCommit={commit} onRetry={(r, c) => failed.current.get(key(idOf(r), c))?.()} onUndo={() => void undo()} onNavigate={navigate}
      settleKey={settleKey} parseDate={(t) => parseCellDate(t, { zone })} today={today}
      rowTestid={rowTestid} rowAttrs={rowAttrs as never} rowLink={rowHref ? (r) => { const h = rowHref(r); return h ? { href: h } : null; } : undefined} />
  );
}
