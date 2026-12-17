"use client";
import Link, { useArtist } from "@/lib/artist";
import { useEffect, useState } from "react";
import { useProfile } from "@/lib/auth";
import { useCollection, type Row } from "@/lib/firestore-hooks";
import { ButtonLink, DataTable, Drawer, ErrorBox, PageHeader, PlusIcon, Select, StatusBadge, useCommand, useUndo, type DataColumn, TextArea, TextInput } from "@/components/ui";
import { WelcomeEmpty } from "@/components/WelcomeEmpty";
import { CATEGORY_LABEL, defaultProject, fileableProjects, formatCents, memberProjectsOf, owesBack, parseDollars, PAYOUT_KIND_LABEL, projectOf, sumExpenses } from "@/lib/money";
import { showName as nameOfShow } from "@/lib/shows";
import { expenseCategory, type Expense, type Payout, type Project, type Show } from "@/schema";
import { date } from "@/lib/format";

const shortDate = (d: string) => date(d);

/** One line of the table: an expense of theirs, or a paid payout to them (never a reimbursement). */
interface Line {
  key: string; id: string; kind: "expense" | "payout"; date: string; what: string; category: string; show: string; project: string; amount: number;
  status: string; tone: "owed" | "good" | "neutral"; expense?: Row<Expense>;
}
type SortKey = "date" | "what" | "amount";
const SORTS: [SortKey, string][] = [["date", "Date"], ["what", "What"], ["amount", "Amount"]];

