"use client";
/**
 * A venue's Events tab (issue #60): the room's upcoming shows as its own calendar lists them, with the bill, a badge when it
 * have an opener slot (the stored openerSlot: guessed at import, set by hand with the badge's x or "+ Opener slot"), and this band's take on each; past shows collapsed
 * below (who plays the room); the calendar source, when it last refreshed, the room's record ("Books openers: often"), and Refresh. No design-canvas board exists for this tab yet: it follows the venue page's cards.
 * Each show has the same pitch flag and Not a fit as Booking's Venue calendars (ShowActions). The upcoming shows are furthest out
 * first, under the same filters as Venue calendars (ShowFilterBar), remembered on their own.
 */
import { AskToEdit } from "./AskToEdit";
import { useMemo, useState } from "react";
import { useArtist, useZone } from "@/lib/artist";
import { useCollection, useDoc, useDocs } from "@/lib/firestore-hooks";
import { Dialog, ErrorBox, ListToolbar, useCommand, NativeSelect, TextArea, TextInput } from "@/components/ui";
import { CardGroup, DetailCard } from "@/components/booking/DetailCards";
import { BOOKS_OPENERS_LABEL, CALENDAR_LABEL, booksOpeners, byWhen, calendarHref, eventTime, fmtClock, fmtEventDay, fmtEventYear, genreOptions, isUpcoming, latestFirst, showListed, titleSaysMore, VENUE_SHOW_FILTER, whenFrom, type ShowFilter } from "@/lib/venueEvents";
import { ShowFilterBar, useShowFilter } from "@/components/booking/ShowFilters";
import { CalendarShowsTable } from "@/components/booking/CalendarShowsTable";
import { isActive } from "@/lib/booking";
import { useOurGenres } from "@/components/booking/useOurGenres";
import { ActName, EventActs, EventBadges, EventPoster, OpenerNote, ShowActions, TicketLink, type Ev, type LineupAct } from "@/components/booking/VenueEventBits";
import { dateInZone } from "@/lib/timezone";
import { CALENDAR_TYPES, PRESETS, type CalendarType, type ActDoc, type Venue, type VenueCalendar, type VenueEvent, type VenueEventNote, type VenueEventSource } from "@/schema";

function ago(iso?: string) {
  if (!iso) return "never";
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 36) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

