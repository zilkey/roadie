/**
 * A campaign's "Next 10" tab: which festivals to work on next (Ingrid's ask, 2026-12-30). Every festival year in the campaign
 * that hasn't been pitched is scored 0-1 on three things, added up with equal weight (out of 3): how well its genres fit the
 * band's, how close it is to the band's home town, and how soon it is. Pure: campaigns.nextFestivals (the server) reads the
 * records and finds the miles (the town lookup is server-only).
 */
import { genreFits, genreWords } from "./venueEvents";

export const NEXT_FESTIVALS = 10;
/** A festival this many days out or more scores 0 for its date. */
export const DATE_SPAN_DAYS = 365;
/** A festival this far from home or farther scores 0 for its location. */
export const LOCATION_SPAN_MILES = 200;
/** The pitch statuses that mean "not pitched yet". */
export const UNPITCHED = ["idea", "toPitch"] as const;
export const isUnpitched = (status: string) => (UNPITCHED as readonly string[]).includes(status);

export interface EditionLike { year: number; startDate?: string; endDate?: string; appDeadline?: { date: string; sure: string } }

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const dayNo = (d: string) => Date.parse(`${d}T12:00:00Z`) / 86_400_000;

/** Over: its last day is past. With no dates at all, its year is. */
export const isOver = (e: EditionLike, today: string) => {
  const last = e.endDate ?? e.startDate;
  return last ? last < today : e.year < Number(today.slice(0, 4));
};
/** Too late to apply: only a confirmed deadline counts. A target or estimated one that has passed is a guess, so it stays in. */
export const isClosed = (e: EditionLike, today: string) => e.appDeadline?.sure === "confirmed" && e.appDeadline.date < today;
/** Whether a pitch's festival year belongs on the list at all. */
export const isCandidate = (status: string, e: EditionLike, today: string) => isUnpitched(status) && !isOver(e, today) && !isClosed(e, today);

/** 1 today or already under way, falling evenly to 0 a year out. No date: 0. */
export function dateScore(startDate: string | undefined, today: string): number {
  return startDate ? clamp(1 - (dayNo(startDate) - dayNo(today)) / DATE_SPAN_DAYS) : 0;
}

/** 1 at home, falling evenly to 0 at LOCATION_SPAN_MILES. Miles not known: 0. */
export const locationScore = (miles: number | null | undefined) => (miles == null ? 0 : clamp(1 - miles / LOCATION_SPAN_MILES));

/** "R&B" is one genre; every other "&" separates two. */
const SPLIT = /[,;/]|\band\b|(?<!\br ?)&|&(?! ?b\b)/i;
export const splitGenres = (text: string | undefined) => (text ?? "").split(SPLIT).map((g) => g.trim()).filter(Boolean);
/** The festival says it books a bit of everything. */
const EVERYTHING = /\b(?:all|every) genres?\b|\bvariety\b|\beclectic\b|\bmixed\b/i;

/**
 * The best match wins: 1 for one of the band's own genres, 0.75 when one's words are all in the other's ("indie" and "indie pop"),
 * 0.5 when the festival doesn't say or books everything, else 0.
 */
export function genreScore(festival: string | undefined, ours: readonly string[]): number {
  const theirs = splitGenres(festival);
  if (!theirs.length) return 0.5;
  const same = (a: string, b: string) => genreWords(a).join(" ") === genreWords(b).join(" ");
  if (theirs.some((t) => ours.some((o) => same(o, t)))) return 1;
  if (theirs.some((t) => ours.some((o) => genreFits(o, t)))) return 0.75;
  return EVERYTHING.test(festival!) ? 0.5 : 0;
}

export interface FestivalScores { genre: number; location: number; date: number; total: number }
export function scoreFestival(f: { genres?: string; miles?: number | null; startDate?: string }, ours: readonly string[], today: string): FestivalScores {
  const genre = genreScore(f.genres, ours), location = locationScore(f.miles), date = dateScore(f.startDate, today);
  // Rounded well past what is shown, so two equal sums never differ by a floating-point crumb.
  return { genre, location, date, total: Math.round((genre + location + date) * 1e6) / 1e6 };
}

export interface NextFestival {
  pitchId: string; editionId: string; festivalId: string; name: string; year: number;
  /** "Salida, CO"; null when the festival has no town. */
  town: string | null;
  /** Straight-line miles from the home town; null when the festival's town (or the home town) isn't set or can't be found. */
  miles: number | null;
  startDate?: string; endDate?: string; genres?: string; status: string; scores: FestivalScores;
}

type Rankable = Pick<NextFestival, "festivalId" | "name" | "startDate" | "scores">;
/** Highest total first; ties go to the earlier date (none goes last), then the name. */
export const byScore = (a: Rankable, b: Rankable) =>
  b.scores.total - a.scores.total || (a.startDate ?? "9999").localeCompare(b.startDate ?? "9999") || a.name.localeCompare(b.name);

/** Best first, one row per festival (its better-scoring year). */
export function rankFestivals<T extends Rankable>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  return [...rows].sort(byScore).filter((r) => !seen.has(r.festivalId) && !!seen.add(r.festivalId));
}

/** What campaigns.nextFestivals answers. */
export interface NextFestivals {
  /** "Boulder, CO"; null when the band hasn't set one. */
  homeTown: string | null;
  /** False when the home town is set but can't be found on the map: no distance is known. */
  homeFound: boolean;
  /** How many festivals were in the running. */
  total: number;
  rows: NextFestival[];
}
