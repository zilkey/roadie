"use client";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useArtistRouter, useHref, useZone } from "@/lib/artist";
import { todayStr } from "@/lib/booking";
import { runCommand, runCommandFull, CommandError } from "@/lib/commands";
import { toast, UNDO_MS } from "@/components/Toasts";
import { CATEGORY_LABEL, EXPENSE_LABEL, INCOME_LABEL, METHOD_LABEL, PAYOUT_KIND_LABEL, formatCents, isOwedBill, owesBack, parseDollars } from "@/lib/money";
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
 * expenses.update, payouts.update) or its own command (Status, Paid back, Landed with) with an Undo toast; a still-owed bill or
 * payout's Status opens Mark paid. Money out tints every line we still owe and adds a We owe column. Nothing on a closed project
 * edits, and an expense already paid back only edits its Paid back.
 */
export type InRow = { id: string; line: LedgerLine; x: Income };
export type OutRow = { id: string; line: LedgerLine; x: Expense | Payout };
type Row = InRow | OutRow;
type Col<R> = GridColumn<R> & {
  sort?(r: R): SortValue; num?: boolean;
  /** The update command's patch for a new value; null = can't save that. */
  save?(r: R, v: EditValue): Record<string, unknown> | null | undefined;
  /** A cell that runs its own command instead (Status, Paid back, Landed with); undefined = nothing to do. */
  run?(r: R, v: EditValue): { cmd: string; input: Record<string, unknown>; label?: string } | null | undefined;
  /** Edits even on a line the update command refuses (Paid back on an expense already paid back). */
  anyLine?: boolean;
};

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
const showCol = <R extends Row>(p: Common): Col<R> => ({
  key: "show", label: "Show", width: 220,
  text: (r) => { const s = r.line.showId ? p.showOf(r.line.showId) : undefined; return s ? `${fmtShort(s.date)} · ${s.name}` : ""; },
  sort: (r) => (r.line.showId ? p.showOf(r.line.showId)?.date ?? "" : ""),
  link: (r) => (r.line.showId ? { href: `/shows/${r.line.showId}` } : null),
});
const fmtShort = (d: string) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" }) : "");
const notesOf = (x: Income | Expense | Payout) => ("notes" in x ? x.notes ?? "" : "");

interface Common {
  /** A show's name and date, for the Show column. */
  showOf(id: string): { name: string; date: string } | undefined;
  /** The band's admins [uid, name]: whose account money landed in or left from. */
  admins: [string, string][];
  /** Everyone who can have paid for an expense [uid, name]. */
  people: [string, string][];
  today: string;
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
    { key: "from", label: "From", width: 220, clearable: false, text: (r) => r.x.from, sort: (r) => r.x.from, edit: { kind: "text", value: (r) => r.x.from },
      save: (_r, v) => (str(v) ? { from: str(v) } : null) },
    showCol<InRow>(p),
    { key: "category", label: "Category", width: 120, clearable: false, text: (r) => INCOME_LABEL[r.x.category] ?? r.x.category, edit: { kind: "pick", options: opts(INCOME_LABEL), value: (r) => r.x.category }, save: (_r, v) => (str(v) ? { category: v } : null) },
    amountCol<InRow>(),
    { key: "status", label: "Status", width: 110, clearable: false, text: (r) => r.line.status, render: (r) => <span className={statusClass(r.line.status)}>{r.line.status}</span>, sort: (r) => (r.x.receivedAt ? 1 : 0),
      edit: { kind: "pick", options: [["received", "Received"], ["owed", "Owed to us"]], value: (r) => (r.x.receivedAt ? "received" : "owed") },
      run: (r, v) => (v === "received" ? { cmd: "income.setReceived", input: { id: r.x.id, receivedAt: p.today }, label: "Received" } : v === "owed" ? { cmd: "income.update", input: { id: r.x.id, patch: { receivedAt: null } }, label: "Owed to us" } : null) },
    { key: "received", label: "Received", width: 112, text: (r) => fmtDate(r.x.receivedAt), sort: (r) => r.x.receivedAt, edit: { kind: "date", value: (r) => r.x.receivedAt ?? "" }, save: (_r, v) => ({ receivedAt: typeof v === "string" && v ? v : null }) },
    { key: "method", label: "Method", width: 96, text: (r) => (r.x.method ? METHOD_LABEL[r.x.method] ?? r.x.method : ""), edit: { kind: "pick", options: opts(METHOD_LABEL), value: (r) => r.x.method ?? "" }, save: (_r, v) => ({ method: str(v) || null }) },
    { key: "landed", label: "Landed with", width: 120, text: (r) => (r.x.receivedBy ? p.personName(r.x.receivedBy) : ""),
      edit: { kind: "pick", options: p.admins, value: (r) => r.x.receivedBy ?? "" }, run: (r, v) => ({ cmd: "income.assign", input: { id: r.x.id, receivedBy: str(v) || null } }) },
    projectCol<InRow>(p),
    { key: "notes", label: "Notes", width: 260, text: (r) => notesOf(r.x), edit: { kind: "text", value: (r) => notesOf(r.x) }, save: (_r, v) => ({ notes: str(v) || null }) },
  ], [p.personName, p.projectChoices, p.projectOf, p.showOf, p.admins, p.today]); // eslint-disable-line react-hooks/exhaustive-deps
  return <LedgerSheet label="Money in" testid="money-in-sheet" cols={cols} {...p} />;
}