export function VenueEventsTab({ venue, admin, canEditShared = true }: { venue: Venue & { id: string }; admin: boolean; canEditShared?: boolean }) {
  const { artistId } = useArtist();
  const events = useCollection<VenueEvent>("venueEvents", { where: [["venueId", "==", venue.id]], includeDeleted: true });
  const { doc: health } = useDoc<VenueEventSource>("venueEventSources", venue.id, { includeDeleted: true });
  const notes = useCollection<VenueEventNote>("venueEventNotes", { where: [["artistId", "==", artistId], ["venueId", "==", venue.id]], skip: !admin });
  const takes = useMemo(() => new Map((notes.rows ?? []).map((n) => [n.eventId, n])), [notes.rows]);
  const zone = useZone();
  const today = dateInZone(zone);
  const all = useMemo(() => [...(events.rows ?? [])].sort(byWhen), [events.rows]);
  // Furthest out first, as Venue calendars sorts.
  const upcoming = useMemo(() => all.filter((e) => isUpcoming(e, today)).sort(latestFirst), [all, today]);
  const past = all.filter((e) => e.date < today).reverse();
  const [setup, setSetup] = useState(false);
  const [adding, setAdding] = useState(false);
  const cal = venue.calendar;
  const openers = useMemo(() => whoOpens(all, today), [all, today]);
  const pitches = useCollection<{ status: string; campaignId?: string; target: { kind: string; id: string } }>("pitches", { where: [["artistId", "==", artistId]], skip: !admin });
  // The headliners' looked-up genres: the genre filter, and genre fit when the band has genres of its own.
  const ours = useOurGenres();
  // Every act on the upcoming bills: the headliners' genres (filter, fit) and every act's link icons, as on Venue calendars.
  const actIds = useMemo(() => [...new Set(upcoming.flatMap((e) => e.acts.filter((a) => a.actId).map((a) => a.actId!)))], [upcoming]);
  const acts = useDocs<ActDoc>("acts", actIds);
  const actGenres = useMemo(() => new Map(acts.rows.map((a) => [a.id, a.genres])), [acts.rows]);
  const actLinks = useMemo(() => new Map(acts.rows.map((a) => [a.id, a.links])), [acts.rows]);
  const actLineups = useMemo(() => new Map(acts.rows.map((a) => [a.id, a as LineupAct])), [acts.rows]);
  const genreChoices = useMemo(() => genreOptions(ours, actGenres.values()), [ours, actGenres]);
  // A new key: a filter remembered under the old one was most likely the old "likely" default.
  const [f, setF] = useShowFilter("venueEventsShows2", {}, VENUE_SHOW_FILTER);
  const change = (patch: Partial<ShowFilter>) => setF({ ...f, ...patch });
  const from = whenFrom(today, f.when);
  const openPitches = new Set((pitches.rows ?? []).filter((p) => isActive(p.status)).map((p) => p.id));
  const shown = upcoming.filter((e) => showListed(e, { ...f, hideNotFit: admin && f.hideNotFit, hideFlagged: admin && f.hideFlagged }, {
    from, take: takes.get(e.id)?.take, flagged: !!takes.get(e.id)?.pitchId && openPitches.has(takes.get(e.id)!.pitchId!), acts: actGenres }));

  const filterBar = <ShowFilterBar f={f} onChange={change} genres={genreChoices} canTake={admin} testid="venue-events-filter" defaults={VENUE_SHOW_FILTER} />;

  return (
    <>
      <CardGroup kind="shared">
        <SourceCard venue={venue} cal={cal} health={health} admin={admin} canEdit={canEditShared} onSetup={() => setSetup(true)} />
        {(cal?.type !== "manual" || upcoming.length > 0 || admin) && (
          <DetailCard wide headerExtra={admin ? <button type="button" className="btn ghost sm" onClick={() => setAdding(true)} data-testid="venue-events-new">+ New show</button> : undefined} title={`Upcoming shows${events.rows ? ` (${shown.length === upcoming.length ? upcoming.length : `${shown.length} of ${upcoming.length}`})` : ""}`} testid="venue-events-upcoming">
            {upcoming.length > 0 && shown.length === 0 && <div className="mb-3"><ListToolbar left={filterBar} /></div>}
            {!events.rows ? <div className="s">Loading…</div>
              : upcoming.length === 0 ? <div className="empty" data-testid="venue-events-empty">{cal?.type === "manual" ? "No shows added yet. When the venue posts one (on Instagram, say), add it with + New show." : cal ? "No upcoming shows on the venue's calendar." : "Shows appear here once the venue's calendar is set up."}</div>
              : shown.length === 0 ? <div className="empty" data-testid="venue-events-none">No upcoming shows here match these filters.</div>
              : <div data-testid="venue-events-list"><CalendarShowsTable toolbar={filterBar} shows={shown} venues={new Map([[venue.id, venue]])} takes={takes} pitches={pitches.rows ?? []}
                  today={today} actGenres={actGenres} actLinks={actLinks} actLineups={actLineups} showVenue={false} admin={admin} /></div>}
            {!!upcoming.length && <div className="mt-3"><OpenerNote /></div>}
          </DetailCard>
        )}
        {openers.length > 0 && (
          <DetailCard title="Who opens here" testid="venue-openers" headerExtra={<span className="s">Support acts on the calendar</span>}>
            <div className="grid gap-1">
              {openers.map((o) => (
                <div key={o.key} className="flex flex-wrap items-baseline gap-x-2 text-sm" data-testid={`venue-opener-${o.key}`}>
                  <b><ActName a={o.act} /></b>
                  <span className="s">{o.count} show{o.count === 1 ? "" : "s"} · {o.last >= today ? "next" : "last"} {o.last >= today ? fmtEventDay(o.last) : fmtEventYear(o.last)}</span>
                </div>
              ))}
            </div>
          </DetailCard>
        )}
        {past.length > 0 && (
          <DetailCard title={`Past shows (${past.length})`} testid="venue-events-past">
            <details>
              <summary className="cursor-pointer text-sm font-semibold" data-testid="venue-events-past-toggle">Who has played here</summary>
              <div className="mt-2 grid gap-1">
                {past.map((e) => (
                  <div key={e.id} className="flex flex-wrap items-baseline gap-x-3 text-sm" data-testid={`venue-event-past-${e.id}`}>
                    <b className="whitespace-nowrap">{fmtEventYear(e.date)}</b>
                    <span>{e.acts.length ? e.acts.map((a, i) => <span key={`${i}-${a.name}`}>{i > 0 && ", "}<ActName a={a} /></span>) : e.title}</span>
                  </div>
                ))}
              </div>
            </details>
          </DetailCard>
        )}
      </CardGroup>
      {admin && <CalendarSetup venue={venue} open={setup} onClose={() => setSetup(false)} />}
      {admin && adding && <NewShow venue={venue} onClose={() => setAdding(false)} />}
    </>
  );
}

