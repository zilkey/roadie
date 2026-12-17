"use client";
/**
 * The shows table of Venue calendars, shared with a venue's Venue events tab (#82, Jeff 2026-11-12: "look and behave like the
 * Venue calendars table, minus the venue"). Columns: the flag and X (Pitch this / Not a fit, admins), the poster, Show (date and
 * time, and the venue and its city unless `showVenue` is off), Act (the bill with its badges, the title when it says more, the
 * ticket link, the main act's genres, the acts' link icons) and Notes (admins: each act's Solo / Band pill above the show's note, and
 * on a pitched show, their response to our ask under it).
 */
import Link from "@/lib/artist";
import { ListView, type ListColumn, type ListGroup } from "@/components/ui";
import { monthLabel } from "@/lib/format";
import { hrefFor, type PitchRow } from "@/components/booking/common";
import { ActLinksLine, HandAdded, EventActs, EventBadges, EventPoster, ShowActions, ShowLineups, ShowNote, ShowResponsePick, TicketLink, type Ev, type LineupAct } from "@/components/booking/VenueEventBits";
import { eventTime, fmtEventDay, showActLinks, titleSaysMore } from "@/lib/venueEvents";
import type { ArtistLinkKey, VenueEventNote } from "@/schema";

export interface CalendarShowsProps {
  shows: Ev[];
  venues: ReadonlyMap<string, { id: string; name: string; address: { city?: string } }>;
  takes: ReadonlyMap<string, VenueEventNote>;
  pitches: readonly Pick<PitchRow, "id" | "status" | "campaignId" | "target">[] | readonly { id: string; status: string; campaignId?: string | null; target?: { kind: string; id: string } }[];
  today: string;
  actGenres: ReadonlyMap<string, string[] | undefined>;
  actLinks: ReadonlyMap<string, Partial<Record<ArtistLinkKey, string>> | undefined>;
  /** Each act's Solo / Band tag and who may change it, for the pills above the note. */
  actLineups: ReadonlyMap<string, LineupAct | undefined>;
  /** When the person last looked (Venue calendars' New chips). */
  since?: string | null;
  showVenue?: boolean;
  admin?: boolean;
}

export function CalendarShowsTable({ shows, venues, takes, pitches, today, actGenres, actLinks, actLineups, since, showVenue = true, admin = true, toolbar }: CalendarShowsProps & { /** The page's filters, in the toolbar above the grid. */ toolbar?: React.ReactNode }) {
  const columns: ListColumn<Ev>[] = [
    ...(admin ? [{ key: "flag", header: "", label: "Pitch this, or not a fit", className: "flag", hideInCard: true, fixed: true, width: 90,
      cell: (e: Ev) => <ShowActions e={e} take={takes.get(e.id)} pitches={pitches as never} venueName={venues.get(e.venueId)?.name ?? "the venue"} /> } satisfies ListColumn<Ev>] : []),
    { key: "poster", header: "", label: "Poster", className: "w-14", hideInCard: true, grid: false, cell: (e) => <EventPoster src={e.imageUrl} alt={e.title} size={48} testid="calendar-show-poster" /> },
    { key: "show", header: "Show", priority: "key", className: "nw", width: 230, text: (e) => `${fmtEventDay(e.date)} ${eventTime(e) ?? ""} ${showVenue ? venues.get(e.venueId)?.name ?? "" : ""}`.trim(), cellTestid: () => "calendar-show-date", cell: (e) => {
      const v = venues.get(e.venueId), time = eventTime(e);
      return <><b>{fmtEventDay(e.date)}</b>{time && <span className="sub">{time}</span>}
        {showVenue && (v ? <span className="sub"><Link href={`${hrefFor("venue", v.id)}?tab=events`} className="font-semibold" data-testid={`calendar-show-venue-${e.id}`}>{v.name}</Link></span> : <span className="dash">—</span>)}
        {showVenue && v?.address.city && <span className="sub whitespace-nowrap" data-testid={`calendar-show-city-${e.id}`}>{v.address.city}</span>}</>;
    } },
    { key: "act", header: "Act", priority: "title", className: "name", width: 320, text: (e) => (e.acts.map((a) => a.name).join(", ") || e.title),
      gridCell: (e) => <EventActs e={e} />,
      cell: (e) => {
      const main = e.acts.find((a) => a.role === "headliner") ?? e.acts[0];
      const g = (main?.actId && actGenres.get(main.actId)) || [];
      return <>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><EventActs e={e} /><EventBadges e={e} today={today} isNew={!!since && e.firstSeenAt > since} /></div>
        {titleSaysMore(e) && <span className="sub">{e.title}</span>}
        {g.length > 0 && <span className="sub" data-testid={`calendar-show-genres-${e.id}`}>{g.slice(0, 3).join(" · ")}</span>}
        {e.ticketUrl && <span className="sub"><TicketLink e={e} /></span>}
        <HandAdded e={e} admin={admin} />
        <ActLinksLine groups={showActLinks(e.acts, actLinks)} eventId={e.id} />
      </>;
    } },
    ...(admin ? [{ key: "note", header: "Notes", priority: "detail", className: "note", width: 260, text: (e: Ev) => takes.get(e.id)?.note ?? "", gridCell: (e: Ev) => takes.get(e.id)?.note ?? "",
      cell: (e: Ev) => <><ShowLineups e={e} acts={actLineups} /><ShowNote e={e} take={takes.get(e.id)} /><ShowResponsePick e={e} take={takes.get(e.id)} /></> } satisfies ListColumn<Ev>] : []),
  ];
  const groups: ListGroup<Ev>[] = [
    { key: "month", label: "Month", of: (e) => ({ key: e.date.slice(0, 7), label: monthLabel(e.date), sort: e.date.slice(0, 7) }) },
    ...(showVenue ? [{ key: "venue", label: "Venue", of: (e: Ev) => { const v = venues.get(e.venueId); return { key: e.venueId, label: v?.name ?? "A venue", sort: v?.name ?? "" }; } }] : []),
  ];
  return <ListView<Ev> pageKey={showVenue ? "booking-calendars" : "venue-calendar"} noun="shows" groups={groups} toolbar={toolbar} label="Upcoming shows" className="wn cal" rows={shows} columns={columns} rowKey={(e) => e.id} rowName={(e) => e.acts.map((a) => a.name).join(", ") || e.title} rowTestid={(e) => `calendar-show-${e.id}`} rowClass={() => "show-row"} />;
}
