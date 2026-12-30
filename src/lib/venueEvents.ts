/** Venue calendars on the client (issue #60): labels, the opener-chance guess and the room's record, shared with the server's post-step. */
import { ARTIST_LINKS, type Act, type ArtistLinkKey, type CalendarType, type VenueCalendar, type VenueEvent } from "@/schema";
import { longDate as fmtLongDate, longDateYear } from "./format";

export const CALENDAR_LABEL: Record<CalendarType, string> = {
  squarespace: "Squarespace events", tribe: "The Events Calendar (WordPress)", ics: "iCal feed", jsonld: "Event data on the page (JSON-LD)",
  aeg: "AEG Presents", plot: "Plot", "venue-network": "venue.network", wix: "Wix events", eventbrite: "Eventbrite", sociablekit: "Facebook events (SociableKit widget)", posters: "Poster images (read by Gemini)",
  selectors: "Calendar page (read with selectors)", manual: "No calendar Roadie can read",
};

/** Where a person can look at the calendar themselves. */
export function calendarHref(c: VenueCalendar): string | undefined {
  switch (c.type) {
    case "tribe": return `${c.baseUrl.replace(/\/$/, "")}/events/`;
    case "aeg": return undefined;
    case "venue-network": return undefined;
    case "eventbrite": return `https://www.eventbrite.com/o/${c.organizerId}`;
    case "manual": return undefined;
    case "sociablekit": return undefined;
    default: return c.url.replace(/\?format=json$/, "");
  }
}

// ---------- might this show need an opener? ----------

/** Fewer settled bills than this and the room's own record says nothing. */
export const MIN_BILLS = 6;
/** What a room's record says, from the share of its settled bills that had a support act. */
export type BooksOpeners = "often" | "sometimes" | "rarely" | "unknown";
export const BOOKS_OPENERS_LABEL: Record<BooksOpeners, string> = { often: "often", sometimes: "sometimes", rarely: "rarely", unknown: "not enough shows yet" };
export function booksOpeners(stats?: { supportShare?: number; billsSeen?: number } | null): BooksOpeners {
  if (!stats || stats.supportShare === undefined || (stats.billsSeen ?? 0) < MIN_BILLS) return "unknown";
  return stats.supportShare >= 0.5 ? "often" : stats.supportShare >= 0.2 ? "sometimes" : "rarely";
}

/** Tribute and theme nights, DJ nights, open mics, residencies, "an evening with", recreations: no opener wanted. */
const THEMED: [RegExp, string][] = [
  [/\btribute|\bsalute to\b|\b(?:plays|playing) (?:the )?music of\b|\bthe music of\b/i, "Looks like a tribute night"],
  [/\brecreat(?:ing|es?|ion)\b|\brevisited\b|\breprise\b/i, "Looks like a recreation of another show"],
  [/\bnite\b|\brave\b/i, "Looks like a theme night"],
  [/\bdj\b|\bopen decks\b/i, "Looks like a DJ night"],
  [/\bopen mic\b/i, "An open mic"],
  [/\bresidency\b/i, "Part of a residency"],
  [/\ban evening with\b/i, "\u201cAn evening with\u201d: usually no opener"],
];
const RUN = /\bnight [1-9]\b|\b(?:two|three|four|2|3|4)[- ](?:night|day)\b|\b(?:two|three|2|3) nights\b/i;

/** What a signal sees: the show, the room's record and the day it is (the artist's zone). Later signals add to this. */
export interface OpenerCtx {
  stats?: { supportShare?: number; billsSeen?: number } | null; today: string; daysOut: number;
  /** Genre fit (#79): our genres, and each act's looked-up genres by act id (acts/{id}.genres, lowercase). */
  genres?: { ours: readonly string[]; acts: ReadonlyMap<string, readonly string[] | undefined> } | null;
}
export type OpenerEvent = Pick<VenueEvent, "acts" | "bill" | "title" | "date" | "status"> & Partial<Pick<VenueEvent, "supportTba" | "nights">>;
/** One reason: points for (+) or against (−) an open opener slot. "stop" settles it (cancelled, gone, past). */
export interface OpenerSignal { points: number; reason: string; stop?: boolean }
export type OpenerChance = "likely" | "maybe" | "unlikely";

