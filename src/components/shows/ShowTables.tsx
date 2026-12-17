"use client";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge, statusLabel } from "@/components/ui/StatusBadge";
import { ListView, type ListColumn, type ListGroup } from "@/components/ui/ListView";
import { useMemo, useState } from "react";
import Link from "@/lib/artist";
import { useCollection } from "@/lib/firestore-hooks";
import { showTotals } from "@/lib/money";
import { fmtDur, fmtLong, fmtTime, showName, type ShowFilter } from "@/lib/shows";
import { fmtDuration } from "@/lib/duration";
import { setlistTotal, transitionOf } from "@/lib/music";
import type { Expense, Income, Payout, ShowField, Setlist } from "@/schema";
import type { Row } from "@/lib/firestore-hooks";
import type { ShowRow } from "./common";
import { money, monthLabel, plural } from "@/lib/format";

const PAGE = 50;
const Dash = () => <span className="dash">—</span>;
const orDash = (v?: React.ReactNode) => (v ? v : <Dash />);

/** Whole dollars: 72500 -> "$725". Nothing entered (missing or 0) -> "". */
export const fmtDollars = (c?: number) => (c ? money(c, { cents: "never" }) : "");
const mapsUrl = (a: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}`;
/** The address the band drives to: the venue's copy (street, city), or a house concert's place. */
const addressOf = (s: ShowRow) => (s.venue ? s.venue.address || s.venue.city : s.place?.address || s.place?.city);

/**
 * One list per Shows tab (a ListView: the grid on a desktop, the list, cards on a phone). `shows` is that tab's rows, already
 * sorted. `fields` is the artist's show fields; those ticked "In table" are extra columns on every tab, for admins only (show
 * field values are admin-only, like the show page's Custom fields card).
 */
export function ShowTable({ tab, shows, setlists, admin, fields }: { tab: ShowFilter; shows: ShowRow[]; setlists: Row<Setlist>[]; admin: boolean; fields: ShowField[] }) {
  const cf = admin ? fields.filter((f) => f.inTable) : [];
  if (tab === "upcoming") return <Upcoming shows={shows} setlists={setlists} cf={cf} />;
  if (tab === "played") return <Played shows={shows} admin={admin} cf={cf} />;
  return <Off tab={tab} shows={shows} cf={cf} admin={admin} />;
}

const Empty = ({ tab, children }: { tab: ShowFilter; children: string }) => <EmptyState title={children} testid={`shows-${tab}`} />; // a whole tab with nothing in it: the illustrated state (a card inside a page gets the compact one)

/** A tab's list: the row testids the show specs and the phone card use, one link per row, and grouping by month. */
function Shows({ tab, shows, columns }: { tab: ShowFilter; shows: ShowRow[]; columns: ListColumn<ShowRow>[] }) {
  return (
    <ListView<ShowRow> pageKey={`shows-${tab}`} noun="shows" groups={GROUPS} label={`${tab} shows`} testid={`shows-table-${tab}`} rows={shows} columns={columns}
      rowKey={(s) => s.id} rowTestid={() => "shows-row"} rowAttrs={(s) => ({ "data-id": s.id })} rowHref={(s) => `/shows/${s.id}`} />
  );
}

const GROUPS: ListGroup<ShowRow>[] = [
  { key: "month", label: "Month", of: (s) => ({ key: s.date.slice(0, 7), label: monthLabel(s.date), sort: s.date.slice(0, 7) }) },
  { key: "venue", label: "Venue", of: (s) => ({ key: showName(s) || "none", label: showName(s) || "No venue", sort: showName(s) || "\uffff" }) },
];

const dateCol: ListColumn<ShowRow> = { key: "date", header: "Date", priority: "title", className: "date", width: 190, text: (s) => fmtLong(s.date),
  cell: (s) => <Link href={`/shows/${s.id}`} className="dl">{fmtLong(s.date)}</Link> };
const venueCol: ListColumn<ShowRow> = { key: "venue", header: "Venue", priority: 1, className: "venue", width: 220, text: (s) => showName(s) ?? "", cell: (s) => showName(s) };
/** The custom fields' columns, after the tab's own. A value longer than two lines is cut with "…"; hovering shows all of it. */
const fieldCols = (cf: ShowField[]): ListColumn<ShowRow>[] => cf.map((f) => ({
  key: `cf-${f.id}`, header: f.label, title: f.description, priority: "detail", className: "cf", thClass: "cf", width: 160,
  text: (s) => s.fields?.find((x) => x.fieldId === f.id)?.value ?? "",
  cell: (s) => { const v = s.fields?.find((x) => x.fieldId === f.id)?.value; return v ? <span className="clamp" title={v}>{v}</span> : <Dash />; },
}));
const timeCol = (key: string, header: string, get: (s: ShowRow) => string | undefined): ListColumn<ShowRow> => ({ key, header, priority: "detail", className: "t", width: 100, text: (s) => fmtTime(get(s)) ?? "", cell: (s) => orDash(fmtTime(get(s))) });

/** Hold or Confirmed (a hold is penciled in, not locked): on by default, so a hold never looks confirmed. */
const statusCol: ListColumn<ShowRow> = { key: "status", header: "Status", priority: "status", width: 120, text: (s) => statusLabel(s.status),
  cell: (s) => <StatusBadge status={s.status} size="sm" testid="shows-status" /> };

function Upcoming({ shows, setlists, cf }: { shows: ShowRow[]; setlists: Row<Setlist>[]; cf: ShowField[] }) {
  const columns: ListColumn<ShowRow>[] = [
    dateCol, venueCol, statusCol,
    { key: "address", header: "Address", priority: "detail", className: "addr", width: 260, text: (s) => addressOf(s) ?? "",
      cell: (s) => { const a = addressOf(s); return a ? <a href={mapsUrl(a)} target="_blank" rel="noopener noreferrer">{a}</a> : <Dash />; } },
    timeCol("loadIn", "Load in", (s) => s.times.loadIn), timeCol("soundcheck", "Sound check", (s) => s.times.soundcheck), timeCol("doors", "Doors", (s) => s.times.doors),
    timeCol("showStart", "Show starts", (s) => s.times.showStart), timeCol("set", "Set starts", (s) => s.times.set),
    { key: "sound", header: "Sound", priority: "detail", width: 130, text: (s) => (s.sound.provider === "bandProvided" ? "We provide" : "They provide"),
      cell: (s) => (s.sound.provider === "bandProvided" ? <span className="chip a">We provide</span> : <span className="chip">They provide</span>) },
    { key: "contact", header: "Contact", priority: "detail", className: "contact", width: 230, cellTestid: () => "shows-contact", text: (s) => [s.dayOfContact?.name, s.dayOfContact?.phone].filter(Boolean).join(" · "),
      cell: (s) => (s.dayOfContact ? <>{s.dayOfContact.name}{s.dayOfContact.phone && <> · <a href={`tel:${s.dayOfContact.phone.replace(/[^\d+]/g, "")}`}>{s.dayOfContact.phone}</a></>}</> : <Dash />) },
    { key: "setlist", header: "Setlist", priority: "detail", width: 170, text: (s) => { const sl = setlists.find((x) => x.id === s.id); return sl ? plural(sl.items.filter((i) => i.type === "song").length, "song") : ""; },
      cell: (s) => { const sl = setlists.find((x) => x.id === s.id); return sl ? <Link href={`/shows/${s.id}?tab=setlist`}>{plural(sl.items.filter((i) => i.type === "song").length, "song")} · {fmtDur(setlistTotal(sl.items, transitionOf(s)))}</Link> : <Dash />; } },
    ...fieldCols(cf),
  ];
  if (!shows.length) return <Empty tab="upcoming">No shows coming up.</Empty>;
  return <div data-testid="shows-upcoming"><Shows tab="upcoming" shows={shows} columns={columns} /></div>;
}

function Played({ shows, admin, cf }: { shows: ShowRow[]; admin: boolean; cf: ShowField[] }) {
  const [n, setN] = useState(PAGE);
  const rows = shows.slice(0, n);
  // Admins only: summed live from the band's income, payouts and expenses (not showDeals.totals, which only shows with a
  // booked deal have, and imported money never refreshed). Same math as the show page's Net card: income - paid out - expenses.
  const income = useCollection<Income>("income", { skip: !admin }).rows;
  const payouts = useCollection<Payout>("payouts", { skip: !admin }).rows;
  const expenses = useCollection<Expense>("expenses", { skip: !admin }).rows;
  const byShow = useMemo(() => {
    const m = new Map<string, { income: Income[]; payouts: Payout[]; expenses: Expense[] }>();
    const at = (id: string) => m.get(id) ?? (m.set(id, { income: [], payouts: [], expenses: [] }), m.get(id)!);
    for (const x of income ?? []) if (x.showId) at(x.showId).income.push(x);
    for (const x of payouts ?? []) if (x.showId) at(x.showId).payouts.push(x);
    for (const x of expenses ?? []) if (x.showId) at(x.showId).expenses.push(x);
    return new Map([...m].map(([id, v]) => [id, showTotals(v)]));
  }, [income, payouts, expenses]);
  if (!shows.length) return <Empty tab="played">Nothing yet.</Empty>;
  const loaded = !!income && !!payouts && !!expenses;
  // Nothing recorded on a show -> dashes, not $0.
  const totals = (id: string) => (loaded ? byShow.get(id) : undefined);
  const sum = (k: "income" | "expenses") => rows.reduce((a, s) => a + (totals(s.id)?.[k] ?? 0), 0);
  const netOf = (id: string) => totals(id)?.net;
  const netSum = rows.reduce((a, s) => a + (netOf(s.id) ?? 0), 0);
  const foot = (
    <div className="show-foot" data-testid="shows-totals">
      <span>Showing {rows.length} of {shows.length}</span>
      {admin && <span>Loaded: income <b>{fmtDollars(sum("income")) || "$0"}</b> · expenses <b>{fmtDollars(sum("expenses")) || "$0"}</b> · net <b>{fmtDollars(netSum) || "$0"}</b></span>}
    </div>
  );
  const money$ = (key: string, header: string, get: (id: string) => number | undefined, testid?: string): ListColumn<ShowRow> => ({
    key, header, align: "end", priority: "detail", className: "num", width: 130, cellTestid: testid ? () => testid : undefined, text: (s) => fmtDollars(get(s.id)),
    cell: (s) => (testid && get(s.id) === undefined ? <Dash /> : orDash(fmtDollars(get(s.id)) || (testid ? "$0" : ""))),
  });
  const columns: ListColumn<ShowRow>[] = [
    dateCol, venueCol,
    { key: "duration", header: "Duration", priority: "detail", className: "t", width: 110, text: (s) => fmtDuration(s.times.setLengthSec) ?? "", cell: (s) => orDash(fmtDuration(s.times.setLengthSec)) },
    ...(admin ? [money$("income", "Total income", (id) => totals(id)?.income), money$("expenses", "Total expenses", (id) => totals(id)?.expenses), money$("net", "Net", netOf, "shows-net")] : []),
    ...fieldCols(cf),
  ];
  return (
    <>
      <div data-testid="shows-played"><Shows tab="played" shows={rows} columns={columns} />{foot}</div>
      {shows.length > n && <button type="button" className="btn ghost justify-self-start" data-testid="shows-more" onClick={() => setN(n + PAGE)}>Show 50 more</button>}
    </>
  );
}

function Off({ tab, shows, cf, admin }: { tab: "canceled" | "dropped"; shows: ShowRow[]; cf: ShowField[]; admin: boolean }) {
  const columns: ListColumn<ShowRow>[] = [
    dateCol, venueCol,
    { key: "reason", header: "Reason", priority: "detail", className: "reason", width: 300, text: (s) => s.reason ?? "", cell: (s) => orDash(s.reason),
      edit: { kind: "text", can: () => admin, value: (s) => s.reason ?? "", save: (s, v) => (v.trim() === (s.reason ?? "") ? null : { cmd: "shows.update", input: { id: s.id, patch: { reason: v.trim() || null } } }) } },
    ...fieldCols(cf),
  ];
  if (!shows.length) return <Empty tab={tab}>{`No ${tab} shows.`}</Empty>;
  return <div data-testid={`shows-${tab}`}><Shows tab={tab} shows={shows} columns={columns} /></div>;
}
