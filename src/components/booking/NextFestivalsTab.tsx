"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link, { useArtist } from "@/lib/artist";
import { BookedItDialog } from "@/components/booking/BookedItForm";
import { PitchStatusEdit } from "@/components/booking/PitchStatusEdit";
import { hrefFor, type PitchRow, type useBooking } from "@/components/booking/common";
import { DataTable, EmptyState, ErrorBox, TableLoading, type DataColumn } from "@/components/ui";
import { runCommand } from "@/lib/commands";
import { fmtDate } from "@/lib/booking";
import type { CampaignKey } from "@/lib/campaigns";
import { NEXT_FESTIVALS, isUnpitched, type NextFestival, type NextFestivals } from "@/lib/nextFestivals";

type Ranked = NextFestival & { rank: number };
const score = (n: number) => n.toFixed(2);
const Dash = () => <span className="dash">—</span>;
const dates = (r: NextFestival) => r.startDate ? `${fmtDate(r.startDate)}${r.endDate && r.endDate !== r.startDate ? `–${fmtDate(r.endDate)}` : ""}` : null;

/**
 * A campaign's Next 10 tab: the festivals to work on next, best score first (campaigns.nextFestivals, which reads the towns'
 * places on the server). Marking one pitched takes it off at once, and the list is asked for again, so the next one moves up.
 */