/**
 * "Who opens here" (#77): the acts seen in support slots at this room, most often first. Each with how many shows and its next one
 * (or, with none coming, its last). Gone shows don't count.
 */
function whoOpens(events: Ev[], today: string) {

  const by = new Map<string, { key: string; act: Ev["acts"][number]; count: number; next?: string; latest: string }>();
  for (const e of events) {
    if (e.status === "gone") continue;
    for (const a of e.acts) {
      if (a.role !== "support" || !a.actId) continue; // acts only: not "with", "& More!"
      const key = a.actId;
      const o = by.get(key) ?? { key, act: a, count: 0, latest: e.date };
      o.count++;
      if (e.date >= today && (!o.next || e.date < o.next)) o.next = e.date;
      if (e.date > o.latest) o.latest = e.date;
      by.set(key, o);
    }
  }
  return [...by.values()].map((o) => ({ ...o, last: o.next ?? o.latest }))
    .sort((x, y) => y.count - x.count || y.latest.localeCompare(x.latest) || x.act.name.localeCompare(y.act.name));
}

function SourceCard({ venue, cal, health, admin, canEdit, onSetup }: { venue: Venue & { id: string }; cal?: VenueCalendar; health: VenueEventSource | null; admin: boolean; canEdit: boolean; onSetup(): void }) {
  const { call, error, busy } = useCommand();
  const href = cal ? calendarHref(cal) : undefined;
  const broken = !!health?.lastError;
  const zero = !broken && health?.lastSuccessAt && health.lastCount === 0;
  return (
    <DetailCard title="Calendar" testid="venue-calendar-card" headerExtra={admin ? (canEdit ? <button type="button" className="btn ghost sm" onClick={onSetup} data-testid="venue-calendar-setup">{cal ? "Change source" : "Set up"}</button> : <AskToEdit testid="calendar-ask-to-edit" />) : undefined}>
      <ErrorBox error={error} />
      {!cal ? <div className="s" data-testid="venue-calendar-none">No calendar set up for this venue.</div>
        : cal.type === "manual" ? <div data-testid="venue-calendar-manual">{cal.note}</div>
        : (
          <div className="grid gap-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span data-testid="venue-calendar-type">{CALENDAR_LABEL[cal.type]}</span>
              {href && <a className="underline text-sm" href={href} target="_blank" rel="noreferrer">Open the calendar ↗</a>}
            </div>
            <div className="s" data-testid="venue-calendar-health">
              {health ? <>Refreshed {ago(health.lastSuccessAt ?? health.lastRunAt)}{health.lastCount !== undefined ? ` · found ${health.lastCount} show${health.lastCount === 1 ? "" : "s"}` : ""}</> : "Not refreshed yet."}
            </div>
            {health?.lastSuccessAt && <div className="s" data-testid="venue-calendar-openers" title="From the shows on its calendar whose bill is settled (past, under 2 weeks out, or a calendar that lists support acts)">Books openers: {BOOKS_OPENERS_LABEL[booksOpeners(health)]}{booksOpeners(health) !== "unknown" ? ` (${Math.round((health.supportShare ?? 0) * 100)}% of ${health.billsSeen} show${health.billsSeen === 1 ? "" : "s"})` : ""}</div>}
            {broken && <div className="d-warn" role="note" data-testid="venue-calendar-error"><span><b>The calendar didn&apos;t load last time.</b> {health!.lastError}</span></div>}
            {zero && <div className="d-warn" role="note" data-testid="venue-calendar-zero"><span>The calendar answered but no shows came through. It may have changed; check the source.</span></div>}
            {!!health?.lastUnparsed && <div className="s" data-testid="venue-calendar-unparsed">{health.lastUnparsed} listing{health.lastUnparsed === 1 ? "" : "s"} had a date Roadie couldn&apos;t read.</div>}
            <div><button type="button" className="btn ghost sm" disabled={busy} data-testid="venue-calendar-refresh" onClick={() => call("venueEvents.refresh", { venueId: venue.id })}>{busy ? "Refreshing…" : "Refresh"}</button></div>
          </div>
        )}
    </DetailCard>
  );
}

