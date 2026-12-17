"use client";
import Link, { useZone } from "@/lib/artist";
import { useMemo } from "react";
import { DataTable, PageHeader, StatusBadge, type DataColumn } from "@/components/ui";
import { DraftsStrip, NewRecordButton } from "@/components/drafts/RecordDraft";
import { useProfile } from "@/lib/auth";
import { AdminOnly } from "@/components/Guard";
import { useCollection } from "@/lib/firestore-hooks";
import { fmtLen } from "@/lib/music";
import { todayStr } from "@/lib/booking";
import { RELEASE_KIND_LONG, isReleased, totalLength, trackProgress } from "@/lib/releases";
import { defaultProject, formatCents, projectTotals } from "@/lib/money";
import { useReleases } from "@/components/releases/common";
import { WelcomeEmpty } from "@/components/WelcomeEmpty";
import type { Expense, Income, Payout, Project } from "@/schema";
import { date } from "@/lib/format";

/** "Mar 6, 2027". */
const fmtRelease = (d: string) => date(d, { year: true });

/** Releases is admins-only for now: members are sent back to the Calendar. */
export default function ReleasesPage() { return <AdminOnly><Releases /></AdminOnly>; }

function Releases() {
  const admin = useProfile().role === "admin";
  const { releases, tracks, loading } = useReleases();
  // Money is admins-only: members never read it.
  const income = useCollection<Income>("income", { skip: !admin });
  const expenses = useCollection<Expense>("expenses", { skip: !admin });
  const payouts = useCollection<Payout>("payouts", { skip: !admin });
  const projects = useCollection<Project>("projects", { skip: !admin });

  const zone = useZone(), today = todayStr(zone);
  const rows = useMemo(() => {
    const def = defaultProject(projects.rows ?? [])?.id;
    return releases.map((a) => {
      const mine = tracks.filter((t) => t.releaseId === a.id);
      const t = admin ? projectTotals({ projectId: a.projectId, defaultProjectId: def, income: income.rows ?? [], expenses: expenses.rows ?? [], payouts: payouts.rows ?? [] }) : null;
      return { a, count: mine.length, len: totalLength(mine), p: trackProgress(mine), spent: t ? t.outPaid + t.outOwed : 0, earned: t ? t.inReceived + t.inOwed : 0 };
    }).sort((x, y) => {
      // Unreleased first, by release date (no date last), then title.
      const rx = isReleased(x.a, today) ? 1 : 0, ry = isReleased(y.a, today) ? 1 : 0;
      if (rx !== ry) return rx - ry;
      const dx = x.a.releaseDate ?? "￿", dy = y.a.releaseDate ?? "￿";
      return dx < dy ? -1 : dx > dy ? 1 : x.a.title.localeCompare(y.a.title);
    });
  }, [releases, tracks, admin, income.rows, expenses.rows, payouts.rows, projects.rows, today]);

  if (!loading && releases.length === 0) {
    return (
      <div data-testid="releases-empty">
        <WelcomeEmpty section="releases" title="No releases yet" hideable={false}
          body="Keep a record's tracks, mixes, artwork, costs and sales in one place. Start from a setlist you already have, or pick songs."
          actions={admin ? <NewRecordButton kind="releases" testid="start-release-btn" /> : undefined} />
      </div>
    );
  }

  type Row = (typeof rows)[number];
  const dash = (t = "—") => <span className="dash">{t}</span>;
  const columns: DataColumn<Row>[] = [
    { key: "title", header: "Release", priority: "title", className: "name", cell: ({ a }) => (
      <div className="flex items-center gap-3 py-1">
        {a.cover?.url
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={a.cover.url} alt="" className="h-10 w-10 shrink-0 rounded-control object-cover" />
          : <span aria-hidden className="h-10 w-10 shrink-0 rounded-control border border-dashed bg-[var(--empty)]" />}
        <span className="grid min-w-0">
          <Link href={`/releases/${a.id}`} className="nm" data-testid="release-title">{a.title}</Link>
          <span className="s">{RELEASE_KIND_LONG[a.kind]}</span>
        </span>
      </div>
    ) },
    { key: "progress", header: "Progress", priority: "status", className: "nw", cell: ({ a, p }) => (
      <span data-testid="release-progress">{isReleased(a, today) ? <StatusBadge status="released" /> : p.total ? `Tracked ${p.tracked}/${p.total} · Mixed ${p.mixed}/${p.total} · Mastered ${p.mastered}/${p.total}` : dash("No tracks yet")}</span>
    ) },
    { key: "tracks", header: "Tracks", align: "end", priority: 2, cell: ({ count, len }) => `${count}${len ? ` · ${fmtLen(len)}` : ""}` },
    { key: "date", header: "Release date", priority: 1, className: "nw", cell: ({ a }) => (a.releaseDate ? fmtRelease(a.releaseDate) : dash("Not set")) },
    ...(admin ? ([
      { key: "spent", header: "Spent", align: "end", priority: "detail", cell: ({ spent }) => formatCents(spent) },
      { key: "earned", header: "Earned", align: "end", priority: "detail", cell: ({ earned }) => formatCents(earned) },
    ] as DataColumn<Row>[]) : []),
  ];
  return (
    <div className="grid gap-6" data-testid="releases-page">
      <PageHeader title="Releases" center primary={admin ? <NewRecordButton kind="releases" label="New release" testid="add-release-btn" /> : undefined} />
      {admin && <DraftsStrip kind="releases" />}
      <DataTable<Row> label="Releases" testid="releases-list" rows={rows} columns={columns} rowKey={({ a }) => a.id} rowTestid={({ a }) => `release-row-${a.id}`} rowHref={({ a }) => `/releases/${a.id}`} />
      {admin && <p className="s">Spent and Earned show for admins only.</p>}
    </div>
  );
}
