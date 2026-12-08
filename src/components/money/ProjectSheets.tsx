"use client";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useArtistRouter, useHref, useZone } from "@/lib/artist";
import { todayStr } from "@/lib/booking";
import { runCommand, runCommandFull, CommandError } from "@/lib/commands";
import { toast, UNDO_MS } from "@/components/Toasts";
import { CATEGORY_LABEL, EXPENSE_LABEL, INCOME_LABEL, METHOD_LABEL, PAYOUT_KIND_LABEL, formatCents, isOwedBill, parseDollars } from "@/lib/money";
import { nextSort, readSort, sortRows, writeSort, type SheetSort, type SortValue } from "@/lib/sheet/sort";
import { parseCellDate } from "@/lib/sheet/dates";
import { Sheet, type CellState, type GridColumn, type SheetItem } from "@/components/sheet/Sheet";
import type { EditValue } from "@/components/sheet/CellEditor";
import { UPDATE_COMMAND, statusClass, type LedgerLine } from "./Project";
import type { MoneyDefaults } from "./modals";
import type { Expense, Income, Payout } from "@/schema";

/**
 * A project's Money in and Money out as spreadsheets (the desktop view; phones get the cards). The grid is
 * components/sheet/Sheet.tsx, the one the campaign sheet uses: click a header to sort (newest first when no sort is picked),
 * arrows move, Enter or typing edits, ⌘C copies. Each cell saves through the record's own update command (income.update,
 * expenses.update, payouts.update) with an Undo toast; a still-owed Status opens Mark paid. A line that came from a show
 * links to the show instead of renaming it here, and nothing on a closed project (or an expense already paid back) edits.
 */
export type InRow = { id: string; line: LedgerLine; x: Income };
export type OutRow = { id: string; line: LedgerLine; x: Expense | Payout };
type Row = InRow | OutRow;
type Col<R> = GridColumn<R> & { sort?(r: R): SortValue; num?: boolean; save?(r: R, v: EditValue): Record<string, unknown> | null | undefined };

const fmtDate = (d: string | undefined) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");
const opts = (m: Record<string, string>) => Object.entries(m) as [string, string][];
const str = (v: EditValue) => (typeof v === "string" ? v.trim() : "");
const money = (cents: number, sign: 1 | -1) => <span className={`num ${sign > 0 ? "in" : "out"}`}>{sign > 0 ? "" : "−"}{formatCents(cents)}</span>;
const amountCol = <R extends Row>(): Col<R> => ({
  key: "amount", label: "Amount", width: 110, num: true, clearable: false, text: (r) => formatCents(r.line.amount), render: (r) => money(r.line.amount, r.line.sign), sort: (r) => r.line.amount,
  edit: { kind: "text", value: (r) => (r.line.amount / 100).toFixed(2) },
  save: (_r, v) => { const c = parseDollars(str(v)); return c && c > 0 ? { amount: c } : null; },
});
const projectCol = <R extends Row>(p: Common): Col<R> => ({
  key: "project", label: "Project", width: 170, clearable: false, text: (r) => p.projectChoices.find(([k]) => k === p.projectOf(r.line))?.[1] ?? "",
  edit: { kind: "pick", options: p.projectChoices, value: (r) => p.projectOf(r.line) }, save: (_r, v) => (str(v) ? { projectId: v } : null),
});
const notesOf = (x: Income | Expense | Payout) => ("notes" in x ? x.notes ?? "" : "");

interface Common {
  /** Who a uid is (payers, who it landed with). */
  personName(uid: string): string;
  /** The Project column's choices: open projects, plus any closed one a line here is on. */
  projectChoices: [string, string][];
  /** The line's project id, the default project's when it has none. */
  projectOf(l: LedgerLine): string;
  closed: boolean;
  onMarkPaid(target: NonNullable<MoneyDefaults["markPaid"]>): void;
}