/** Members: what the band owes them, and one table of their expenses and what they've been paid. Rules allow only their own rows. */
export function MyMoney() {
  const p = useProfile();
  const { musicianId, doc: artistDoc } = useArtist();
  const expenses = useCollection<Expense>("expenses", { where: [["userId", "==", p.uid]] });
  const shows = useCollection<Show>("shows");
  const projects = useCollection<Project>("projects");
  // A member may list payouts only with a where on `to`: one query for payouts to their user, one for payouts to their musician.
  const toUser = useCollection<Payout>("payouts", { where: [["to.userId", "==", p.uid]] });
  const toMusician = useCollection<Payout>("payouts", { where: [["to.musicianId", "==", musicianId ?? ""]], skip: !musicianId });
  const [sort, setSort] = useState<{ by: SortKey; dir: 1 | -1 }>({ by: "date", dir: -1 });
  const [openId, setOpenId] = useState<string | null>(null);
  const mine = expenses.rows ?? [];
  const owed = mine.filter(owesBack);
  // Only PAID payouts show here, and a reimbursement is never a row (its expenses say "Paid back"). An unpaid payout is the band's bookkeeping.
  const seen = new Set<string>();
  const paid = [...(toUser.rows ?? []), ...(toMusician.rows ?? [])]
    .filter((x) => !!x.paidAt && x.kind !== "reimbursement" && !seen.has(x.id) && !!seen.add(x.id));
  const defaultId = defaultProject(projects.rows ?? [])?.id;
  const projectName = (id?: string) => projects.rows?.find((pr) => pr.id === id)?.name ?? "";
  const showName = (id?: string) => { const s = shows.rows?.find((s) => s.id === id); return s ? nameOfShow(s) : ""; };
  // A member picks only from the projects an admin lets them file to (plus the one the expense is already on).
  const pickable = fileableProjects(projects.rows ?? [], memberProjectsOf(artistDoc?.expenseProjects, p.uid));
  const optionsFor = (x: Expense) => [...pickable, ...(projects.rows ?? []).filter((pr) => pr.id === x.projectId && !pickable.some((o) => o.id === pr.id))];

  const lines: Line[] = [
    ...mine.map((x): Line => ({
      key: `e:${x.id}`, id: x.id, kind: "expense", date: x.date, what: x.what, category: CATEGORY_LABEL[x.category] ?? x.category, show: showName(x.showId),
      project: projectName(projectOf(x, defaultId)), amount: x.amount, expense: x,
      ...(x.payBack === false ? { status: "Your own money", tone: "neutral" as const } : x.paidBackAt ? { status: `Paid back ${shortDate(x.paidBackAt)}`, tone: "good" as const } : { status: "Owed to you", tone: "owed" as const }),
    })),
    ...paid.map((x): Line => ({
      key: `p:${x.id}`, id: x.id, kind: "payout", date: x.paidAt!, what: x.what || PAYOUT_KIND_LABEL[x.kind] || x.kind, category: PAYOUT_KIND_LABEL[x.kind] ?? x.kind,
      show: showName(x.showId), project: projectName(x.projectId), amount: x.amount, status: `Paid ${shortDate(x.paidAt!)}`, tone: "good",
    })),
  ].sort((a, b) => {
    const c = sort.by === "amount" ? a.amount - b.amount : sort.by === "what" ? a.what.localeCompare(b.what) : a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
    return (c || (a.key < b.key ? -1 : 1)) * sort.dir;
  });
  // The Project column shows when it says something: rows on more than one project, or on one that isn't the band's default.
  const defaultName = projectName(defaultId);
  const named = new Set(lines.map((l) => l.project).filter(Boolean));
  const showProject = named.size > 1 || (named.size === 1 && !named.has(defaultName));

  // Nothing to show until their expenses and payouts are in: the owed count must never read 0 while loading.
  if (expenses.rows === null || toUser.rows === null) return null;
  // Nothing of theirs yet: a welcome card with no hide button, since Money is how they get paid back.
  if (mine.length === 0 && paid.length === 0) {
    return (
      <WelcomeEmpty section="money" variant={0} hideable={false} title="Welcome to your money page!"
        body="Anything you spend for the band, like gas, strings or a rental, goes here so you get paid back."
        actions={<ButtonLink href="/money/expense" variant="primary" icon={<PlusIcon />} testid="add-expense-link">New expense</ButtonLink>} />
    );
  }
  const clickSort = (by: SortKey) => setSort((s) => s.by === by ? { by, dir: (-s.dir) as 1 | -1 } : { by, dir: by === "what" ? 1 : -1 });
  const total = formatCents(sumExpenses(owed));
  const count = `${owed.length} ${owed.length === 1 ? "expense" : "expenses"}`;
  const open = (l: Line) => l.kind === "expense" && !l.expense!.paidBackAt ? setOpenId(l.id) : undefined;
  const editable = (l: Line) => l.kind === "expense" && !l.expense!.paidBackAt;
  const editing = mine.find((x) => x.id === openId && !x.paidBackAt);
  const columns: DataColumn<Line>[] = [
    { key: "date", header: "Date", priority: 1, className: "nw", sort: { dir: sort.by === "date" ? (sort.dir === 1 ? "asc" : "desc") : null, onSort: () => clickSort("date"), testid: "my-money-sort-date" }, cell: (l) => shortDate(l.date) },
    { key: "what", header: "What", priority: "title", sort: { dir: sort.by === "what" ? (sort.dir === 1 ? "asc" : "desc") : null, onSort: () => clickSort("what"), testid: "my-money-sort-what" },
      cell: (l) => <><b>{l.what}</b>{l.expense?.notes && <><br /><span className="s" data-testid={`expense-notes-${l.id}`}>{l.expense.notes}</span></>}</> },
    { key: "category", header: "Category", priority: "detail", cell: (l) => l.category },
    { key: "show", header: "Show", priority: "detail", cell: (l) => l.show },
    ...(showProject ? [{ key: "project", header: "Project", priority: "detail", cell: (l: Line) => l.project } as DataColumn<Line>] : []),
    { key: "amount", header: "Amount", align: "end", priority: 2, sort: { dir: sort.by === "amount" ? (sort.dir === 1 ? "asc" : "desc") : null, onSort: () => clickSort("amount"), testid: "my-money-sort-amount" }, cell: (l) => formatCents(l.amount) },
    { key: "status", header: "Status", priority: "status", cell: (l) => <StatusBadge status={l.tone === "owed" ? "owed" : l.tone === "good" ? "paid" : "current"} label={l.status} testid={`my-money-status-${l.id}`} /> },
  ];

  return (
    <div className="grid gap-6" data-testid="my-money">
      <PageHeader title="My money" primary={<ButtonLink href="/money/expense" variant="primary" icon={<PlusIcon />} testid="add-expense-link">New expense</ButtonLink>} />

      <div className="card admin" data-testid="my-money-total">
        <span className="lbl">The band owes you</span>
        <b className="tabular-nums text-xl" data-testid="my-money-total-amount">{total}</b>
        <span className="s" data-testid="my-money-total-count">{count}</span>
      </div>
      {/* Phones have no sortable headings: a Sort select instead. */}
      <div className="my-money-list">
        <Select label="Sort" value={`${sort.by}:${sort.dir}`} testid="my-money-sort"
          options={SORTS.flatMap(([k, l]) => [[`${k}:-1`, `${l} ${k === "what" ? "Z–A" : "high to low"}`], [`${k}:1`, `${l} ${k === "what" ? "A–Z" : "low to high"}`]] as [string, string][]).map(([v, l]) => [v, k2l(v, l)] as [string, string])}
          onChange={(v) => { const [by, dir] = v.split(":"); setSort({ by: by as SortKey, dir: Number(dir) as 1 | -1 }); }} />
      </div>

      <DataTable<Line> label="Your expenses and payments" testid="my-money-table" rows={lines} columns={columns} rowKey={(l) => l.key} rowTestid={(l) => `my-money-row-${l.id}`}
        card={(l) => (<>
          <div className="flex justify-between gap-2"><b>{l.what}</b><span className="num">{formatCents(l.amount)}</span></div>
          <span className="s">{[shortDate(l.date), l.category, l.show, l.project].filter(Boolean).join(" · ")}</span>
          <span><StatusBadge status={l.tone === "owed" ? "owed" : l.tone === "good" ? "paid" : "current"} label={l.status} testid={`my-money-status-${l.id}`} /></span>
        </>)} onRowClick={(l) => { if (editable(l)) open(l); }} />
      <span className="s">You can edit or remove an expense until it's been paid back. After that, ask an admin to fix mistakes.</span>

      {editing && (
        <Drawer open onClose={() => setOpenId(null)} title="Edit expense" testid="expense-editor" header={<b>Edit expense</b>}>
          <ExpenseEditor key={editing.id} x={editing} projects={optionsFor(editing)} defaultId={defaultId} onClose={() => setOpenId(null)} />
        </Drawer>
      )}
    </div>
  );
}

