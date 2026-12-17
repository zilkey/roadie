"use client";
import { useMemo } from "react";
import Link from "@/lib/artist";
import { DataTable, PageHeader, type DataColumn } from "@/components/ui";
import { CATEGORY_LABEL, byCategory, byMonth, byPayer, byReceiver, byShow, byYear, formatCents, type MoneyRow } from "@/lib/money";
import { fmtLong, showName as nameOfShow } from "@/lib/shows";
import { HBars, MonthBars } from "./charts";
import { useMoneyData } from "./useMoneyData";
import { useAdmins } from "./MoneyNav";

const signed = (c: number) => `${c < 0 ? "" : "+"}${formatCents(c)}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Each show's take (money that moved on it), best first. */
export function MoneyByShow() {
  const d = useMoneyData();
  const name = (id: string) => ((x) => (x ? nameOfShow(x) : "Show"))(d.showById.get(id));
  return (
    <div className="grid gap-6" data-testid="money-by-show">
      <PageHeader title="By show" meta="What each show brought in, less what it cost and who got paid" />
      <HBars title="Each show's take" testid="chart-shows"
        rows={byShow(d.rows).map((r) => ({ ...r, label: name(r.key), sub: d.showById.get(r.key) ? fmtLong(d.showById.get(r.key)!.date) : undefined }))} />
    </div>
  );
}

/** In and out by category, biggest first. */
export function MoneyByCategory() {
  const d = useMoneyData();
  return (
    <div className="grid gap-6" data-testid="money-by-category">
      <PageHeader title="By category" />
      <HBars title="By category" testid="chart-categories" rows={byCategory(d.rows).map((r) => ({ ...r, label: CATEGORY_LABEL[r.key] ?? r.key }))} />
    </div>
  );
}

/**
 * Year by year: in, out and net for every year, then the year's months (with a running net) and its categories. The table
 * is the year-over-year view; each year's block answers "how did this year go".
 */
export function MoneyByYear() {
  const d = useMoneyData();
  const years = byYear(d.rows);
  return (
    <div className="grid gap-6" data-testid="money-by-year">
      <PageHeader title="By year" meta="Money that moved, by the date it moved. Owed amounts count once they're paid." />
      <DataTable<(typeof years)[number]> label="Money by year" testid="years-table" rows={years} rowKey={(y) => y.key} rowTestid={(y) => `year-${y.key}`}
        empty={<p className="s">Nothing yet.</p>}
        columns={[
          { key: "year", header: "Year", priority: "title", className: "font-semibold", cell: (y) => <a href={`#y${y.key}`}>{y.key}</a> },
          { key: "in", header: "In", align: "end", priority: 1, cell: (y) => formatCents(y.in) },
          { key: "out", header: "Out", align: "end", priority: 2, cell: (y) => formatCents(y.out) },
          { key: "net", header: "Net", align: "end", priority: "status", className: "font-semibold", cell: (y) => signed(y.net) },
          { key: "vs", header: "vs year before", align: "end", priority: "detail", className: "s", cell: (y) => { const prev = years[years.findIndex((x) => x.key === y.key) + 1]; return prev ? signed(y.net - prev.net) : "—"; } },
        ]} />
      {years.map((y) => <YearBlock key={y.key} year={y.key} rows={d.rows.filter((r) => r.date.startsWith(y.key))} />)}
    </div>
  );
}

