/**
 * Who plays what (Song.parts, SetlistItem.plays): pure helpers shared by the song page, the setlist editor, print and
 * the server, so they all agree. Instruments are matched to the musician's own list by name, ignoring case; a name the
 * musician no longer has is ignored (the part then reads as not set, never silently rewritten).
 */
import type { SongPart } from "@/schema/songs";
import { sameInstrument } from "@/schema/people";

export interface PartMusician { id: string; name: string; instruments: string[] }

/** The musician's own spellings of the names in `names` that they still play, in their list's order. null = none of them (a part naming only removed instruments). */
export function canonical(m: PartMusician, names: readonly string[]): string[] | null {
  if (!names.length) return [];
  const out = m.instruments.filter((i) => names.some((n) => sameInstrument(n, i)));
  return out.length ? out : null;
}

/** The part names in `names` that the musician doesn't have (any more): shown as "Keys (removed)" on the song page. */
export const removedInstruments = (m: PartMusician, names: readonly string[]) => names.filter((n) => !m.instruments.some((i) => sameInstrument(n, i)));

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.some((y) => sameInstrument(x, y)));

/**
 * Who plays what on a setlist item: the song's parts with the item's overrides on top, for each musician in `musicians`
 * (limited to `lineup` when given). Value = their instruments ([] = not playing); a musician with no entry is not set.
 */
export function partsAt(songParts: readonly SongPart[] | undefined, plays: readonly SongPart[] | undefined, musicians: readonly PartMusician[], lineup?: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of musicians) {
    if (lineup && !lineup.includes(m.id)) continue;
    const p = plays?.find((x) => x.musicianId === m.id) ?? songParts?.find((x) => x.musicianId === m.id);
    if (!p) continue;
    const c = canonical(m, p.instruments);
    if (c) out.set(m.id, c);
  }
  return out;
}

/**
 * A setlist item's overrides as the server stores them: only musicians it knows, their own spellings, one entry each,
 * and never one equal to the song's part (so the setlist follows later edits to the song). undefined = none left.
 */
export function cleanPlays(plays: readonly SongPart[] | undefined, songParts: readonly SongPart[] | undefined, musicians: readonly PartMusician[]): SongPart[] | undefined {
  const out: SongPart[] = [];
  for (const p of plays ?? []) {
    const m = musicians.find((x) => x.id === p.musicianId);
    if (!m || out.some((x) => x.musicianId === m.id)) continue;
    const c = canonical(m, p.instruments);
    if (!c) continue;
    const song = songParts?.find((x) => x.musicianId === m.id);
    const sc = song ? canonical(m, song.instruments) : null;
    if (sc && sameSet(sc, c)) continue;
    out.push({ musicianId: m.id, instruments: c });
  }
  return out.length ? out : undefined;
}

/** "Keys + Vocals"; [] = "nothing". */
export const fmtInstruments = (xs: readonly string[]) => (xs.length ? xs.join(" + ") : "nothing");

/** A short name per musician for transitions: the first name, or the full name when two share it. */
export function shortNames(musicians: readonly PartMusician[]): Map<string, string> {
  const first = (n: string) => n.trim().split(/\s+/)[0] || n;
  return new Map(musicians.map((m) => [m.id, musicians.filter((x) => first(x.name) === first(m.name)).length > 1 ? m.name.trim().replace(/\s+/g, " ") : first(m.name)]));
}

/** Two parts maps differ for a musician when both are set and the instruments aren't the same set. */
export const partChanged = (a: string[] | undefined, b: string[] | undefined) => !!a && !!b && !sameSet(a, b);

/** The band members whose parts count: active, not archived. In the band's (stored) order. */
export const bandMembers = <M extends { active?: boolean; archivedAt?: unknown; instruments?: string[] }>(ms: readonly M[]) =>
  ms.filter((m) => m.active !== false && !m.archivedAt);
