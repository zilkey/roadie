"use client";
import { useArtist, useArtistRouter, useZone } from "@/lib/artist";
import { Suspense, useEffect, useRef } from "react";
import { useProfile } from "@/lib/auth";
import { PageHeader, TabBar, useTabParam } from "@/components/ui";
import { DraftsStrip, NewRecordButton } from "@/components/drafts/RecordDraft";
import { todayStr } from "@/lib/booking";
import { MEMBER_SHOW_FILTERS, SHOW_FILTERS, SHOW_FILTER_LABEL, showTabFor, type ShowFilter } from "@/lib/shows";
import { useBand } from "@/components/shows/common";
import { ShowTable } from "@/components/shows/ShowTables";
import { WelcomeEmpty } from "@/components/WelcomeEmpty";

export default function ShowsPage() { return <Suspense><Shows /></Suspense>; }

/**
 * The shows list: the page header (Shows, New show), a tab per kind of show (Upcoming, Played, ...) kept in `?tab=` so a
 * reload, a shared link and Back land on it, then one table. Each tab keeps its own scroll position. The reference list
 * page for the UI kit.
 */
function Shows() {
  const p = useProfile();
  const b = useBand();
  const showFields = useArtist().doc?.showFields;
  const member = p.role === "member";
  const { musicianId } = useArtist();
  const filters = member ? MEMBER_SHOW_FILTERS : SHOW_FILTERS;
  const [filter, setFilter] = useTabParam<ShowFilter>(filters);
  const router = useArtistRouter();
  // A link with the tab in the hash (#played: older links, and Roadie's routes) lands on it too.
  useEffect(() => {
    const sync = () => {
      const h = window.location.hash.slice(1);
      if ((filters as readonly string[]).includes(h)) router.replace(h === filters[0] ? "/shows" : `/shows?tab=${h}`);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [filters]); // eslint-disable-line react-hooks/exhaustive-deps
  const scrolls = useRef<Partial<Record<ShowFilter, number>>>({});
  useEffect(() => { window.scrollTo(0, scrolls.current[filter] ?? 0); }, [filter]);
  function pick(f: ShowFilter) {
    scrolls.current[filter] = window.scrollY;
    setFilter(f);
  }
  const zone = useZone();
  const today = todayStr(zone);
  const inTab = (s: (typeof b.shows)[number], f: ShowFilter) => showTabFor(s, today, member ? { musicianId } : null) === f;
  const count = (f: ShowFilter) => b.shows.filter((s) => inTab(s, f)).length;
  // Upcoming soonest first; the rest most recent first.
  const shown = b.shows.filter((s) => inTab(s, filter))
    .sort((a, c) => (filter === "upcoming" ? a.date.localeCompare(c.date) : c.date.localeCompare(a.date)));
  const newShow = p.role === "admin" ? <NewRecordButton kind="shows" testid="new-show-btn" /> : undefined;
  // No shows at all: only the welcome card, no filter or list.
  if (!b.loading && b.shows.length === 0) {
    return (
      <WelcomeEmpty section="shows" variant={1} title="Welcome to Shows!"
        body={p.role === "admin"
          ? "Every gig lives here: dates, venues, who's playing, set times and what you got paid. Add your next show and it can go straight onto the band calendar."
          : "Every gig lives here: dates, venues, who's playing and set times. Once the band books one, it'll show up here."}
        actions={newShow} />
    );
  }
  return (
    <div className="grid gap-6" data-testid="shows-page">
      <PageHeader title="Shows" center primary={newShow} />
      {p.role === "admin" && <DraftsStrip kind="shows" />}
      <TabBar<ShowFilter> testid="shows-filter" label="Shows" value={filter} onChange={pick}
        options={filters.map((f) => [f, b.loading ? SHOW_FILTER_LABEL[f] : `${SHOW_FILTER_LABEL[f]} · ${count(f)}`])} />
      {!b.loading && <ShowTable tab={filter} shows={shown} setlists={b.setlists} admin={p.role === "admin"} fields={showFields ?? []} />}
    </div>
  );
}