export function MoneyOutSheet(p: Common & { rows: readonly OutRow[] }) {
  const cols = useMemo((): Col<OutRow>[] => {
    const isExp = (r: OutRow): r is OutRow & { x: Expense } => r.line.kind === "expense";
    const pay = (r: OutRow) => r.x as Payout;
    const owing = (r: OutRow) => oweOf(r, p.personName);
    return [
      { key: "date", label: "Date", width: 112, clearable: false, text: (r) => fmtDate(r.line.date), sort: (r) => r.line.date, edit: { kind: "date", value: (r) => r.line.date },
        save: (r, v) => (typeof v === "string" && v ? (isExp(r) ? { date: v } : pay(r).paidAt ? { paidAt: v } : { dueDate: v }) : null) },
      { key: "what", label: "What", width: 240, text: (r) => (isExp(r) ? r.x.what : pay(r).what ?? ""), sort: (r) => (isExp(r) ? r.x.what : pay(r).what ?? ""),
        edit: { kind: "text", value: (r) => (isExp(r) ? r.x.what : pay(r).what ?? "") }, clearable: true, detail: (r) => notesOf(r.x),
        save: (r, v) => (isExp(r) ? (str(v) ? { what: str(v) } : null) : { what: str(v) || null }) },
      { key: "owe", label: "We owe", width: 170, sort: (r) => owing(r)?.amount ?? 0,
        text: (r) => { const o = owing(r); return o ? `${formatCents(o.amount)} to ${o.who}` : ""; },
        render: (r) => { const o = owing(r); return o ? <span className="owe-cell"><span>{o.who}</span><b>{formatCents(o.amount)}</b></span> : ""; } },
      amountCol<OutRow>(),
      { key: "status", label: "Status", width: 110, text: (r) => r.line.status, sort: (r) => (r.line.markPaid ? 0 : 1),
        render: (r) => <span className={statusClass(r.line.status)}>{r.line.status}{r.line.markPaid && !p.closed ? " ›" : ""}</span>,
        link: (r) => { const t = r.line.markPaid; return t && !p.closed ? { onOpen: () => p.onMarkPaid(t) } : null; } },
      { key: "back", label: "Paid back", width: 190, anyLine: true, clearable: false, sort: (r) => (isExp(r) ? backState(r.x) ?? "" : ""),
        text: (r) => (isExp(r) ? paidBack(r.x, p.personName) : ""),
        render: (r) => { if (!isExp(r)) return ""; const st = backState(r.x); return st === "owed" ? <span className="chip a">Owed back</span> : paidBack(r.x, p.personName); },
        edit: { kind: "pick", options: [["owed", "Owed back"], ["paid", "Paid back"], ["no", "Not paid back"]], value: (r) => (isExp(r) ? backState(r.x) ?? "" : "") },
        readOnly: (r) => !isExp(r) || !backState(r.x),
        run: (r, v) => {
          if (!isExp(r)) return null;
          const st = backState(r.x);
          if (v === "paid") return { cmd: "expenses.setPaidBack", input: { id: r.x.id, paid: true }, label: "Paid back" };
          if (v === "owed") return st === "paid" ? { cmd: "expenses.setPaidBack", input: { id: r.x.id, paid: false }, label: "Owed back" } : { cmd: "expenses.update", input: { id: r.x.id, patch: { payBack: true } }, label: "Owed back" };
          if (v === "no") return st === "paid" ? null : { cmd: "expenses.update", input: { id: r.x.id, patch: { payBack: false } }, label: "Not paid back" };
          return null;
        } },
      { key: "to", label: "To", width: 160, text: (r) => (isExp(r) ? r.x.to?.name ?? "" : pay(r).to.name ?? "") },
      { key: "type", label: "Type", width: 130, text: (r) => (isExp(r) ? (isOwedBill(r.x) ? "Bill" : "Expense") : PAYOUT_KIND_LABEL[pay(r).kind] ?? pay(r).kind) },
      { key: "category", label: "Category", width: 110, clearable: false, text: (r) => (isExp(r) ? EXPENSE_LABEL[r.x.category] ?? r.x.category : CATEGORY_LABEL.payout),
        edit: { kind: "pick", options: opts(EXPENSE_LABEL), value: (r) => (isExp(r) ? r.x.category : "") }, readOnly: (r) => !isExp(r), save: (_r, v) => (str(v) ? { category: v } : null) },
      { key: "paidBy", label: "Paid by", width: 120, clearable: false, text: (r) => { const u = isExp(r) ? (isOwedBill(r.x) ? undefined : r.x.userId) : pay(r).paidBy; return u ? p.personName(u) : ""; },
        edit: { kind: "pick", options: p.people, value: (r) => (isExp(r) ? r.x.userId : pay(r).paidBy ?? "") },
        readOnly: (r) => (isExp(r) ? isOwedBill(r.x) : !pay(r).paidAt),
        save: (r, v) => (str(v) ? (isExp(r) ? { userId: v } : { paidBy: v }) : null) },
      showCol<OutRow>(p),
      projectCol<OutRow>(p),
      { key: "notes", label: "Notes", width: 240, text: (r) => notesOf(r.x), edit: { kind: "text", value: (r) => notesOf(r.x) }, readOnly: (r) => !isExp(r), save: (_r, v) => ({ notes: str(v) || null }) },
      { key: "receipt", label: "Receipt", width: 90, text: (r) => (isExp(r) && r.x.receipt ? "Receipt" : ""), link: (r) => (isExp(r) && r.x.receipt ? { href: r.x.receipt.url, external: true } : null) },
    ];
  }, [p.personName, p.projectChoices, p.projectOf, p.closed, p.onMarkPaid, p.showOf, p.people]); // eslint-disable-line react-hooks/exhaustive-deps
  return <LedgerSheet label="Money out" testid="money-out-sheet" cols={cols} {...p} owe={(r) => oweOf(r as OutRow, p.personName)?.amount ?? 0} />;
}