export function MoneyInSheet(p: Common & { rows: readonly InRow[] }) {
  const cols = useMemo((): Col<InRow>[] => [
    { key: "date", label: "Date", width: 112, clearable: false, text: (r) => fmtDate(r.x.date), sort: (r) => r.x.date, edit: { kind: "date", value: (r) => r.x.date }, save: (_r, v) => (typeof v === "string" && v ? { date: v } : null) },
    { key: "from", label: "From", width: 200, clearable: false, text: (r) => r.x.from, sort: (r) => r.x.from, edit: { kind: "text", value: (r) => r.x.from }, readOnly: (r) => !!r.x.showId,
      link: (r) => (r.x.showId ? { href: `/shows/${r.x.showId}` } : null), note: (r) => (r.x.showId ? { label: "Open the show", href: `/shows/${r.x.showId}` } : null),
      save: (_r, v) => (str(v) ? { from: str(v) } : null) },
    { key: "category", label: "Category", width: 130, clearable: false, text: (r) => INCOME_LABEL[r.x.category] ?? r.x.category, edit: { kind: "pick", options: opts(INCOME_LABEL), value: (r) => r.x.category }, save: (_r, v) => (str(v) ? { category: v } : null) },
    amountCol<InRow>(),
    { key: "status", label: "Status", width: 110, text: (r) => r.line.status, render: (r) => <span className={statusClass(r.line.status)}>{r.line.status}</span>, sort: (r) => (r.x.receivedAt ? 1 : 0) },
    { key: "received", label: "Received", width: 112, text: (r) => fmtDate(r.x.receivedAt), sort: (r) => r.x.receivedAt, edit: { kind: "date", value: (r) => r.x.receivedAt ?? "" }, save: (_r, v) => ({ receivedAt: typeof v === "string" && v ? v : null }) },
    { key: "method", label: "Method", width: 96, text: (r) => (r.x.method ? METHOD_LABEL[r.x.method] ?? r.x.method : ""), edit: { kind: "pick", options: opts(METHOD_LABEL), value: (r) => r.x.method ?? "" }, save: (_r, v) => ({ method: str(v) || null }) },
    { key: "landed", label: "Landed with", width: 120, text: (r) => (r.x.receivedBy ? p.personName(r.x.receivedBy) : "") },
    projectCol<InRow>(p),
    { key: "notes", label: "Notes", width: 260, text: (r) => notesOf(r.x), edit: { kind: "text", value: (r) => notesOf(r.x) }, save: (_r, v) => ({ notes: str(v) || null }) },
  ], [p.personName, p.projectChoices, p.projectOf]); // eslint-disable-line react-hooks/exhaustive-deps
  return <LedgerSheet label="Money in" testid="money-in-sheet" cols={cols} {...p} />;
}

export function MoneyOutSheet(p: Common & { rows: readonly OutRow[] }) {
  const cols = useMemo((): Col<OutRow>[] => {
    const isExp = (r: OutRow): r is OutRow & { x: Expense } => r.line.kind === "expense";
    const pay = (r: OutRow) => r.x as Payout;
    return [
      { key: "date", label: "Date", width: 112, clearable: false, text: (r) => fmtDate(r.line.date), sort: (r) => r.line.date, edit: { kind: "date", value: (r) => r.line.date },
        save: (r, v) => (typeof v === "string" && v ? (isExp(r) ? { date: v } : pay(r).paidAt ? { paidAt: v } : { dueDate: v }) : null) },
      { key: "what", label: "What", width: 220, text: (r) => (isExp(r) ? r.x.what : pay(r).what ?? ""), sort: (r) => (isExp(r) ? r.x.what : pay(r).what ?? ""),
        edit: { kind: "text", value: (r) => (isExp(r) ? r.x.what : pay(r).what ?? "") }, readOnly: (r) => isExp(r) && !!r.x.showId, clearable: true,
        link: (r) => (r.line.showId ? { href: `/shows/${r.line.showId}` } : null), detail: (r) => notesOf(r.x),
        save: (r, v) => (isExp(r) ? (str(v) ? { what: str(v) } : null) : { what: str(v) || null }) },
      { key: "to", label: "To", width: 160, text: (r) => (isExp(r) ? r.x.to?.name ?? "" : pay(r).to.name ?? "") },
      { key: "type", label: "Type", width: 140, text: (r) => (isExp(r) ? (isOwedBill(r.x) ? "Bill" : "Expense") : PAYOUT_KIND_LABEL[pay(r).kind] ?? pay(r).kind) },
      { key: "category", label: "Category", width: 120, clearable: false, text: (r) => (isExp(r) ? EXPENSE_LABEL[r.x.category] ?? r.x.category : CATEGORY_LABEL.payout),
        edit: { kind: "pick", options: opts(EXPENSE_LABEL), value: (r) => (isExp(r) ? r.x.category : "") }, readOnly: (r) => !isExp(r), save: (_r, v) => (str(v) ? { category: v } : null) },
      { key: "paidBy", label: "Paid by", width: 120, text: (r) => { const u = isExp(r) ? (isOwedBill(r.x) ? undefined : r.x.userId) : pay(r).paidBy; return u ? p.personName(u) : ""; } },
      amountCol<OutRow>(),
      { key: "status", label: "Status", width: 110, text: (r) => r.line.status, sort: (r) => (r.line.markPaid ? 0 : 1),
        render: (r) => <span className={statusClass(r.line.status)}>{r.line.status}{r.line.markPaid && !p.closed ? " ›" : ""}</span>,
        link: (r) => { const t = r.line.markPaid; return t && !p.closed ? { onOpen: () => p.onMarkPaid(t) } : null; } },
      { key: "back", label: "Paid back", width: 200, text: (r) => (isExp(r) ? paidBack(r.x, p.personName) : "") },
      projectCol<OutRow>(p),
      { key: "notes", label: "Notes", width: 240, text: (r) => notesOf(r.x), edit: { kind: "text", value: (r) => notesOf(r.x) }, readOnly: (r) => !isExp(r), save: (_r, v) => ({ notes: str(v) || null }) },
      { key: "receipt", label: "Receipt", width: 90, text: (r) => (isExp(r) && r.x.receipt ? "Receipt" : ""), link: (r) => (isExp(r) && r.x.receipt ? { href: r.x.receipt.url, external: true } : null) },
    ];
  }, [p.personName, p.projectChoices, p.projectOf, p.closed, p.onMarkPaid]); // eslint-disable-line react-hooks/exhaustive-deps
  return <LedgerSheet label="Money out" testid="money-out-sheet" cols={cols} {...p} />;
}

