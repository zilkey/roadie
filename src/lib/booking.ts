/** Pure helpers shared by the booking UI and server commands (no server or browser imports). */

import { dateInZone } from "./timezone";
import { date } from "./format";

export const STATUSES = ["idea", "toPitch", "pitched", "talking", "booked", "declined", "dropped"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = {
  idea: "Future Pitch", toPitch: "To Pitch", pitched: "Pitched", talking: "Talking",
  booked: "Booked", declined: "They Declined", dropped: "We Declined",
};
/** Statuses that mean the effort is still going: a flag on the target shows as filled. */
export const ACTIVE_STATUSES: Status[] = ["idea", "toPitch", "pitched", "talking"];
export const isActive = (s: string) => (ACTIVE_STATUSES as string[]).includes(s);
/**
 * The festival years (edition ids) a band ruled out: a pitch there was declined, by us or by them, and none is still open or
 * booked. Worked out from the pitches each time, so reopening a pitch (or pitching again) brings the year back.
 */
export function ruledOutEditions(pitches: readonly { status: string; target: { kind: string; id: string } }[]): Set<string> {
  const out = new Set<string>(), kept = new Set<string>();
  for (const { status, target } of pitches) {
    if (target.kind !== "edition") continue;
    if (status === "declined" || status === "dropped") out.add(target.id);
    else if (status === "booked" || isActive(status)) kept.add(target.id);
  }
  return new Set([...out].filter((id) => !kept.has(id)));
}
/**
 * Whether a pitch still offers "Booked it": any open pitch, and a booked one that has no show (an old pitch marked Booked by hand).
 * A pitch that became a show offers "Book another date" in its menu instead, so a second show is a choice, never a stray click.
 */
export const canBookIt = (p: { status: string; showIds?: readonly string[] }) =>
  p.status === "booked" ? !(p.showIds?.length) : p.status !== "declined" && p.status !== "dropped";

// ---------- {{field}} fill-in ----------

export type TemplateContext = Record<string, string | undefined>;
const FIELD = /\{\{\s*([\w.]+)\s*\}\}/g;

/** Replace {{a.b}} with ctx["a.b"]. Unknown or empty fields are left as {{a.b}} so they are visible. */
export function fillTemplate(text: string, ctx: TemplateContext): string {
  return text.replace(FIELD, (whole, key: string) => (ctx[key] ? ctx[key]! : whole));
}
/** Fields still unfilled in `text`. */
export function unfilledFields(text: string): string[] {
  return [...new Set([...text.matchAll(FIELD)].map((m) => m[1]))];
}
/** Names a template author can use. */
export const TEMPLATE_FIELDS = [
  "venue.name", "venue.city", "promoter.name", "edition.name", "festival.name", "target.name",
  "contact.name", "contact.firstName", "artist.name", "artist.video", "pitch.configuration", "user.name", "user.firstName",
  "stats.monthlyListeners", "stats.followers",
];

interface CtxInput {
  target?: { kind: string; name: string; city?: string; festivalName?: string };
  contact?: { name: string } | null;
  artist?: { name: string; links?: { website?: string; spotify?: string; instagram?: string } } | null;
  configurationName?: string;
  user?: { name: string } | null;
  /** From statsTemplateFields(snapshots). */
  stats?: Record<string, string | undefined>;
}
export function buildTemplateContext(i: CtxInput): TemplateContext {
  const first = (n?: string) => n?.trim().split(/\s+/)[0];
  const t = i.target;
  const ctx: TemplateContext = {
    "target.name": t?.name,
    "contact.name": i.contact?.name, "contact.firstName": first(i.contact?.name),
    "artist.name": i.artist?.name, "artist.video": i.artist?.links?.website ?? i.artist?.links?.spotify,
    "pitch.configuration": i.configurationName,
    "user.name": i.user?.name, "user.firstName": first(i.user?.name),
    ...i.stats,
  };
  if (t?.kind === "venue") { ctx["venue.name"] = t.name; ctx["venue.city"] = t.city; }
  if (t?.kind === "promoter") ctx["promoter.name"] = t.name;
  if (t?.kind === "edition") { ctx["edition.name"] = t.name; ctx["festival.name"] = t.festivalName; }
  return ctx;
}

// ---------- search ----------

export interface SearchItem { kind: "venue" | "promoter" | "festival" | "contact"; id: string; name: string; sub: string; haystack: string }
interface Named { id: string; name: string; contactIds?: string[] }
export function buildSearchItems(d: {
  venues: (Named & { address?: { city?: string; state?: string }; capacity?: number })[];
  promoters: Named[];
  festivals: (Named & { type?: string })[];
  contacts: (Named & { emails?: string[]; title?: string })[];
}): SearchItem[] {
  const byId = new Map(d.contacts.map((c) => [c.id, c]));
  const people = (ids: string[] = []) => ids.map((i) => byId.get(i)).filter(Boolean).map((c) => `${c!.name} ${(c!.emails ?? []).join(" ")}`).join(" ");
  const out: SearchItem[] = [];
  for (const v of d.venues) {
    out.push({ kind: "venue", id: v.id, name: v.name, sub: ["Venue", v.address?.city, v.capacity].filter(Boolean).join(" · "), haystack: `${v.name} ${v.address?.city ?? ""} ${people(v.contactIds)}` });
  }
  for (const p of d.promoters) out.push({ kind: "promoter", id: p.id, name: p.name, sub: "Promoter", haystack: `${p.name} ${people(p.contactIds)}` });
  for (const f of d.festivals) out.push({ kind: "festival", id: f.id, name: f.name, sub: f.type === "series" ? "Series" : "Festival", haystack: `${f.name} ${people(f.contactIds)}` });
  for (const c of d.contacts) out.push({ kind: "contact", id: c.id, name: c.name, sub: ["Contact", c.title].filter(Boolean).join(" · "), haystack: `${c.name} ${(c.emails ?? []).join(" ")} ${c.title ?? ""}` });
  return out;
}
/** Every word in the query must appear (case-insensitive) somewhere in the item. */
export function searchItems(items: SearchItem[], q: string): SearchItem[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((i) => { const h = i.haystack.toLowerCase(); return words.every((w) => h.includes(w)); });
}

/**
 * Splits `text` around the first place a query word appears (case-insensitive), so a cell can wrap it in <mark>.
 * Words are tried in order; no match gives the whole text as `before`.
 */
export function highlight(text: string, q: string): { before: string; match: string; after: string } {
  const low = text.toLowerCase();
  for (const w of q.toLowerCase().split(/\s+/).filter(Boolean)) {
    const at = low.indexOf(w);
    if (at >= 0) return { before: text.slice(0, at), match: text.slice(at, at + w.length), after: text.slice(at + w.length) };
  }
  return { before: text, match: "", after: "" };
}

/** "Denver, CO"; "" when there is no town. */
export const cityState = (a?: { city?: string; state?: string }) => [a?.city, a?.state].filter(Boolean).join(", ");

// ---------- dates ----------

/** Today (YYYY-MM-DD) in `zone`: the artist's own (useZone() / zoneOf(ctx)). */
export const todayStr = (zone: string, d = new Date()) => dateInZone(zone, d);

interface EditionDates {
  appOpens?: { date: string }; appDeadline?: { date: string };
}
/** Applications that open this calendar month, or are open now (opened and not past deadline). */
export function appsOpenThisMonth<T extends EditionDates>(editions: T[], today: string): T[] {
  const month = today.slice(0, 7);
  return editions.filter((e) => {
    const o = e.appOpens?.date, dl = e.appDeadline?.date;
    if (o && o.startsWith(month)) return true;
    return !!o && o <= today && (!dl || dl >= today);
  });
}
/** Deadlines from today through `days` ahead, soonest first. */
export function upcomingDeadlines<T extends EditionDates>(editions: T[], today: string, days = 90): T[] {
  const [y, m, d] = today.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  return editions.filter((e) => { const d = e.appDeadline?.date; return !!d && d >= today && d <= last; })
    .sort((a, b) => a.appDeadline!.date.localeCompare(b.appDeadline!.date));
}
/** A new next step's date when only its words are given: a week out (in `zone`, the artist's). */
export const weekOut = (zone: string) => { const d = new Date(todayStr(zone) + "T12:00:00"); d.setDate(d.getDate() + 7); return d.toISOString().slice(0, 10); };
export const fmtDate = (s?: string) => date(s);

/** Whole calendar days (in `zone`, the artist's) from the day of instant `ms` to `today`. */
export function daysSince(ms: number, today: string, zone: string): number {
  return Math.round((Date.parse(today + "T00:00:00Z") - Date.parse(dateInZone(zone, new Date(ms)) + "T00:00:00Z")) / 86_400_000);
}
/** A Pitched or Talking pitch goes quiet (yellow row, assistant nudge) this many days after its last contact. */
export const QUIET_DAYS = 14;
/** Days a pitch has been quiet, when its status is one that can go quiet (Pitched, Talking); else undefined. `lastMs` is the last contact, or creation when there was none. */
export function quietDays(status: string, lastMs: number | undefined, today: string, zone: string): number | undefined {
  return (status === "pitched" || status === "talking") && lastMs !== undefined ? daysSince(lastMs, today, zone) : undefined;
}

/**
 * Whether a pitch has gone quiet (yellow row, follow-up nudge): Pitched or Talking with no contact (or, never contacted,
 * since it was added) for `quietLimit` days, unless its next step is due after `today`: a follow-up scheduled ahead is
 * the plan, not a lapse.
 */
export function goneQuiet(p: FollowUpPitchLike, today: string, zone: string, quietLimit = QUIET_DAYS): boolean {
  if (p.nextStep?.due && p.nextStep.due > today) return false;
  return (quietDays(p.status, (p.lastContactAt ?? p.createdAt)?.toMillis?.(), today, zone) ?? 0) >= quietLimit;
}

/** What the follow-up rule reads off a pitch (a Firestore Timestamp on either side has toMillis). */
export interface FollowUpPitchLike {
  status: string;
  nextStep?: { text: string; due?: string } | null;
  lastContactAt?: { toMillis?: () => number } | null;
  createdAt?: { toMillis?: () => number } | null;
}
export interface FollowUp {
  /** "Next step ... was due ...", "No contact for N days" (what pitches.needingFollowUp says). */
  reasons: string[];
  /** Its next step is due today or overdue. */
  due: boolean;
  /** Pitched or Talking, and quiet for `quietLimit` days or more. */
  quiet: boolean;
  /** Days since the last contact (or creation); undefined when neither is known. */
  daysSinceContact: number | undefined;
}
/**
 * Whether an active pitch needs a nudge (pitches.needingFollowUp and the To Dos Booking column): a next step due on or before
 * `today`, or gone quiet (goneQuiet: no contact for `quietLimit` days and no next step due ahead). Null when it needs none (or isn't active).
 */
export function followUpFor(p: FollowUpPitchLike, today: string, zone: string, quietLimit = QUIET_DAYS): FollowUp | null {
  if (!isActive(p.status)) return null;
  const reasons: string[] = [];
  const due = !!(p.nextStep?.due && p.nextStep.due <= today);
  if (due) reasons.push(`Next step "${p.nextStep!.text}" was due ${p.nextStep!.due}`);
  const last = (p.lastContactAt ?? p.createdAt)?.toMillis?.();
  const days = last ? daysSince(last, today, zone) : undefined;
  const quiet = goneQuiet(p, today, zone, quietLimit);
  if (quiet) reasons.push(`No contact for ${days} days`);
  return reasons.length ? { reasons, due, quiet, daysSinceContact: days } : null;
}

/** A pitch's dates ("YYYY-MM-DD"), sorted and unique (missing = none). */
export const sortedDates = (dates?: readonly string[]): string[] => [...new Set(dates ?? [])].sort();
/** A date has passed once it is before today. */
export const datePast = (d: string, today: string) => d < today;
/** Every day a festival year runs, "2027-08-14".."2027-08-15" (a year with only a start is just that day; at most two weeks). */
export function editionDays(start?: string, end?: string): string[] {
  if (!start) return [];
  const out = [start];
  if (!end || end <= start) return out;
  const d = new Date(`${start}T12:00:00Z`);
  while (out.length < 14) {
    d.setUTCDate(d.getUTCDate() + 1);
    const day = d.toISOString().slice(0, 10);
    if (day > end) break;
    out.push(day);
  }
  return out;
}

/** "Sat, Nov 21". */
export function fmtPitchDate(d: string): string {
  return date(d, { weekday: "short" });
}

/** What a pitch row's Pitch cell says: the configuration it was pitched as, and its dates in order. */
export function pitchCellText(p: { pitchedAs?: string | null; dates?: readonly string[] }, configs: { id: string; name: string }[]): { config: string; dates: string } {
  return {
    config: configs.find((c) => c.id === p.pitchedAs)?.name ?? "Not sure yet",
    dates: sortedDates(p.dates).map(fmtPitchDate).join(", ") || "No dates yet",
  };
}

/**
 * Where a show booked from a pitch happens, as shows.create's input: a venue pitch books that venue, a festival-year pitch
 * that edition (venue TBD). A promoter pitch names no place, so it gives nothing (the show then needs a venue or city).
 */
export function bookingPlaceOf(target: { kind: string; id: string }): { venueId?: string; editionId?: string } {
  if (target.kind === "venue") return { venueId: target.id };
  if (target.kind === "edition") return { editionId: target.id };
  return {};
}

/** Names for a list of places: a name two of them share (a venue and the promoter that runs it) says which is which, "Creamery Arts Center (venue)". */
export function placeLabels(places: readonly { kind: string; name: string }[]): string[] {
  const count = new Map<string, number>();
  for (const p of places) count.set(p.name, (count.get(p.name) ?? 0) + 1);
  return places.map((p) => ((count.get(p.name) ?? 0) > 1 ? `${p.name} (${p.kind})` : p.name));
}

/** The template picker's names: two templates with one name say what sets them apart (who they're for), "Follow up · any place". */
export function templateLabels(templates: readonly { id: string; name: string; targetKinds: readonly string[] }[]): Map<string, string> {
  const count = new Map<string, number>();
  for (const t of templates) count.set(t.name, (count.get(t.name) ?? 0) + 1);
  const words: Record<string, string> = { venue: "venues", promoter: "promoters", edition: "festivals", festival: "festivals" };
  return new Map(templates.map((t) => [t.id, (count.get(t.name) ?? 0) > 1 ? `${t.name} · ${t.targetKinds.length ? [...new Set(t.targetKinds.map((k) => words[k] ?? k))].join(", ") : "any place"}` : t.name]));
}