/** What we still owe on a Money out line, and to whom: an unpaid bill or payout, or a member waiting to be paid back. */
export function oweOf(r: OutRow, name: (uid: string) => string): { amount: number; who: string } | null {
  if (r.line.kind === "payout") { const x = r.x as Payout; return x.paidAt ? null : { amount: x.amount, who: x.to.name ?? "Someone" }; }
  const x = r.x as Expense;
  if (isOwedBill(x)) return { amount: x.amount, who: x.to?.name ?? "Someone" };
  return owesBack(x) ? { amount: x.amount, who: name(x.userId) } : null;
}
/** Where a member's pay-back stands: owed, paid, or not being paid back (their own money); undefined for a bill. */
function backState(x: Expense): "owed" | "paid" | "no" | undefined {
  if (isOwedBill(x)) return undefined;
  return x.paidBackAt ? "paid" : x.payBack === false ? "no" : "owed";
}
/** What happened to a member's pay-back, as the cards say it. */
function paidBack(x: Expense, name: (uid: string) => string): string {
  if (isOwedBill(x)) return "";
  if (x.payBack === false) return "Not paid back";
  if (x.paidBackAt) return `${x.paidBackBy ? name(x.paidBackBy) : "Paid"} · ${fmtDate(x.paidBackAt)}`;
  return "Owed back";
}