export function NextFestivalsTab({ b, campaign, pitches }: { b: ReturnType<typeof useBooking>; campaign: CampaignKey; /** The campaign's pitches, live. */ pitches: PitchRow[] }) {
  const { doc } = useArtist();
  const [data, setData] = useState<NextFestivals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [booking, setBooking] = useState<PitchRow | null>(null);
  // Everything a score comes from: a change to any of it asks again.
  const version = useMemo(() => {
    const editions = new Map(b.editions.map((e) => [e.id, e])), festivals = new Map(b.festivals.map((f) => [f.id, f]));
    return JSON.stringify([doc?.homeTown, doc?.genres, pitches.filter((p) => p.target.kind === "edition" && isUnpitched(p.status)).map((p) => {
      const e = editions.get(p.target.id);
      return [p.id, p.status, e?.rev, e && festivals.get(e.festivalId)?.rev];
    })]);
  }, [b.editions, b.festivals, pitches, doc?.homeTown, doc?.genres]);
  const ask = useRef(0);
  useEffect(() => {
    if (b.loading) return;
    const n = ++ask.current; // only the newest answer counts
    runCommand<NextFestivals>("campaigns.nextFestivals", { id: campaign })
      .then((r) => { if (n === ask.current) { setData(r); setError(null); } })
      .catch((e: Error) => { if (n === ask.current) setError(e.message); });
  }, [version, campaign, b.loading]);

  const byId = useMemo(() => new Map(pitches.map((p) => [p.id, p])), [pitches]);
  const rows: Ranked[] = (data?.rows ?? []).filter((r) => isUnpitched(byId.get(r.pitchId)?.status ?? "")).map((r, i) => ({ ...r, rank: i + 1 }));

  const name = (r: Ranked) => <>
    <Link href={hrefFor("festival", r.festivalId)} className="nm" data-testid={`next-name-${r.editionId}`}>{r.name}</Link>
    <span className="sub"><Link href={`/booking/pitches/${r.pitchId}`} data-testid={`next-pitch-${r.editionId}`}>{r.year} pitch</Link></span>
  </>;
  const miles = (r: Ranked) => r.miles !== null ? `${r.miles.toLocaleString("en-US")} mi` : data?.homeFound && r.town ? "Distance unknown" : null;
  const status = (r: Ranked) => <PitchStatusEdit testid={`next-status-${r.editionId}`} pitch={byId.get(r.pitchId)!} onBooked={setBooking} />;
  const num = (key: "genre" | "location" | "date" | "total", header: string, title: string): DataColumn<Ranked> => ({
    key: `score-${key}`, header, title, align: "end", cell: (r) => key === "total" ? <b>{score(r.scores.total)}</b> : score(r.scores[key]), cellTestid: (r) => `next-${key}-${r.editionId}`,
  });
  const columns: DataColumn<Ranked>[] = [
    { key: "rank", header: "#", label: "Rank", align: "end", cell: (r) => r.rank, cellTestid: (r) => `next-rank-${r.editionId}` },
    { key: "name", header: "Festival", className: "name", priority: "title", cell: name },
    { key: "town", header: "Town", className: "nw", cell: (r) => r.town ? <>{r.town}{miles(r) && <span className="sub">{miles(r)}</span>}</> : <Dash />, cellTestid: (r) => `next-town-${r.editionId}` },
    { key: "dates", header: "Dates", className: "nw", cell: (r) => dates(r) ?? <Dash />, cellTestid: (r) => `next-dates-${r.editionId}` },
    { key: "genres", header: "Genres", cell: (r) => r.genres ?? <Dash />, cellTestid: (r) => `next-genres-${r.editionId}` },
    num("genre", "Genre", "How well its genres fit the band's, 0 to 1"),
    num("location", "Location", "How close it is to the band's home town, 0 to 1"),
    num("date", "Date", "How soon it is, 0 to 1"),
    num("total", "Total", "Genre, location and date added up, out of 3"),
    { key: "status", header: "Status", className: "nw", priority: "status", cell: status },
  ];
  // The phone card says everything the table does: the three scores are the point of the list.
  const card = (r: Ranked) => <>
    <div className="dt-card-head">
      <div className="dt-card-title"><span data-testid={`next-rank-${r.editionId}`}>{r.rank}</span>. {name(r)}</div>
      <div className="dt-card-status">{status(r)}</div>
    </div>
    <span className="sub" data-testid={`next-town-${r.editionId}`}>{[r.town, miles(r)].filter(Boolean).join(" · ") || "No town"}</span>
    <span className="sub" data-testid={`next-dates-${r.editionId}`}>{dates(r) ?? "No dates yet"}</span>
    {r.genres && <span className="sub" data-testid={`next-genres-${r.editionId}`}>{r.genres}</span>}
    <dl className="dt-card-facts">
      {([["genre", "Genre"], ["location", "Location"], ["date", "Date"], ["total", "Total"]] as const).map(([k, l]) => (
        <div key={k} className="num"><dt>{l}</dt><dd data-testid={`next-${k}-${r.editionId}`}>{k === "total" ? <b>{score(r.scores.total)}</b> : score(r.scores[k])}</dd></div>
      ))}
    </dl>
  </>;
  const settings = <Link href="/admin/artist#home-town" className="link" data-testid="next-home-link">Settings</Link>;

  return (
    <div className="grid min-w-0 gap-3" data-testid="next-festivals">
      <ErrorBox error={error} />
      {!data ? !error && <TableLoading /> : <>
        {!data.homeTown ? <p className="s m-0" role="status" data-testid="next-no-home">Location scores 0 until you add the band&apos;s home town in {settings}.</p>
          : !data.homeFound && <p className="s m-0" role="status" data-testid="next-home-unknown">Roadie couldn&apos;t find {data.homeTown} on the map, so location scores 0. Check the home town in {settings}.</p>}
        <DataTable<Ranked> label="Next festivals to focus on" testid="next-table" rows={rows} columns={columns} rowKey={(r) => r.pitchId} rowTestid={(r) => `next-row-${r.editionId}`} card={card}
          empty={<EmptyState testid="next-empty" title="No festivals left to pitch." body="Every festival in this campaign is pitched, over, or past its confirmed deadline." />} />
        {rows.length > 0 && <p className="s" data-testid="next-caption">{data.total > NEXT_FESTIVALS ? `The top ${NEXT_FESTIVALS} of ${data.total} festivals not pitched yet.` : "Every festival not pitched yet."} Each scores 0 to 1 for genre fit, for how close it is{data.homeTown ? ` to ${data.homeTown}` : ""} and for how soon it is.</p>}
      </>}
      <BookedItDialog pitch={booking} onClose={() => setBooking(null)} />
    </div>
  );
}
