/** Pure calendar logic for the Calendar page (no server or browser imports). All dates are plain YYYY-MM-DD strings. */

export type CalendarKind = "show" | "rehearsal" | "pitchDate" | "nextStep" | "opens" | "deadline" | "seriesStart" | "festivalDay";

export interface CalendarItem {
  /** Unique per item (e.g. `${kind}:${sourceId}:${date}`). */
  id: string;
  date: string;
  kind: CalendarKind;
  /** opens/deadline with sure === "estimated". */
  estimated?: boolean;
  /** deadline with sure === "target" ("Pitch by"). */
  target?: boolean;
  title: string;
  subtitle: string;
  /** Artist-relative path to the record, e.g. "/shows/abc". */
  href: string;
  /** Pitch date before today (struck through); a next step before today is overdue. */
  past?: boolean;
  /** The pitch, show, rehearsal or edition id; conflicts count each source once per day. */
  sourceId: string;
  /** A show on hold, not confirmed yet (show only). */
  hold?: boolean;
  /** A festival's day 1 (festivalDay only). */
  firstDay?: boolean;
}

/**
 * What the legend's checkboxes turn on and off: each item kind, with shows split into confirmed and hold. Confirmed = what is
 * locked in (confirmed shows, rehearsals); possible = what might happen (holds, pitch dates).
 */
export type CalendarKey = "confirmed" | "hold" | "rehearsal" | "pitchDate" | "nextStep" | "deadline" | "opens" | "seriesStart" | "festivalDay";
export const MEMBER_KEYS: CalendarKey[] = ["confirmed", "hold", "rehearsal"];
export const ADMIN_KEYS: CalendarKey[] = [...MEMBER_KEYS, "pitchDate", "nextStep", "deadline", "opens", "seriesStart", "festivalDay"];
export type CalendarPreset = "all" | "confirmed" | "possible";

/** The legend key an item falls under. */
export function keyOf(item: CalendarItem): CalendarKey {
  return item.kind === "show" ? (item.hold ? "hold" : "confirmed") : item.kind;
}

/** The keys a quick pick turns on. */
export function presetKeys(preset: CalendarPreset, admin: boolean): CalendarKey[] {
  const keys = admin ? ADMIN_KEYS : MEMBER_KEYS;
  if (preset === "confirmed") return ["confirmed", "rehearsal"];
  if (preset === "possible") return keys.filter((k) => k === "hold" || k === "pitchDate");
  return [...keys];
}

/** The quick pick whose keys are exactly `on` (of those this person can see), or null for a hand-picked mix. */
export function presetOf(on: ReadonlySet<CalendarKey>, admin: boolean): CalendarPreset | null {
  const keys = admin ? ADMIN_KEYS : MEMBER_KEYS;
  for (const p of ["all", "confirmed", "possible"] as const) {
    const want = new Set(presetKeys(p, admin));
    if (keys.every((k) => want.has(k) === on.has(k))) return p;
  }
  return null;
}

/** Groups items by date. */
export function itemsByDay(items: CalendarItem[]): Map<string, CalendarItem[]> {
  const byDay = new Map<string, CalendarItem[]>();
  for (const item of items) {
    const list = byDay.get(item.date);
    if (list) list.push(item);
    else byDay.set(item.date, [item]);
  }
  return byDay;
}

/** A day's conflict: 2+ of shows and pitch dates (each pitch once). Null when none. */
export function conflictOf(dayItems: CalendarItem[]): { label: string } | null {
  const shows = new Set<string>();
  const pitches = new Set<string>();
  for (const item of dayItems) {
    if (item.kind === "show") shows.add(item.sourceId);
    else if (item.kind === "pitchDate") pitches.add(item.sourceId);
  }
  const s = shows.size;
  const p = pitches.size;
  if (s + p < 2) return null;
  if (p === 0) return { label: `${s} shows` };
  if (s > 0) return { label: "show + pitch date" };
  return { label: `${p} pitch dates overlap` };
}

/** Every date in the full Sunday-start weeks covering month `ym` ("YYYY-MM"). Length is a multiple of 7. */
export function monthGrid(ym: string): string[] {
  const [y, m] = ym.split("-").map(Number);
  const first = Date.UTC(y, m - 1, 1);
  const last = Date.UTC(y, m, 0);
  const start = first - new Date(first).getUTCDay() * 86400000;
  const end = last + (6 - new Date(last).getUTCDay()) * 86400000;
  const days: string[] = [];
  for (let t = start; t <= end; t += 86400000) days.push(new Date(t).toISOString().slice(0, 10));
  return days;
}

/**
 * Coming up: every overdue pitch next step (oldest first, at the top), then the next `shows` shows, the next
 * `rehearsals` rehearsals and the next `n` opens, deadlines and pitch next steps, on or after `today`, soonest first
 * (shows, then rehearsals, first on a shared day). Shows and rehearsals have their own allowances so booking items
 * never crowd them out.
 */
export function upcoming(items: CalendarItem[], today: string, n: number, shows = 4, rehearsals = 3): CalendarItem[] {
  const sorted = [...items].sort(byDate);
  const overdue = sorted.filter((i) => i.kind === "nextStep" && i.date < today);
  const soon = sorted.filter((i) => i.date >= today);
  const gigs = soon.filter((i) => i.kind === "show").slice(0, shows);
  const practice = soon.filter((i) => i.kind === "rehearsal").slice(0, rehearsals);
  const booking = soon.filter((i) => i.kind === "opens" || i.kind === "deadline" || i.kind === "nextStep").slice(0, n);
  return [...overdue, ...[...gigs, ...practice, ...booking].sort(byDate)];
}

const byDate = (a: CalendarItem, b: CalendarItem) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

function utcDay(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Whole days from `today` to `date` (UTC; negative when past). */
export function daysUntil(date: string, today: string): number {
  return Math.round((utcDay(date) - utcDay(today)) / 86400000);
}