function LedgerSheet<R extends Row>(p: Common & { label: string; testid: string; cols: Col<R>[]; rows: readonly R[]; /** Money out: what we still owe on a line (tints it, and the We owe filter). */ owe?(r: R): number }) {
  const router = useArtistRouter();
  const href = useHref();
  const zone = useZone();
  const today = todayStr(zone);

  // Nothing edits on a closed project or on a line the server won't change (an expense already paid back).
  const cols = useMemo(() => p.cols.map((c): Col<R> => (c.edit ? { ...c, readOnly: (r: R) => p.closed || (!c.anyLine && !r.line.editable) || !!c.readOnly?.(r) } : c)), [p.cols, p.closed]);
  const [onlyOwe, setOnlyOwe] = useState(false);
  const rowsShown = useMemo(() => (onlyOwe && p.owe ? p.rows.filter((r) => p.owe!(r) > 0) : p.rows), [p.rows, onlyOwe, p.owe]);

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
  const shown = useMemo(() => sortRows(rowsShown, sort ?? { key: "date", dir: "desc" }, sortValue, (key) => (byKey.get(key)?.sort ? "value" : "text"), (r) => r.line.key),
    [rowsShown, sort, byKey]); // eslint-disable-line react-hooks/exhaustive-deps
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
    if (!c?.edit || (!c.save && !c.run) || c.readOnly?.(r)) return;
    const cur = c.edit.value(r);
    if ((typeof v === "string" ? v.trim() : v ?? "") === (Array.isArray(cur) ? cur.join(",") : cur)) return;
    const job: { cmd: string; input: Record<string, unknown>; label?: string } | null | undefined = c.run ? c.run(r, v) : (() => { const patch = c.save!(r, v); return patch ? { cmd: UPDATE_COMMAND[r.line.kind], input: { id: r.line.id, patch } } : null; })();
    const cellKey = k(r.id, key);
    if (!job) { setCell(cellKey, { status: "failed", error: key === "amount" ? "needs a dollar amount" : c.run ? "can't change that here" : "can't be blank" }); return; }
    const go = async () => {
      setCell(cellKey, { status: "saving" });
      try {
        const out = await runCommandFull(job.cmd, job.input);
        if (out.runId) undoStack.current.push(out.runId);
        setCell(cellKey, { status: "saved" });
        toast({ key: `money-sheet:${cellKey}`, text: `${job.label ?? `Saved ${c.label}`} · ${r.line.title}`, undoRunId: out.runId, ms: UNDO_MS });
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
  const total = rowsShown.reduce((n, r) => n + r.line.amount, 0);
  const oweTotal = p.owe ? p.rows.reduce((n, r) => n + p.owe!(r), 0) : 0;
  const sign = p.rows[0]?.line.sign ?? 1;

  return (
    <div className="grid min-w-0 gap-2" data-testid={p.testid}>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="s" data-testid={`${p.testid}-count`}>{rowsShown.length} {rowsShown.length === 1 ? "line" : "lines"}</span>
        {p.owe && (oweTotal > 0 || onlyOwe) && <button type="button" className={`chip lg ${onlyOwe ? "a" : "y"}`} aria-pressed={onlyOwe} onClick={() => { setOnlyOwe(!onlyOwe); setSettleKey((n) => n + 1); }} data-testid="only-owe">
          We owe {formatCents(oweTotal)}{onlyOwe ? " · showing only these ×" : " · show only these"}
        </button>}
        <span className="ml-auto font-mono" data-testid={`${p.testid}-total`}>
          {picked.length > 1 && <span className="s">{picked.length} picked: {formatCents(pickedTotal)} · </span>}
          Total <b>{sign > 0 ? "" : "−"}{formatCents(total)}</b>
        </span>
      </div>
      <Sheet<R> label={p.label} cols={cols} tone={p.owe ? (r) => (p.owe!(r) > 0 ? "owe" : undefined) : undefined} items={items} rows={byId} rowName={(r) => r.line.title || r.line.meta} renderBand={() => null} dense
        sort={sort} onSort={(key) => setSort(nextSort(sort, key))} picked={picked} onPicked={setPicked}
        cellState={(id, col) => cells.get(k(id, col))?.status} cellNote={cellNote} onCommit={commit} onRetry={(r, key) => retry.current.get(k(r.id, key))?.()} onUndo={() => void undo()}
        onNavigate={navigate} settleKey={settleKey} parseDate={(t) => parseCellDate(t, { zone })} today={today}
        empty={<div className="empty"><span>{onlyOwe ? "We don't owe anything here." : p.label === "Money in" ? "Nothing has come in yet." : "Nothing has gone out yet."}</span></div>} />
    </div>
  );
}

