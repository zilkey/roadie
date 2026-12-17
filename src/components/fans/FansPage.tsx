"use client";
import { date } from "@/lib/format";
import { useArtist } from "@/lib/artist";
import { useFanCounts, useFansOn } from "@/lib/fans-client";

function Tile({ label, value, testid, note }: { label: string; value: number | string; testid: string; note?: string }) {
  return (
    <div className="card" style={{ gap: 2 }}>
      <span className="lbl">{label}</span>
      <b className="text-title" data-testid={testid}>{value}</b>
      {note && <span className="s">{note}</span>}
    </div>
  );
}

/** A label, a bar scaled to the biggest row, and the count. */
function Bars({ rows, testid, empty }: { rows: { key: string; label: string; count: number }[]; testid: string; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ul className="card flush m-0 list-none p-0" data-testid={testid}>
      {rows.map((r) => (
        <li key={r.key} className="flex items-center gap-3 border-b border-divider px-6 py-3 last:border-b-0" data-testid={`${testid}-row`}>
          <span className="min-w-0 flex-1 truncate" data-testid={`${testid}-label`}>{r.label}</span>
          <span className="hidden h-2 w-40 overflow-hidden rounded-full bg-divider tablet:block" aria-hidden><span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${(r.count / max) * 100}%` }} /></span>
          <b className="w-10 text-right" data-testid={`${testid}-count`}>{r.count}</b>
        </li>
      ))}
      {!rows.length && <li className="s px-6 py-3">{empty}</li>}
    </ul>
  );
}

/** The Fan Page's Signups tab (story 31): where the people who signed up through Roadie came from, counts only, for everyone in the band. The people are on the Email list page. */
export function FansTab() {
  const artist = useArtist();
  const admin = artist.role === "admin";
  const on = useFansOn();
  const counts = useFanCounts();
  if (!artist.doc) return null;
  if (!on) {
    return (
      <div className="grid gap-6">
        <div className="card" data-testid="fans-off"><span className="s">Fans is turned off for this band.{admin ? " An admin can turn it on in Artist settings." : ""}</span></div>
      </div>
    );
  }
  const cities = Object.entries(counts?.byCity ?? {}).map(([c, n]) => ({ key: c, label: c, count: n }));
  const perShow = counts?.byShow.length ? Math.round((counts.byShow.reduce((n, s) => n + s.count, 0) / counts.byShow.length) * 10) / 10 : 0;
  return (
    <div className="grid gap-6" data-testid="fans-page">
      <p className="s">Signups through the fan page and your website.{admin ? "" : " Admins see the addresses."}</p>
      {!counts ? <span className="s">Loading…</span> : (
        <>
          <div className="grid gap-3 tablet:grid-cols-3">
            <Tile label="Signups" value={counts.total} testid="fans-total" />
            <Tile label="Cities" value={cities.filter((c) => c.key !== "No city").length} testid="fans-cities" />
            <Tile label="Signups per show" value={perShow} testid="fans-per-show" />
          </div>
          <section className="grid gap-2"><h2 className="text-lg font-extrabold">By city</h2>
            <Bars rows={cities} testid="fans-by-city" empty="No fans yet." /></section>
          <section className="grid gap-2"><h2 className="text-lg font-extrabold">By show</h2>
            <Bars rows={counts.byShow.map((s) => ({ key: s.showId, label: s.label.replace(/(\d{4}-\d{2}-\d{2})$/, (d) => date(d, { year: true })), count: s.count }))} testid="fans-by-show" empty="No fans have signed up at a show yet." /></section>
        </>
      )}
    </div>
  );
}