// ---------- a show added by hand ----------

/**
 * "+ New show": a show the venue posted somewhere Roadie can't read (Instagram, Facebook), added to its calendar by hand
 * (venueEvents.add). Shared with every band, like the rest of the calendar; "Remove" on the row takes it back off.
 */
function NewShow({ venue, onClose }: { venue: Venue & { id: string }; onClose(): void }) {
  const [date, setDate] = useState("");
  const [start, setStart] = useState("");
  const [title, setTitle] = useState("");
  const [link, setLink] = useState("");
  const { call, error, busy } = useCommand();
  async function add() {
    const r = await call("venueEvents.add", { venueId: venue.id, date, title: title.trim(), ...(start ? { start } : {}), ...(link.trim() ? { ticketUrl: link.trim() } : {}) });
    if (r) onClose();
  }
  return (
    <Dialog open onClose={onClose} title={`New show at ${venue.name}`} testid="venue-event-new">
      <p className="s">For a show the venue posts where Roadie can&apos;t read it, like Instagram. Every band on Roadie sees it.</p>
      <div className="grid gap-2 tablet:grid-cols-2">
        <label className="grid gap-1"><span className="text-sm font-semibold">Date</span><TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="venue-event-new-date" /></label>
        <label className="grid gap-1"><span className="text-sm font-semibold">Start (optional)</span><TextInput type="time" value={start} onChange={(e) => setStart(e.target.value)} data-testid="venue-event-new-start" /></label>
      </div>
      <label className="grid gap-1"><span className="text-sm font-semibold">Who&apos;s playing</span><TextInput value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Act, or Act with Support" data-testid="venue-event-new-title" /></label>
      <label className="grid gap-1"><span className="text-sm font-semibold">Link (optional)</span><TextInput value={link} onChange={(e) => setLink(e.target.value)} placeholder="The post or ticket page" data-testid="venue-event-new-link" /></label>
      <ErrorBox error={error} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn acc" disabled={busy || !date || !title.trim()} onClick={add} data-testid="venue-event-new-add">Add</button>
        <button type="button" className="btn ghost" onClick={onClose} data-testid="venue-event-new-cancel">Cancel</button>
      </div>
    </Dialog>
  );
}

// ---------- setting a calendar up ----------

type Preview = { count: number; unparsed: number; dropped: number; raw: number; events: Omit<VenueEvent, "id" | "venueId" | "source" | "firstSeenAt" | "lastSeenAt">[]; notes?: string; calendar?: VenueCalendar };

const URL_FIELD: Partial<Record<CalendarType, "url" | "baseUrl" | "siteId" | "slug" | "organizerId" | "feedId" | "note">> = {
  squarespace: "url", posters: "url", sociablekit: "feedId", ics: "url", jsonld: "url", plot: "url", wix: "url", selectors: "url", tribe: "baseUrl", aeg: "siteId", "venue-network": "slug", eventbrite: "organizerId", manual: "note",
};
const FIELD_LABEL = { url: "Calendar URL", baseUrl: "Site address", siteId: "AEG site id", slug: "venue.network slug", organizerId: "Eventbrite organizer id", feedId: "SociableKit feed id (data-embed-id)", note: "What the venue has instead" };

