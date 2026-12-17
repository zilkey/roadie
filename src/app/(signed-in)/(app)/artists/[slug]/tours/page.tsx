"use client";
import Link, { useArtist, useZone } from "@/lib/artist";
import { Suspense, useMemo, useState } from "react";
import { EmptyState, ListView, PageHeader, StatusBadge, TabBar, useTabParam, type ListColumn, type ListGroup, NativeSelect } from "@/components/ui";
import { DraftsStrip, NewRecordButton } from "@/components/drafts/RecordDraft";
import { useProfile } from "@/lib/auth";
import { useCollection } from "@/lib/firestore-hooks";
import { todayStr } from "@/lib/booking";
import { formatCents } from "@/lib/money";
import { TOUR_STATUS_LABEL, attentionText, fmtTourDates, tourFilterOf, type TourFilter } from "@/lib/tours";
import { TOUR_TONE, actName, useTourSummaries, type TourRow, type TourSummary } from "@/components/tours/common";
import type { Tour } from "@/schema";
import { monthLabel } from "@/lib/format";

const FILTERS: [TourFilter, string][] = [["upcoming", "Upcoming"], ["ideas", "Ideas"], ["past", "Past"], ["all", "All"]];
const FILTER_KEYS = FILTERS.map(([k]) => k);

/**
 * The band's tours: Upcoming / Ideas / Past / All and the act, then a row per tour with its counts from tours.summary.
 * Members read it too, without the admin-only columns (pitches, open dates and Net come from options and money they never see).
 */
export default function ToursPage() { return <Suspense><Tours /></Suspense>; }