const days = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/**
 * Each signal looks at the show alone and returns a reason or nothing. Add a signal (genre fit, the band on tour nearby) by adding
 * a function here, and its context to OpenerCtx: the score and the badge pick it up.
 */
export const OPENER_SIGNALS: ((e: OpenerEvent, c: OpenerCtx) => OpenerSignal | null)[] = [
  (e) => e.status === "cancelled" ? { points: -99, reason: "Cancelled", stop: true } : e.status === "gone" ? { points: -99, reason: "No longer on the venue\u2019s calendar", stop: true } : null,
  (_e, c) => c.daysOut < 0 ? { points: -99, reason: "Already happened", stop: true } : null,
  (e) => {
    if (e.acts.some((a) => a.role !== "headliner")) return { points: -3, reason: "Support already listed" };
    if (e.supportTba) return { points: 3, reason: "Support still to be announced" };
    return e.bill === "full"
      ? { points: 2, reason: "No support listed, and this calendar lists support acts" }
      : { points: 1, reason: e.acts.length ? "One act listed" : "No support listed" };
  },
  (_e, c) => {
    const b = booksOpeners(c.stats);
    return b === "often" ? { points: 1, reason: "The room books openers often" } : b === "rarely" ? { points: -1, reason: "The room rarely books openers" } : null;
  },
  (e) => { const t = THEMED.find(([re]) => re.test(e.title)); return t ? { points: -2, reason: t[1] } : null; },
  (e) => (e.nights ?? 1) > 1 || RUN.test(e.title) ? { points: -1, reason: "Part of a multi-night run" } : null,
  (_e, c) => c.daysOut < 14 ? { points: -3, reason: "Under 2 weeks out" } : c.daysOut >= 21 && c.daysOut <= 70 ? { points: 1, reason: "3\u201310 weeks out, a good time to ask" } : null,
];

/** A genre as its lowercase words: "Indie-Rock" is ["indie", "rock"]. */
export const genreWords = (g: string) => g.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Two genres fit when one's words are all in the other: "folk" fits "indie folk", "indie rock" doesn't fit "indie folk". */
export const genreFits = (a: string, b: string) => {
  const [x, y] = [genreWords(a), genreWords(b)].sort((p, q) => p.length - q.length);
  return x.length > 0 && x.every((w) => y.includes(w));
};
/** The headliner's looked-up genres that fit ours, in theirs' order. */
export function genreFit(e: Pick<VenueEvent, "acts">, g: OpenerCtx["genres"]): string[] {
  if (!g?.ours.length) return [];
  const theirs = e.acts.filter((a) => a.role === "headliner" && a.actId).flatMap((a) => g.acts.get(a.actId!) ?? []);
  return [...new Set(theirs.filter((t) => g.ours.some((o) => genreFits(o, t))))];
}
const STEP_UP: Record<OpenerChance, OpenerChance> = { unlikely: "maybe", maybe: "likely", likely: "likely" };

/**
 * A guess from the listing: likely, maybe or unlikely that the show still has room for an opener, and why. A headliner whose
 * genres fit ours moves the show up a step (unlikely to maybe, maybe to likely): an opener that fits the bill is an easier yes.
 */
export function openerChance(e: OpenerEvent, stats: OpenerCtx["stats"] | undefined, today: string, genres?: OpenerCtx["genres"]): { chance: OpenerChance; score: number; reasons: string[] } {
  const ctx: OpenerCtx = { stats, today, daysOut: days(today, e.date), genres };
  const got: OpenerSignal[] = [];
  for (const sig of OPENER_SIGNALS) {
    const s = sig(e, ctx);
    if (!s) continue;
    if (s.stop) return { chance: "unlikely", score: s.points, reasons: [s.reason] };
    got.push(s);
  }
  const score = got.reduce((n, s) => n + s.points, 0);
  const chance: OpenerChance = score >= 3 ? "likely" : score >= 1 ? "maybe" : "unlikely";
  const fit = genreFit(e, genres);
  if (!fit.length) return { chance, score, reasons: got.map((s) => s.reason) };
  return { chance: STEP_UP[chance], score, reasons: [...got.map((s) => s.reason), `Genre fit: they play ${fit.join(", ")}, like us`] };
}