/** What happened to a member's pay-back, as the cards say it. */
function paidBack(x: Expense, name: (uid: string) => string): string {
  if (isOwedBill(x) || x.payBack === false) return "";
  if (x.paidBackAt) return `${x.paidBackBy ? name(x.paidBackBy) : "Paid"} · ${fmtDate(x.paidBackAt)}`;
  return "Owed back";
}

function LedgerSheet<R extends Row>(p: Common & { label: string; testid: string; cols: Col<R>[]; rows: readonly R[] }) {
  const router = useArtistRouter();
  const href = useHref();
  const zone = useZone();
  const today = todayStr(zone);

  // Nothing edits on a closed project or on a line the server won't change (an expense already paid back).
  const cols = useMemo(() => p.cols.map((c): Col<R> => (c.edit ? { ...c, readOnly: (r: R) => p.closed || !r.line.editable || !!c.readOnly?.(r) } : c)), [p.cols, p.closed]);

  // ---------- the address: ?sort= (no sort = newest first) ----------
  const keys = useMemo(() => cols.map((c) => c.key), [cols]);
  const [sort, setSortState] = useState<SheetSort | null>(() => readSort(new URLSearchParams(typeof window === "undefined" ? "" : window.location.search), keys));
  const [settleKey, setSettleKey] = useState(0);
  const setSort = (s: SheetSort | null) => {
    setSortState(s);
    const t = writeSort(new URLSearchParams(window.location.search), s).toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${t ? `?${t}` : ""}`);
    setSettleKey((n) => n + 1);
  };
  const byKey = useMemo(() => new Map(cols.map((c) => [c.key, c])), [cols]);
  const sortValue = (r: R, key: string): SortValue => { const c = byKey.get(key); return c?.sort ? c.sort(r) : c?.text(r) ?? ""; };
  const shown = useMemo(() => sortRows(p.rows, sort ?? { key: "date", dir: "desc" }, sortValue, (key) => (byKey.get(key)?.sort ? "value" : "text"), (r) => r.line.key),
    [p.rows, sort, byKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const items: SheetItem[] = useMemo(() => shown.map((r) => ({ type: "row" as const, id: r.id })), [shown]);
  const byId = useMemo(() => new Map(p.rows.map((r) => [r.id, r])), [p.rows]);

  // ---------- saving ----------
  const [cells, setCells] = useState<Map<string, { status: CellState; error?: string }>>(new Map());
  const k = (id: string, col: string) => `${id}\u0000${col}`;
  const setCell = (key: string, v: { status: CellState; error?: string } | null) => setCells((m) => { const n = new Map(m); if (v) n.set(key, v); else n.delete(key); return n; });
  const undoStack = useRef<string[]>([]);
  const retry = useRef(new Map<string, () => void>());
  const commit = (r: R, key: string, v: EditValue) => {
    const c = byKey.get(key);
    if (!c?.save || !c.edit || p.closed || !r.line.editable || c.readOnly?.(r)) return;
    const cur = c.edit.value(r);
    if ((typeof v === "string" ? v.trim() : v ?? "") === (Array.isArray(cur) ? cur.join(",") : cur)) return;
    const patch = c.save(r, v);
    if (!patch) { setCell(k(r.id, key), { status: "failed", error: key === "amount" ? "needs a dollar amount" : "can't be blank" }); return; }
    const cellKey = k(r.id, key);
    const go = async () => {
      setCell(cellKey, { status: "saving" });
      try {
        const out = await runCommandFull(UPDATE_COMMAND[r.line.kind], { id: r.line.id, patch });
        if (out.runId) undoStack.current.push(out.runId);
        setCell(cellKey, { status: "saved" });
        toast({ key: `money-sheet:${cellKey}`, text: `Saved ${c.label} · ${r.line.title}`, undoRunId: out.runId, ms: UNDO_MS });
        setTimeout(() => setCells((m) => { if (m.get(cellKey)?.status !== "saved") return m; const n = new Map(m); n.delete(cellKey); return n; }), 1500);
      } catch (e) {
        setCell(cellKey, { status: "failed", error: e instanceof CommandError || e instanceof Error ? e.message : "error" });
      }
    };
    retry.current.set(cellKey, () => void go());
    void go();
  };
  const undo = async () => {
    const runId = undoStack.current.pop();
    if (!runId) { toast({ key: "money-sheet:undo", text: "Nothing to undo on this page", ms: 4000 }); return; }
    try {
      const r = await runCommand<{ reverted: unknown[] }>("history.undoRun", { runId });
      toast({ key: "money-sheet:undo", text: r.reverted.length ? "Undone" : "Not undone: it was changed again since.", ms: 5000 });
    } catch (e) {
      toast({ key: "money-sheet:undo", text: `Couldn't undo: ${e instanceof Error ? e.message : "error"}`, ms: 6000 });
    }
  };
  const cellNote = (id: string, col: string): ReactNode => {
    const c = cells.get(k(id, col));
    return c?.status === "failed" ? <span className="sheet-bar-note bad" data-testid="cell-failed">Not saved: {c.error}.</span> : null;
  };
  const navigate = (to: string, newTab: boolean) => { if (newTab) window.open(href(to), "_blank", "noreferrer"); else router.push(to); };

  const [picked, setPicked] = useState<string[]>([]);
  const pickedTotal = p.rows.filter((r) => picked.includes(r.id)).reduce((n, r) => n + r.line.amount, 0);
  const total = p.rows.reduce((n, r) => n + r.line.amount, 0);
  const sign = p.rows[0]?.line.sign ?? 1;

  return (
    <div className="grid min-w-0 gap-2" data-testid={p.testid}>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="s" data-testid={`${p.testid}-count`}>{p.rows.length} {p.rows.length === 1 ? "line" : "lines"}</span>
        <span className="ml-auto font-mono" data-testid={`${p.testid}-total`}>
          {picked.length > 1 && <span className="s">{picked.length} picked: {formatCents(pickedTotal)} · </span>}
          Total <b>{sign > 0 ? "" : "−"}{formatCents(total)}</b>
        </span>
      </div>
      <Sheet<R> label={p.label} cols={cols} items={items} rows={byId} rowName={(r) => r.line.title || r.line.meta} renderBand={() => null} dense
        sort={sort} onSort={(key) => setSort(nextSort(sort, key))} picked={picked} onPicked={setPicked}
        cellState={(id, col) => cells.get(k(id, col))?.status} cellNote={cellNote} onCommit={commit} onRetry={(r, key) => retry.current.get(k(r.id, key))?.()} onUndo={() => void undo()}
        onNavigate={navigate} settleKey={settleKey} parseDate={(t) => parseCellDate(t, { zone })} today={today}
        empty={<div className="empty"><span>{p.label === "Money in" ? "Nothing has come in yet." : "Nothing has gone out yet."}</span></div>} />
    </div>
  );
}