const k2l = (v: string, l: string) => (v.startsWith("date") ? l.replace("high to low", "newest first").replace("low to high", "oldest first") : l);

/** The autosaving editor for an expense that hasn't been paid back: every field saves on blur/change; Done just closes. */
function ExpenseEditor({ x, projects, defaultId, onClose }: { x: Row<Expense>; projects: Project[]; defaultId?: string; onClose(): void }) {
  const { call, error } = useCommand();
  const undo = useUndo();
  const [what, setWhat] = useState(x.what);
  const [amount, setAmount] = useState((x.amount / 100).toFixed(2));
  const [notes, setNotes] = useState(x.notes ?? "");
  const [date, setDate] = useState(x.date);
  useEffect(() => setWhat(x.what), [x.what]);
  const patch = (p: Record<string, unknown>) => void call("expenses.update", { id: x.id, patch: p });
  return (
    <div className="grid gap-3">
      <label className="grid gap-1"><span className="lbl">What</span>
        <TextInput value={what} onChange={(e) => setWhat(e.target.value)} data-testid="expense-edit-what"
          onBlur={() => { if (what.trim() && what.trim() !== x.what) patch({ what: what.trim() }); else setWhat(x.what); }} /></label>
      <label className="grid gap-1"><span className="lbl">Amount</span>
        <TextInput className="tabular-nums" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="expense-edit-amount"
          onBlur={() => { const c = parseDollars(amount); if (c && c !== x.amount) patch({ amount: c }); else setAmount((x.amount / 100).toFixed(2)); }} /></label>
      <label className="grid gap-1"><span className="lbl">Category</span>
        <Select value={x.category} testid="expense-edit-category" options={expenseCategory.options.map((c) => [c, CATEGORY_LABEL[c] ?? c] as [string, string])}
          onChange={(v) => patch({ category: v })} /></label>
      <label className="grid gap-1"><span className="lbl">Date</span>
        <TextInput type="date" value={date} onChange={(e) => { setDate(e.target.value); if (e.target.value) patch({ date: e.target.value }); }} data-testid="expense-edit-date" /></label>
      <label className="grid gap-1"><span className="lbl">Notes</span>
        <TextArea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="expense-edit-notes"
          onBlur={() => { if (notes.trim() !== (x.notes ?? "")) patch({ notes: notes.trim() || null }); }} /></label>
      {projects.length > 1 && (
        <label className="grid gap-1"><span className="lbl">Project</span>
          <Select value={x.projectId ?? defaultId ?? ""} testid="expense-edit-project" options={projects.map((pr) => [pr.id, pr.name] as [string, string])}
            onChange={(v) => patch({ projectId: v })} /></label>
      )}
      <ErrorBox error={error ?? undo.error} />
      <div className="flex justify-between gap-2">
        <button type="button" className="btn ghost sm" data-testid="expense-edit-remove"
          onClick={async () => { if (await undo.run("expenses.remove", { id: x.id }, { done: `Removed ${x.what}` })) onClose(); }}>Remove</button>
        <button type="button" className="btn acc sm" data-testid="expense-edit-done" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}
