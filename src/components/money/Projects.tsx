"use client";
import { useState } from "react";
import Link, { useArtist, useZone } from "@/lib/artist";
import { useProfile } from "@/lib/auth";
import { Button, DataTable, Drawer, EmptyState, ErrorBox, Select, StatusBadge, useCommand, type DataColumn, TextInput } from "@/components/ui";
import { useCollection } from "@/lib/firestore-hooks";
import { PROJECT_KIND_LABEL, canFileTo, defaultProject, formatCents, memberProjectsOf, incomeSoFar, projectTotals } from "@/lib/money";
import { todayStr } from "@/lib/booking";
import type { Release, Expense, Income, Payout, Project } from "@/schema";

const KINDS = Object.entries(PROJECT_KIND_LABEL) as [Project["kind"], string][];

/**
 * The projects list. Admins see the money columns; members see names and kinds. The Projects page keeps the New project
 * button on its title line and passes `adding`; without it (the Money overview's tab) the list shows its own button.
 */
export function Projects({ admin, adding, onDoneAdding }: { admin: boolean; adding?: boolean; onDoneAdding?(): void }) {
  const [ownAdding, setOwnAdding] = useState(false);
  const isAdding = adding ?? ownAdding;
  const done = onDoneAdding ?? (() => setOwnAdding(false));
  const projects = useCollection<Project>("projects");
  const income = useCollection<Income>("income", { skip: !admin });
  const expenses = useCollection<Expense>("expenses", { skip: !admin });
  const payouts = useCollection<Payout>("payouts", { skip: !admin });
  const releases = useCollection<Release>("releases", { skip: !admin }); // releases are admins-only
  const { doc: artistDoc } = useArtist();
  const me = useProfile();
  const mine = memberProjectsOf(artistDoc?.expenseProjects, me.uid);
  const everything = projects.rows ?? [];
  const def = defaultProject(everything);
  // Members see only the projects an admin lets them file to.
  const all = admin ? everything : everything.filter((p) => canFileTo(mine, p.id));
  const sorted = [...all].sort((a, b) => Number(!!b.isDefault) - Number(!!a.isDefault) || a.name.localeCompare(b.name));
  const open = sorted.filter((p) => p.status !== "closed");
  const closed = sorted.filter((p) => p.status === "closed");
  // A show that hasn't happened yet stays out: its guarantee is dated on the show.
  const zone = useZone();
  const inc = incomeSoFar(income.rows ?? [], todayStr(zone));

  type Row = (typeof all)[number];
  const columns: DataColumn<Row>[] = [
    { key: "name", header: "Project", priority: "title", className: "nm", cell: (p) => <>{p.name}{p.isDefault && <> <StatusBadge status="current" label="default" /></>}</> },
    { key: "kind", header: "Kind", priority: "key", className: "nw", cell: (p) => {
      const release = releases.rows?.find((a) => a.projectId === p.id);
      return <>{PROJECT_KIND_LABEL[p.kind] ?? p.kind}{release && <> · <Link href={`/releases/${release.id}`} className="font-semibold" data-testid={`project-release-${p.id}`}>Open release</Link></>}</>;
    } },
    ...(admin ? ([
      { key: "in", header: "In", align: "end", priority: 1, cell: (p) => formatCents(totalsOf(p).inReceived) },
      { key: "out", header: "Out", align: "end", priority: 2, cell: (p) => formatCents(totalsOf(p).outPaid) },
      { key: "net", header: "Net", align: "end", priority: "detail", cell: (p) => formatCents(totalsOf(p).net) },
      { key: "owedin", header: "Owed to us", align: "end", priority: "detail", cell: (p) => { const v = totalsOf(p).inOwed; return v ? formatCents(v) : "—"; } },
      { key: "weowe", header: "We owe", align: "end", priority: "detail", cell: (p) => { const v = totalsOf(p).weOwe; return v ? <span className="text-danger">{formatCents(v)}</span> : "—"; } },
    ] as DataColumn<Row>[]) : []),
  ];
  const totalsOf = (p: Row) => projectTotals({ projectId: p.id, defaultProjectId: def?.id, income: inc, expenses: expenses.rows ?? [], payouts: payouts.rows ?? [] });
  const table = (rows: typeof all, testid: string) => (
    <DataTable<Row> label={testid === "projects-table" ? "Open projects" : "Closed projects"} testid={testid} rows={rows} columns={columns} rowKey={(p) => p.id} rowTestid={(p) => `project-row-${p.id}`} rowHref={(p) => `/money/projects/${p.id}`} />
  );
  const [showClosed, setShowClosed] = useState(false);

  return (
    <div className="grid gap-4" data-testid="projects">
      {!admin && <span className="s">Pick a project when you add an expense.</span>}
      {admin && adding === undefined && !isAdding && <div className="flex justify-end"><Button variant="primary" testid="new-project" onClick={() => setOwnAdding(true)}>+ New project</Button></div>}
      {admin && isAdding && <NewProject onDone={done} />}
      {open.length === 0 && projects.rows && <EmptyState title="No open projects" body="A project is one pot of money in and out: a record, a tour, a run of shows." testid="projects-empty" />}
      {open.length > 0 && table(open, "projects-table")}
      {closed.length > 0 && (
        <div data-testid="closed-projects">
          <button type="button" className="btn quiet" aria-expanded={showClosed} data-testid="closed-projects-toggle" onClick={() => setShowClosed((v) => !v)}>Closed projects ({closed.length}) {showClosed ? "▾" : "▸"}</button>
          {showClosed && <div className="mt-3">{table(closed, "closed-projects-table")}</div>}
        </div>
      )}
    </div>
  );
}

/** Inline form: nothing exists until Add; Cancel throws the draft away. */
function NewProject({ onDone }: { onDone(): void }) {
  const { call, error, busy } = useCommand();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Project["kind"]>("other");
  const [msg, setMsg] = useState<string | null>(null);
  async function add() {
    if (!name.trim()) return setMsg("Give the project a name.");
    setMsg(null);
    const r = await call("projects.create", { kind, name: name.trim() });
    if (r) onDone();
  }
  return (
    <Drawer open onClose={onDone} title="New project" testid="new-project-drawer" header={<b>New project</b>}>
    <form className="grid gap-3" data-testid="new-project-form" onSubmit={(e) => { e.preventDefault(); void add(); }}>
      <div className="grid gap-3 tablet:grid-cols-2">
        <label className="grid gap-1"><span className="lbl">Name</span><TextInput autoFocus value={name} onChange={(e) => setName(e.target.value)} data-testid="np-name" /></label>
        <label className="grid gap-1"><span className="lbl">Kind</span><Select<Project["kind"]> value={kind} options={KINDS} onChange={setKind} testid="np-kind" label="Kind" /></label>
      </div>
      <ErrorBox error={msg ?? error} />
      <div className="flex gap-2">
        <button type="submit" className="btn acc" disabled={busy} data-testid="np-add">Create</button>
        <button type="button" className="btn ghost" data-testid="np-cancel" onClick={onDone}>Cancel</button>
      </div>
    </form>
    </Drawer>
  );
}