// ---------- on tour (#79) ----------

/** Shows this many days apart or closer count as one swing through Colorado. */
export const TOUR_WINDOW_DAYS = 21;
/** A Colorado room (the "On tour" chip counts only these): state "CO" or "Colorado". */
export const isColorado = (state?: string) => !!state && /^(?:co|colorado)$/i.test(state.trim());
/**
 * On tour: for each of one act's headline shows, how many different rooms it headlines within TOUR_WINDOW_DAYS of that show,
 * the show's own room included. 2 or more is a run through the state, which usually needs a local opener in each town.
 */
export function tourStops(shows: { id: string; venueId: string; date: string }[], window = TOUR_WINDOW_DAYS): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of shows) out.set(s.id, new Set(shows.filter((o) => Math.abs(days(s.date, o.date)) <= window).map((o) => o.venueId)).size);
  return out;
}

/** Is this show a themed night (for the room's record, which leaves them out)? */
export const isThemed = (title: string) => THEMED.some(([re]) => re.test(title));

/**
 * A room's own record, computed at refresh: of its settled bills, the share that had a support act. A bill is settled when the
 * calendar lists full bills, or the show is past or under 2 weeks out (Colorado rooms add the opener late). Cancelled, gone,
 * themed and act-less shows don't count.
 */
export function roomStats(events: Pick<VenueEvent, "acts" | "bill" | "title" | "date" | "status">[], today: string): { supportShare?: number; billsSeen: number } {
  const settled = events.filter((e) => e.status !== "cancelled" && e.status !== "gone" && e.acts.length > 0 && !isThemed(e.title) && (e.bill === "full" || days(today, e.date) < 14));
  const withSupport = settled.filter((e) => e.acts.some((a) => a.role !== "headliner")).length;
  return { billsSeen: settled.length, ...(settled.length ? { supportShare: Math.round((withSupport / settled.length) * 100) / 100 } : {}) };
}

// ---------- how a show reads (the venue Events tab and Booking's Venue calendars tab) ----------

/** "Sat, Mar 14" for a YYYY-MM-DD date (a calendar day, so no zone math). */
export const fmtEventDay = (d: string) => fmtLongDate(d);
/** "Sat, Feb 8, 2020" (past shows). */
export const fmtEventYear = (d: string) => longDateYear(d);
/** "8 PM", "7:30 PM" for HH:MM; "" for none. */
export function fmtClock(t?: string) {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}
/** "8 PM · doors 7 PM", either part when only one is known. */
export const eventTime = (e: { start?: string; doors?: string }) =>
  [e.start && fmtClock(e.start), e.doors && `doors ${fmtClock(e.doors)}`].filter(Boolean).join(" · ");

/** The headliners and everyone else, for "Headliner with Support, Support". */
export function billParts(acts: Act[]) {
  return { head: acts.filter((a) => a.role === "headliner").map((a) => a.name), rest: acts.filter((a) => a.role !== "headliner").map((a) => a.name) };
}

/** Show the listed title under the acts only when it says more than their names ("Album release", a tour name). */
export function titleSaysMore(e: { title: string; acts: Act[] }) {
  if (!e.acts.length) return false;
  const extra = e.acts.reduce((t, a) => t.split(a.name).join(" "), e.title).replace(/\b(?:w|with|and|plus|feat|ft|featuring|special guests?)\b/gi, " ").replace(/[^\p{L}\p{N}]+/gu, "");
  return extra.length > 2;
}

/** Soonest first: by date, then start time (a show with no time sorts first on its day). */
export const byWhen = (a: { date: string; start?: string }, b: { date: string; start?: string }) =>
  (a.date + (a.start ?? "")).localeCompare(b.date + (b.start ?? ""));