/** Pick how the calendar is read, try it (Gemini proposes selectors for a plain page), look at the rows, then Save. */
function CalendarSetup({ venue, open, onClose }: { venue: Venue & { id: string }; open: boolean; onClose(): void }) {
  const start = venue.calendar;
  const [type, setType] = useState<CalendarType>(start?.type ?? "selectors");
  const [main, setMain] = useState<string>(() => (start ? String((start as Record<string, unknown>)[URL_FIELD[start.type]!] ?? "") : venue.website ?? ""));
  const [category, setCategory] = useState(start?.type === "tribe" ? start.category ?? "" : "");
  const [images, setImages] = useState(start?.type === "posters" ? start.images ?? "" : "");
  const sel = start?.type === "selectors" ? start : undefined;
  const [preset, setPreset] = useState<string>(sel?.preset ?? "");
  const [selectors, setSelectors] = useState(sel?.item ? JSON.stringify({ item: sel.item, fields: sel.fields, ...(sel.dateFormat ? { dateFormat: sel.dateFormat } : {}) }, null, 1) : "");
  const f = start && "filter" in start ? start.filter : undefined;
  const [venueName, setVenueName] = useState(f?.venueName ?? "");
  const [include, setInclude] = useState(f?.include ?? "");
  const [exclude, setExclude] = useState(f?.exclude ?? "");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const { call, error, busy } = useCommand();

  function build(): VenueCalendar | null {
    setParseError(null);
    const filter = { ...(venueName.trim() ? { venueName: venueName.trim() } : {}), ...(include.trim() ? { include: include.trim() } : {}), ...(exclude.trim() ? { exclude: exclude.trim() } : {}) };
    const fl = Object.keys(filter).length ? { filter } : {};
    const v = main.trim();
    switch (type) {
      case "manual": return { type, note: v };
      case "tribe": return { type, baseUrl: v, ...(category.trim() ? { category: category.trim() } : {}), ...fl };
      case "aeg": return { type, siteId: v, ...fl };
      case "venue-network": return { type, slug: v, ...fl };
      case "eventbrite": return { type, organizerId: v, ...fl };
      case "sociablekit": return { type, feedId: v, ...fl };
      case "posters": return { type, url: v, ...(images.trim() ? { images: images.trim() } : {}), ...fl };
      case "selectors": {
        let s: Record<string, unknown> = {};
        if (selectors.trim()) { try { s = JSON.parse(selectors); } catch { setParseError("The selectors aren't valid JSON."); return null; } }
        return { type, url: v, ...(preset ? { preset: preset as (typeof PRESETS)[number] } : {}), ...s, ...fl } as VenueCalendar;
      }
      default: return { type, url: v, ...fl } as VenueCalendar;
    }
  }
  async function suggest() {
    const r = await call<Preview>("venueEvents.suggestSelectors", { venueId: venue.id, url: main.trim() });
    if (!r?.calendar || r.calendar.type !== "selectors") return;
    setSelectors(JSON.stringify({ item: r.calendar.item, fields: r.calendar.fields, ...(r.calendar.dateFormat ? { dateFormat: r.calendar.dateFormat } : {}) }, null, 1));
    setPreview(r);
  }
  async function tryIt() { const c = build(); if (c && c.type !== "manual") setPreview((await call<Preview>("venueEvents.preview", { venueId: venue.id, calendar: c })) ?? null); }
  async function save() {
    const c = build();
    if (!c) return;
    if (!(await call("venues.setCalendar", { id: venue.id, calendar: c }))) return;
    if (c.type !== "manual") await call("venueEvents.refresh", { venueId: venue.id });
    onClose();
  }

  return (
    <Dialog open={open} onClose={onClose} title={`${venue.name}'s calendar`} testid="calendar-setup">
      <p className="s">Shared with every band on Roadie. Roadie reads this calendar when someone presses Refresh.</p>
      <label className="grid gap-1"><span className="text-sm font-semibold">How it&apos;s read</span>
        <NativeSelect value={type} onChange={(e) => { setType(e.target.value as CalendarType); setPreview(null); }} data-testid="calendar-type">
          {CALENDAR_TYPES.map((t) => <option key={t} value={t}>{CALENDAR_LABEL[t]}</option>)}
        </NativeSelect>
      </label>
      <label className="grid gap-1"><span className="text-sm font-semibold">{FIELD_LABEL[URL_FIELD[type]!]}</span>
        <TextInput value={main} onChange={(e) => setMain(e.target.value)} data-testid="calendar-main" />
      </label>
      {type === "tribe" && <label className="grid gap-1"><span className="text-sm font-semibold">Category (optional)</span><TextInput value={category} onChange={(e) => setCategory(e.target.value)} /></label>}
      {type === "posters" && <label className="grid gap-1"><span className="text-sm font-semibold">Which images are posters (CSS, optional)</span><TextInput value={images} onChange={(e) => setImages(e.target.value)} placeholder="img.poster" data-testid="calendar-images" /></label>}
      {type === "selectors" && (
        <>
          <label className="grid gap-1"><span className="text-sm font-semibold">Shared template</span>
            <NativeSelect value={preset} onChange={(e) => setPreset(e.target.value)} data-testid="calendar-preset">
              <option value="">None: this page&apos;s own selectors</option>
              {PRESETS.map((p) => <option key={p} value={p}>{p}</option>)}
            </NativeSelect>
          </label>
          {!preset && (
            <div className="grid gap-1">
              <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">Selectors</span>
                <button type="button" className="btn ghost sm" disabled={busy || !main.trim()} onClick={suggest} data-testid="calendar-suggest">{busy ? "Asking Gemini…" : "Suggest with Gemini"}</button></div>
              <TextArea className="font-mono text-xs" rows={7} value={selectors} onChange={(e) => setSelectors(e.target.value)} data-testid="calendar-selectors" />
            </div>
          )}
        </>
      )}
      {type !== "manual" && (
        <div className="grid gap-2 tablet:grid-cols-3">
          <label className="grid gap-1"><span className="text-sm font-semibold">Room name on the page</span><TextInput value={venueName} onChange={(e) => setVenueName(e.target.value)} placeholder="Only for shared pages" /></label>
          <label className="grid gap-1"><span className="text-sm font-semibold">Keep titles matching</span><TextInput value={include} onChange={(e) => setInclude(e.target.value)} placeholder="music|live" /></label>
          <label className="grid gap-1"><span className="text-sm font-semibold">Drop titles matching</span><TextInput value={exclude} onChange={(e) => setExclude(e.target.value)} placeholder="trivia|yoga" /></label>
        </div>
      )}
      <ErrorBox error={parseError ?? error} />
      {preview && (
        <div className="grid gap-1" data-testid="calendar-preview">
          <span className="text-sm font-semibold">{preview.count} show{preview.count === 1 ? "" : "s"} found{preview.unparsed ? `, ${preview.unparsed} with dates Roadie couldn't read` : ""}{preview.dropped ? `, ${preview.dropped} left out (not music, or another room)` : ""}</span>
          {preview.notes && <span className="s">Gemini: {preview.notes}</span>}
          <div className="max-h-64 overflow-auto rounded-control border border-[var(--divider)] text-sm">
            {preview.events.map((e) => <div key={e.sourceId} className="border-b border-[var(--divider)] px-2 py-1"><b>{fmtEventDay(e.date)}</b> {fmtClock(e.start)} · {e.acts.length ? e.acts.map((a) => `${a.name}${a.role === "support" ? " (support)" : ""}`).join(", ") : e.title}</div>)}
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {type !== "manual" && <button type="button" className="btn ghost" disabled={busy || !main.trim()} onClick={tryIt} data-testid="calendar-try">Try it</button>}
        <button type="button" className="btn acc" disabled={busy || !main.trim()} onClick={save} data-testid="calendar-save">Save</button>
        <button type="button" className="btn ghost" onClick={onClose} data-testid="calendar-cancel">Cancel</button>
      </div>
    </Dialog>
  );
}
