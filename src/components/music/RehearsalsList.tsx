"use client";
import { plural } from "@/lib/format";
import Link, { useZone } from "@/lib/artist";
import { Suspense } from "react";
import { DataTable, EmptyState, StatusBadge, TabBar, useTabParam, type DataColumn } from "@/components/ui";
import { NewRecordButton } from "@/components/drafts/RecordDraft";
import { useProfile } from "@/lib/auth";
import { fmtLongYear } from "@/lib/shows";
import { todayStr } from "@/lib/booking";
import { initials } from "@/components/shows/page/kit";
import { useMusic } from "./common";

/** The Rehearsals page body: Upcoming (today on, soonest first) and Past (newest first) tabs, like Shows and Songs.
 *  "Create Rehearsal" lives in the page header. */
export function RehearsalsList() { return <Suspense><Rehearsals /></Suspense>; }

function Rehearsals() {
  const m = useMusic();
  const [tab, setTab] = useTabParam<"upcoming" | "past">(["upcoming", "past"]);
  const admin = useProfile().role === "admin";
  const zone = useZone();
  const today = todayStr(zone);
  const upcoming = m.rehearsals.filter((r) => r.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const past = m.rehearsals.filter((r) => r.date < today).sort((a, b) => b.date.localeCompare(a.date));
  if (!m.loading && m.rehearsals.length === 0) return <div data-testid="rehearsals-list"><EmptyState title="No rehearsals logged yet" body="Log each rehearsal to keep the agenda, who came, the songs you ran and the recordings in one place." action={admin ? <NewRecordButton kind="rehearsals" testid="log-rehearsal-empty" /> : undefined} /></div>;
  return (
    <div className="grid gap-6" data-testid="rehearsals-list">
      <TabBar<"upcoming" | "past"> testid="rehearsals-tabs" label="Rehearsals" value={tab} onChange={setTab}
        options={[["upcoming", m.loading ? "Upcoming" : `Upcoming · ${upcoming.length}`], ["past", m.loading ? "Past" : `Past · ${past.length}`]]} />
      {tab === "upcoming"
        ? <Section id="upcoming" title="Upcoming" rows={upcoming} empty="No upcoming rehearsals." action={admin ? <NewRecordButton kind="rehearsals" testid="log-rehearsal-upcoming-empty" /> : undefined} />
        : <Section id="past" title="Past" rows={past} empty="No past rehearsals." />}
    </div>
  );
}

function Section({ id, title, rows, empty, action }: { id: string; title: string; rows: ReturnType<typeof useMusic>["rehearsals"]; empty: string; action?: React.ReactNode }) {
  const m = useMusic();
  // personnel ids are musician ids; show them in the roster's order (the order of the musicians collection)
  const roster = new Map(m.musicians.map((x, i) => [x.id, { name: x.name, i }]));
  const withRecording = new Set(m.files.flatMap((f) => (f.rehearsalId ? [f.rehearsalId] : [])));
  type Row = (typeof rows)[number];
  const columns: DataColumn<Row>[] = [
    { key: "date", header: "Date", priority: "title", className: "nw", cell: (r) => <Link href={`/rehearsals/${r.id}`} className="nm" onClick={(e) => e.stopPropagation()}>{fmtLongYear(r.date)}</Link> },
    { key: "where", header: "Where", priority: 1, cell: (r) => r.location?.name ?? r.location?.address ?? <span className="dash">—</span> },
    { key: "who", header: "Band members", priority: "detail", cell: (r) => {
      const who = r.personnel.flatMap((id) => { const p = roster.get(id); return p ? [p] : []; }).sort((a, b) => a.i - b.i);
      return who.length === 0 ? <span className="dash">—</span> : (
        <div className="flex" data-testid="rehearsal-who">
          {who.map((p, i) => (
            <span key={p.i} title={p.name} className={`inline-flex h-[30px] w-[30px] items-center justify-center rounded-full border-2 border-[var(--surface)] bg-soft text-xs font-semibold text-ink ${i ? "-ml-2" : ""}`}>{initials(p.name)}</span>
          ))}
        </div>
      );
    } },
    { key: "songs", header: "Songs", align: "end", priority: 2, cell: (r) => plural(r.songs.length, "song") },
    { key: "rec", header: "", label: "Recording", priority: "status", cell: (r) => withRecording.has(r.id) ? <StatusBadge status="recording" tone="neutral" label="Recording" /> : null },
  ];
  return (
    <section className="grid gap-3" data-testid={`rehearsals-${id}`}>
      <DataTable<Row> label={title} rows={rows} columns={columns} rowKey={(r) => r.id} rowTestid={(r) => `rehearsal-${r.id}`} rowHref={(r) => `/rehearsals/${r.id}`}
        empty={<EmptyState testid={`rehearsals-${id}-empty`} title={empty} action={action} />} />
    </section>
  );
}