/** Still to come and still listed: today or later (the artist's zone) and not dropped off the venue's calendar. */
export const isUpcoming = (e: { date: string; status?: string }, today: string) => e.date >= today && e.status !== "gone";

/**
 * Venue calendars' next read limit. The pills and region filter on the client, so a page can come up short: the live query then
 * grows, doubling (a sparse filter takes a few reads, not dozens, each one a fresh snapshot and render), until `want` shows match or
 * the calendars run out. `read` is how many shows the server returned for `limit`, or null while its answer is still coming; a
 * cache answer must count as null, since it holds only what the last, smaller read left behind and would look like the end.
 */
export function nextCalendarLimit(limit: number, read: number | null, matched: number, want: number): number {
  if (read === null || read < limit || matched >= want) return limit;
  return limit * 2;
}

/** Furthest out first (a slot six months out is likelier to pitch than one in a few days): byWhen backwards. */
export const latestFirst = (a: { date: string; start?: string }, b: { date: string; start?: string }) => byWhen(b, a);

/** The "When" filter on Venue calendars and a venue's Events tab: shows at least three or six months out, or any time. */
export type CalendarWhen = "any" | "3m" | "6m";
export const CALENDAR_WHEN: [CalendarWhen, string][] = [["any", "All times"], ["3m", "3 months out or more"], ["6m", "6 months out or more"]];
/** The date `months` on from `today` ("YYYY-MM-DD"). A month on from Jan 31 is the last day of February. */
export function addMonths(today: string, months: number): string {
  const [y, m, d] = today.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}
/** The first date a "When" choice shows: today for any time, else three or six months on. */
export function whenFrom(today: string, when: CalendarWhen): string {
  return when === "any" ? today : addMonths(today, when === "3m" ? 3 : 6);
}

/** Which shows: the ones with an opener slot (VenueEvent.openerSlot), or all of them. */
export type ShowChance = "likely" | "all";
export const SHOW_CHANCE: [ShowChance, string][] = [["likely", "Likely needs an opener"], ["all", "All shows"]];
/**
 * The show filters both lists share. They add up: a show is listed only when it passes every one.
 * `genres` are the main act's (headliner's) genres to keep, any of them; none picked is no genre filter.
 */
export interface ShowFilter { show: ShowChance; hideNotFit: boolean; hideFlagged: boolean; genres: string[]; when: CalendarWhen }
export const DEFAULT_SHOW_FILTER: ShowFilter = { show: "likely", hideNotFit: true, hideFlagged: false, genres: [], when: "any" };
/** One venue's own Venue events tab: every show by default (Jeff 2026-11-21: "likely" hid every show at a room that lists one act a night). */
export const VENUE_SHOW_FILTER: ShowFilter = { ...DEFAULT_SHOW_FILTER, show: "all" };
/** A remembered filter, with anything unknown (an older shape) back to the default (`base`). */
export function readShowFilter(v: unknown, base: ShowFilter = DEFAULT_SHOW_FILTER): ShowFilter {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    show: SHOW_CHANCE.some(([k]) => k === o.show) ? o.show as ShowChance : base.show,
    hideNotFit: typeof o.hideNotFit === "boolean" ? o.hideNotFit : base.hideNotFit,
    hideFlagged: typeof o.hideFlagged === "boolean" ? o.hideFlagged : base.hideFlagged,
    genres: Array.isArray(o.genres) ? o.genres.filter((g): g is string => typeof g === "string" && !!g) : [],
    when: CALENDAR_WHEN.some(([k]) => k === o.when) ? o.when as CalendarWhen : base.when,
  };
}

/**
 * The show filters in a URL, so a link sends the exact list: ?show=all (likely is the default and leaves it out), ?notfit=show
 * (hiding them is the default), ?flagged=hide (showing them is the default), ?genre= once per genre and ?when=3m|6m. Anything
 * unknown is the default.
 */
