"use client";
import { isValidElement, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { useArtistRouter } from "@/lib/artist";

/**
 * What a column is worth when the room runs out. `title` names the row (the first thing on a phone card), `status` is the
 * row's StatusBadge (the badge on a phone card), `key` is a fact worth seeing at a glance, `detail` stays on the record's
 * own page. A number ranks the facts: the two lowest numbers (after any `key`) are the card's key facts.
 */
export type ColumnPriority = "title" | "key" | "status" | "detail" | number;

export interface DataColumn<T> {
  /** Stable id; also the column's class (`col-<key>`) and the th's testid suffix when `testid` is set. */
  key: string;
  /** The heading: plain text, or "" for an icon column (give `label` then). */
  header: ReactNode;
  /** The heading's accessible name when `header` isn't text. */
  label?: string;
  /** A tooltip on the heading (a custom field's description). */
  title?: string;
  cell(row: T, index: number): ReactNode;
  /** The heading sorts: `dir` is the current direction (null when another column sorts), `onSort` flips it. */
  sort?: { dir: "asc" | "desc" | null; onSort(): void; testid?: string };
  /** Numbers: `"end"`, set in JetBrains Mono tabular figures and never wrapped. */
  align?: "start" | "end" | "center";
  priority?: ColumnPriority;
  /** Extra classes for this column's th and td (e.g. `flag`, `nw`, `name`). */
  className?: string;
  /** Classes for the th when they differ from the td's (a nowrap heading over a wrapping cell). */
  thClass?: string;
  /** More classes for one row's td (a nested row's indented name). */
  cellClass?(row: T): string | undefined;
  /** A testid for this column's td, per row. */
  cellTestid?(row: T): string | undefined;
  /** Keep the column off the phone card whatever its priority. */
  hideInCard?: boolean;
}

export interface DataTableProps<T> {
  rows: readonly T[];
  columns: readonly DataColumn<T>[];
  rowKey(row: T, index: number): string;
  /** Names the table for assistive tech (and `caption`, if you want it visible). */
  label: string;
  testid?: string;
  /** One row's testid; passed to the tr, and to the card on a phone. */
  rowTestid?(row: T): string | undefined;
  /** Extra attributes on a row (data-quiet, data-child, …). */
  rowAttrs?(row: T): Record<string, unknown>;
  rowClass?(row: T): string | undefined;
  /** Clicking (or Enter on) a row that isn't on a link or control inside it goes here: an artist-relative path. */
  rowHref?(row: T): string | undefined;
  onRowClick?(row: T): void;
  /** Shown instead of the table when there are no rows: an EmptyState. */
  empty?: ReactNode;
  loading?: boolean;
  /** Variant classes for the table (`wn`, `camp`, `cal`, `acts`, …), the old book-table widths. */
  className?: string;
  /** Rows to omit from the phone card (a group heading with nothing to say). */
  skipCard?(row: T): boolean;
  /** The card for one row, when the generic one (title, two key facts, status) isn't right. */
  card?(row: T, index: number): ReactNode;
  /** Always draw cards (the kit page shows the phone layout beside the table). */
  forceCards?: boolean;
}

const PHONE = "(max-width: 719px)";
/** True under 720px, where a table becomes a list of cards. The server and first paint get the table. */
export function usePhone() {
  return useSyncExternalStore(
    (cb) => { const m = window.matchMedia(PHONE); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
    () => window.matchMedia(PHONE).matches,
    () => false,
  );
}

const INTERACTIVE = "a, button, input, select, textarea, label, summary, [role='button'], [role='menuitem'], [contenteditable='true']";

/** The columns a card shows: the title, up to two key facts, the status. */
export function cardColumns<T>(columns: readonly DataColumn<T>[]) {
  const usable = columns.filter((c) => !c.hideInCard);
  const rank = (c: DataColumn<T>) => (typeof c.priority === "number" ? c.priority : c.priority === "key" ? 0.5 : Infinity);
  const title = usable.find((c) => c.priority === "title") ?? usable[0];
  const status = usable.find((c) => c.priority === "status" && c !== title);
  const facts = usable.filter((c) => c !== title && c !== status && Number.isFinite(rank(c))).sort((a, b) => rank(a) - rank(b));
  return { title, status, facts };
}

/** A cell that shows nothing but a dash (or nothing): a phone card leaves that fact out rather than print "Email —". */
function blank(n: ReactNode): boolean {
  if (n == null || n === false || n === "" || n === "—") return true;
  if (!isValidElement(n)) return false;
  const el = n as ReactElement<{ className?: string; children?: ReactNode }>;
  if (typeof el.type === "function" && (el.type as { name?: string }).name === "Dash") return true;
  if (/\b(ts-)?dash\b/.test(el.props.className ?? "")) return true;
  const kids = el.props.children;
  return kids !== undefined && (Array.isArray(kids) ? (kids as ReactNode[]).every(blank) : blank(kids));
}

/**
 * The one table for comparative rows (venues, pitches, acts, campaigns, money). A sticky header, numbers right-aligned in
 * mono, sortable headings, rows that open their record, and under 720px a list of cards (title, two key facts, status)
 * so nothing scrolls sideways; the rest of a row stays on its own page. It scrolls inside its own frame when the columns
 * need more room than the page has; the header stays put while the rows scroll. Pass `empty` (an EmptyState) for no rows.
 */
export function DataTable<T>({ rows, columns, rowKey, label, testid, rowTestid, rowAttrs, rowClass, rowHref, onRowClick, empty, loading, className, skipCard, card, forceCards }: DataTableProps<T>) {
  const phone = usePhone() || !!forceCards;
  const router = useArtistRouter();
  const open = (row: T) => { const h = rowHref?.(row); if (h) router.push(h); else onRowClick?.(row); };
  const clickable = !!rowHref || !!onRowClick;
  const onClick = (row: T) => (e: MouseEvent) => {
    if (!clickable || e.defaultPrevented || (e.target as HTMLElement).closest(INTERACTIVE)) return;
    open(row);
  };
  const onKey = (row: T) => (e: KeyboardEvent) => {
    if (!clickable || e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    open(row);
  };
  if (loading) return <TableLoading testid={testid ? `${testid}-loading` : undefined} />;
  if (!rows.length && empty) return <>{empty}</>;

  if (phone) {
    const { title, status, facts } = cardColumns(columns);
    return (
      <ul className="dt-cards" aria-label={label} data-testid={testid}>
        {rows.map((row, i) => skipCard?.(row) ? null : (
          <li key={rowKey(row, i)} className={`dt-card${clickable ? " dt-click" : ""}${rowClass?.(row) ? ` ${rowClass(row)}` : ""}`} data-testid={rowTestid?.(row)} {...rowAttrs?.(row)}
            tabIndex={clickable ? 0 : undefined} onClick={onClick(row)} onKeyDown={onKey(row)}>
            {card ? card(row, i) : <>
              <div className="dt-card-head">
                <div className="dt-card-title" data-testid={title?.cellTestid?.(row)}>{title?.cell(row, i)}</div>
                {status && <div className="dt-card-status" data-testid={status.cellTestid?.(row)}>{status.cell(row, i)}</div>}
              </div>
              {facts.map((c) => ({ c, node: c.cell(row, i) })).filter((f) => !blank(f.node)).slice(0, 2).length > 0 && (
                <dl className="dt-card-facts">
                  {facts.map((c) => ({ c, node: c.cell(row, i) })).filter((f) => !blank(f.node)).slice(0, 2).map(({ c, node }) => (
                    <div key={c.key} className={c.align === "end" ? "num" : undefined}>
                      <dt>{c.label ?? (typeof c.header === "string" ? c.header : "")}</dt>
                      <dd data-testid={c.cellTestid?.(row)}>{node}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </>}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="book-tw dt-frame" data-testid={testid}>
      <table className={`book-table dt${className ? ` ${className}` : ""}`} aria-label={label}>
        <thead><tr>
          {columns.map((c) => (
            <th key={c.key} scope="col" className={cls(c, true)} aria-label={c.label} title={c.title} aria-sort={c.sort?.dir ? (c.sort.dir === "asc" ? "ascending" : "descending") : undefined}>
              {c.sort ? (
                <button type="button" className="th-sort" data-testid={c.sort.testid} onClick={c.sort.onSort}>
                  {c.header}{c.sort.dir && <span aria-hidden> {c.sort.dir === "asc" ? "▲" : "▼"}</span>}
                </button>
              ) : c.header}
            </th>
          ))}
        </tr></thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={rowKey(row, i)} className={`${clickable ? "dt-click " : ""}${rowClass?.(row) ?? ""}`.trim() || undefined} data-testid={rowTestid?.(row)} {...rowAttrs?.(row)}
              tabIndex={clickable ? 0 : undefined} onClick={onClick(row)} onKeyDown={onKey(row)}>
              {columns.map((c) => <td key={c.key} className={`${cls(c)}${c.cellClass?.(row) ? ` ${c.cellClass(row)}` : ""}`} data-testid={c.cellTestid?.(row)}>{c.cell(row, i)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const cls = (c: DataColumn<never>, head = false) => [`col-${c.key}`, c.align === "end" ? "num" : c.align === "center" ? "ctr" : "", (head ? c.thClass : undefined) ?? c.className ?? ""].filter(Boolean).join(" ");

/** Skeleton rows where a table will be, instead of the word "Loading…". */
export function TableLoading({ testid, rows = 4 }: { testid?: string; rows?: number }) {
  return <div className="dt-frame dt-skel" data-testid={testid} role="status" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <div key={i} className="dt-skel-row" />)}</div>;
}