function Tours() {
  const admin = useProfile().role === "admin";
  const { doc: artist, artistId } = useArtist();
  const tours = useCollection<Tour>("tours", { where: [["artistId", "==", artistId]] });
  const [filter, setFilter] = useTabParam<TourFilter>(FILTER_KEYS);
  const [act, setAct] = useState("");
  const zone = useZone();
  const today = todayStr(zone);
  const rows = useMemo(() => {
    const list = (tours.rows ?? []) as TourRow[];
    const shown = list.filter((t) => (filter === "all" || tourFilterOf(t, today) === filter) && (!act || t.billedAs === act));
    // Soonest first, undated last; Past the other way round.
    const at = (t: TourRow) => t.startDate ?? t.endDate ?? "9999";
    return shown.sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : a.name.localeCompare(b.name)) * (filter === "past" ? -1 : 1));
  }, [tours.rows, filter, act, today]);
  const summaries = useTourSummaries(rows);
  const count = (f: TourFilter) => (tours.rows ?? []).filter((t) => f === "all" || tourFilterOf(t as TourRow, today) === f).length;

  type Row = TourRow;
  const entriesOf = (s?: TourSummary) => (s ? [...s.days.flatMap((d) => d.entries), ...(s.bucket ?? [])] : []);
  const n = (t: Row, f: (s: TourSummary) => number) => { const s = summaries[t.id]; return s ? f(s) : ""; };
  const upd = (t: Row, patch: Record<string, unknown>) => ({ cmd: "tours.update", input: { id: t.id, patch } });
  const columns: ListColumn<Row>[] = [
    { key: "name", header: "Tour", priority: "title", className: "name", text: (t) => t.name, width: 280,
      gridCell: (t) => <><Link href={`/tours/${t.id}`} className="nm" data-testid="tour-name">{t.name}</Link><span className="sub">{[actName(artist, t.billedAs), t.personnel.length ? `${t.personnel.length} ${t.personnel.length === 1 ? "person" : "people"}` : "party not set"].filter(Boolean).join(" · ")}</span></>,
      edit: { kind: "text", can: () => admin, clearable: false, value: (t) => t.name, save: (t, v) => (v.trim() && v.trim() !== t.name ? upd(t, { name: v.trim() }) : null) },
      cell: (t) => {
      const people = t.personnel.length ? `${t.personnel.length} ${t.personnel.length === 1 ? "person" : "people"}` : "party not set";
      return (
        <span className="grid py-1">
          <Link href={`/tours/${t.id}`} className="nm" data-testid="tour-name">{t.name}</Link>
          <span className="s">{[actName(artist, t.billedAs), people].filter(Boolean).join(" · ")}</span>
        </span>
      );
    } },
    { key: "status", header: "Status", priority: "status", className: "nw", text: (t) => TOUR_STATUS_LABEL[t.status], cell: (t) => <StatusBadge status={t.status} tone={TOUR_TONE[t.status]} label={TOUR_STATUS_LABEL[t.status]} />,
      edit: { kind: "pick", options: Object.entries(TOUR_STATUS_LABEL) as [string, string][], can: () => admin, clearable: false, value: (t) => t.status, save: (t, v) => (v && v !== t.status ? upd(t, { status: v }) : null) } },
    { key: "dates", header: "Dates", priority: 1, className: "nw", cell: (t) => <span className={t.startDate || t.endDate ? "" : "d-muted"}>{fmtTourDates(t.startDate, t.endDate)}</span> },
    { key: "shows", header: "Shows", align: "end", priority: 2, cell: (t) => <span data-testid="tour-shows">{n(t, (s) => entriesOf(s).filter((e) => e.kind === "show").length)}</span> },
    ...(admin ? ([
      { key: "open", header: "Open dates", align: "end", priority: "detail", cell: (t) => n(t, (s) => s.warnings.filter((w) => w.kind === "openDate").length) },
      { key: "pitches", header: "Pitches", align: "end", priority: "detail", cell: (t) => <span data-testid="tour-pitches">{n(t, (s) => new Set(entriesOf(s).filter((e) => e.kind === "option").map((e) => e.pitchId)).size)}</span> },
    ] as ListColumn<Row>[]) : []),
    { key: "attention", header: "Needs attention", priority: "detail", cell: (t) => {
      const s = summaries[t.id];
      const attention = s ? attentionText(s.warnings) : "";
      return <span className={attention ? "font-semibold text-[var(--admin-label)]" : "d-muted"} data-testid="tour-attention">{!s ? "" : attention || (s.days.length ? "All set" : "Bucket only")}</span>;
    } },
    ...(admin ? ([
      { key: "net", header: "Net", align: "end", priority: "detail", cell: (t) => <span data-testid="tour-net">{summaries[t.id]?.totals ? formatCents(summaries[t.id]!.totals!.net) : ""}</span> },
    ] as ListColumn<Row>[]) : []),
  ];
  const groups: ListGroup<Row>[] = [
    { key: "status", label: "Status", of: (t) => ({ key: t.status, label: TOUR_STATUS_LABEL[t.status], sort: String(Object.keys(TOUR_STATUS_LABEL).indexOf(t.status)) }) },
    { key: "month", label: "Start month", of: (t) => ({ key: t.startDate?.slice(0, 7) ?? "none", label: t.startDate ? monthLabel(t.startDate) : "No dates yet", sort: t.startDate?.slice(0, 7) ?? "9" }) },
  ];
  const newTour = admin ? <NewRecordButton kind="tours" testid="new-tour" /> : undefined;

  return (
    <div className="grid gap-6" data-testid="tours-page">
      <PageHeader title="Tours" center primary={newTour} />
      {admin && <DraftsStrip kind="tours" />}
      <TabBar<TourFilter> testid="tours-filter" label="Which tours" value={filter} onChange={setFilter}
        options={FILTERS.map(([k, label]) => [k, tours.loading ? label : `${label} · ${count(k)}`])} />
      <ListView<Row> pageKey="tours" noun="tours" groups={groups} toolbar={
        <NativeSelect aria-label="Act" value={act} onChange={(e) => setAct(e.target.value)} data-testid="tours-act">
          <option value="">All acts</option>
          {artist?.configurations.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </NativeSelect>} label="Tours" testid="tours-list" rows={rows} columns={columns} loading={tours.loading} rowKey={(t) => t.id} rowTestid={(t) => `tour-row-${t.id}`} rowHref={(t) => `/tours/${t.id}`}
        empty={(act ? <EmptyState compact testid="tours-empty" title="No tours match." /> : <EmptyState art="road" testid="tours-empty" title="No tours here." body="Dates on the road, in order, with the open nights and what each one nets." action={admin ? <NewRecordButton kind="tours" testid="new-tour-empty" /> : undefined} />)} />
    </div>
  );
}