export function showFilterFromParams(p: URLSearchParams): ShowFilter {
  return readShowFilter({ show: p.get("show"), hideNotFit: p.get("notfit") !== "show", hideFlagged: p.get("flagged") === "hide", genres: p.getAll("genre"), when: p.get("when") });
}
/** Write `f` into `u` (dropping what's there), leaving the defaults out. */
export function showFilterToParams(u: URLSearchParams, f: ShowFilter): URLSearchParams {
  for (const k of SHOW_FILTER_PARAMS) u.delete(k);
  if (f.show !== DEFAULT_SHOW_FILTER.show) u.set("show", f.show);
  if (!f.hideNotFit) u.set("notfit", "show");
  if (f.hideFlagged) u.set("flagged", "hide");
  for (const g of f.genres) u.append("genre", g);
  if (f.when !== DEFAULT_SHOW_FILTER.when) u.set("when", f.when);
  return u;
}
export const SHOW_FILTER_PARAMS = ["show", "notfit", "flagged", "genre", "when"] as const;

/**
 * Whether a picked genre covers one of theirs: every word of the pick is in it, so "indie" covers "indie folk" and "indie rock",
 * and "indie folk" doesn't cover "folk".
 */
export const genreCovers = (picked: string, theirs: string) => { const p = genreWords(picked), t = genreWords(theirs); return p.length > 0 && p.every((w) => t.includes(w)); };
/** No genres picked, or one of them covers one of these. */
export const genresMatch = (picked: readonly string[], theirs: readonly string[] | undefined) =>
  !picked.length || picked.some((p) => (theirs ?? []).some((t) => genreCovers(p, t)));
/** The main act's genres: every headliner's looked-up genres. */
export const headlinerGenres = (e: Pick<VenueEvent, "acts">, acts: ReadonlyMap<string, readonly string[] | undefined>) =>
  e.acts.filter((a) => a.role === "headliner" && a.actId).flatMap((a) => acts.get(a.actId!) ?? []);

/**
 * Whether a show passes the filters. `flagged` is whether it's on an open pitch (its flag is filled). "Likely needs an opener"
 * reads the show's stored opener slot.
 */
export function showListed(e: Pick<VenueEvent, "acts" | "date" | "openerSlot">, f: ShowFilter, x: { from: string; take?: string; flagged?: boolean; acts: ReadonlyMap<string, readonly string[] | undefined> }): boolean {
  if (e.date < x.from) return false;
  if (f.hideNotFit && x.take === "notFit") return false;
  if (f.hideFlagged && x.flagged) return false;
  if (!genresMatch(f.genres, headlinerGenres(e, x.acts))) return false;
  if (f.show === "likely" && !e.openerSlot?.open) return false;
  return true;
}

/** Genre filter choices: ours first, then every other genre seen, the most common first. */
export function genreOptions(ours: readonly string[], seen: Iterable<readonly string[] | undefined>): { ours: string[]; rest: string[] } {
  const n = new Map<string, number>();
  for (const gs of seen) for (const g of new Set(gs ?? [])) n.set(g, (n.get(g) ?? 0) + 1);
  const mine = new Set(ours);
  return { ours: [...mine], rest: [...n].filter(([g]) => !mine.has(g)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([g]) => g) };
}

/** One act on a show's bill and its links, for the Venue calendars tab's act cell. */
export type ShowActLinks = { actId: string; name: string; links: { key: ArtistLinkKey; label: string; url: string }[] };

/**
 * Every website and social link of the acts on a show's bill, so the act cell can open them in new tabs without the act's page: in
 * bill order, each linked act once, its links in ARTIST_LINKS order. Acts with no record or no links are left out.
 */
export function showActLinks(acts: readonly Act[], links: ReadonlyMap<string, Partial<Record<ArtistLinkKey, string>> | undefined>): ShowActLinks[] {
  const seen = new Set<string>();
  const out: ShowActLinks[] = [];
  for (const a of acts) {
    if (!a.actId || seen.has(a.actId)) continue;
    seen.add(a.actId);
    const have = links.get(a.actId);
    const list = ARTIST_LINKS.flatMap(([key, label]) => (have?.[key]?.trim() ? [{ key, label, url: have[key]!.trim() }] : []));
    if (list.length) out.push({ actId: a.actId, name: a.name, links: list });
  }
  return out;
}