function YearBlock({ year, rows }: { year: string; rows: MoneyRow[] }) {
  const months = useMemo(() => {
    const m = new Map(byMonth(rows).map((r) => [r.key, r]));
    let run = 0;
    return MONTHS.map((label, i) => {
      const key = `${year}-${String(i + 1).padStart(2, "0")}`;
      const r = m.get(key) ?? { key, in: 0, out: 0, net: 0 };
      run += r.net;
      return { ...r, label, run };
    });
  }, [rows, year]);
  const filled = months.filter((m) => m.in || m.out);
  return (
    <section id={`y${year}`} className="grid gap-3" data-testid={`year-block-${year}`}>
      <h2 className="text-xl font-extrabold">{year}</h2>
      <div className="grid gap-6 tablet:grid-cols-2">
        <DataTable<(typeof filled)[number]> label={`Months of ${year}`} testid={`year-months-${year}`} rows={filled} rowKey={(m) => m.key}
          empty={<p className="s">Nothing this year.</p>}
          columns={[
            { key: "month", header: "Month", priority: "title", cell: (m) => m.label },
            { key: "in", header: "In", align: "end", priority: 1, cell: (m) => (m.in ? formatCents(m.in) : "—") },
            { key: "out", header: "Out", align: "end", priority: 2, cell: (m) => (m.out ? formatCents(m.out) : "—") },
            { key: "net", header: "Net", align: "end", priority: "status", cell: (m) => signed(m.net) },
            { key: "ytd", header: "Year to date", align: "end", priority: "detail", className: "s", cell: (m) => signed(m.run) },
          ]} />
        <div className="grid content-start gap-6">
          <MonthBars data={months.filter((m) => m.in || m.out)} testid={`chart-year-${year}`} />
          <HBars title="By category" testid={`year-cats-${year}`} rows={byCategory(rows).map((r) => ({ ...r, label: CATEGORY_LABEL[r.key] ?? r.key }))} />
        </div>
      </div>
    </section>
  );
}

/**
 * Whose account money went through, all time and this year: what landed with each admin (income received) and what left
 * each person's pocket (expenses they paid, payouts they made). Links to each admin's tax worksheet.
 */
export function MoneyByPerson() {
  const d = useMoneyData();
  const admins = useAdmins();
  const year = d.today.slice(0, 4);
  const table = (rows: MoneyRow[], testid: string) => {
    const ins = new Map(byReceiver(rows).map((r) => [r.key, r.in]));
    const outs = new Map(byPayer(rows).map((r) => [r.key, r.out]));
    const ids = [...new Set([...admins.map((a) => a.id), ...ins.keys(), ...outs.keys()])];
    const unassigned = rows.filter((r) => r.kind === "income" && !r.receiver).reduce((n, r) => n + r.in, 0);
    type Row = { id: string; i: number; o: number; admin: boolean; unassigned?: boolean };
    const people: Row[] = ids.map((id) => ({ id, i: ins.get(id) ?? 0, o: outs.get(id) ?? 0, admin: admins.some((a) => a.id === id) }));
    if (unassigned > 0) people.push({ id: "unassigned", i: unassigned, o: 0, admin: false, unassigned: true });
    const columns: DataColumn<Row>[] = [
      { key: "person", header: "Person", priority: "title", className: "font-semibold", cell: (r) => (r.unassigned ? <span className="s font-normal">Income nobody is down as receiving</span> : d.personName(r.id)) },
      { key: "in", header: "Came in to them", align: "end", priority: 1, cell: (r) => (r.i ? formatCents(r.i) : "—") },
      { key: "out", header: "Paid out of pocket", align: "end", priority: 2, cell: (r) => (r.unassigned ? "" : r.o ? formatCents(r.o) : "—") },
      { key: "net", header: "Net through them", align: "end", priority: "detail", cell: (r) => (r.unassigned ? "" : signed(r.i - r.o)) },
      { key: "taxes", header: "", label: "Taxes", priority: "detail", align: "end", cell: (r) => (r.admin ? <Link href={`/money/taxes/${r.id}`} className="font-semibold">Taxes ›</Link> : null) },
    ];
    return <DataTable<Row> label={`Money through each person, ${testid === "people-year" ? "this year" : "all time"}`} testid={testid} rows={people} rowKey={(r) => r.id} rowTestid={(r) => `${testid}-${r.id}`} columns={columns} />;
  };
  return (
    <div className="grid gap-6" data-testid="money-by-person">
      <PageHeader title="By person" meta="The band has no account: every dollar goes through someone's. Paid-back expenses count for whoever paid them, as on the Overview." />
      <span className="lbl">{year}</span>
      {table(d.rows.filter((r) => r.date.startsWith(year)), "people-year")}
      <span className="lbl">All time</span>
      {table(d.rows, "people-all")}
    </div>
  );
}
