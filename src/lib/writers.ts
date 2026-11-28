/**
 * Who wrote a song (Song.writers): pure helpers shared by the song page, the songs list, the track page, songs.merge and
 * the songs commands, so they all agree. A writer is a band member ({ musicianId }) or anyone else ({ name }).
 */
import type { SongWriter } from "@/schema/songs";
import { bandMembers, shortNames } from "./parts";

interface WriterMusician { id: string; name: string; active?: boolean; archivedAt?: unknown; deletedAt?: unknown }

/**
 * A song's writers as chips, whatever is stored: the list, nothing, or the old free-text string (shown as one name until
 * prod's songs are migrated).
 */
export function songWriters(v: unknown): SongWriter[] {
  if (typeof v === "string") return v.trim() ? [{ name: v.trim() }] : [];
  if (!Array.isArray(v)) return [];
  return v.filter((w): w is SongWriter => !!w && typeof w === "object" && (typeof w.musicianId === "string" || typeof w.name === "string"));
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
/** One key per person, so the same writer is never listed twice. */
const keyOf = (w: SongWriter) => ("musicianId" in w ? `id:${w.musicianId}` : `name:${norm(w.name)}`);

/** Each writer's name (a musician's current name); an id that names no musician is left out. */
export function writerNames(writers: readonly SongWriter[], musicians: readonly { id: string; name: string }[]): string[] {
  return writers.flatMap((w) => ("musicianId" in w ? musicians.filter((m) => m.id === w.musicianId).map((m) => m.name) : [w.name]));
}

/** "Ingrid Avison", "Ingrid Avison and Jeff Dean", "A, B and C"; "" for none. */
export function joinNames(names: readonly string[]): string {
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The band member a typed name means: their full name or short name (first name, unless two share it), ignoring case. */
export function memberNamed(name: string, musicians: readonly WriterMusician[]): WriterMusician | undefined {
  const band = bandMembers(musicians.filter((m) => !m.deletedAt));
  const short = shortNames(band.map((m) => ({ id: m.id, name: m.name, instruments: [] })));
  const n = norm(name);
  return band.find((m) => norm(m.name) === n) ?? band.find((m) => norm(short.get(m.id) ?? "") === n);
}

/**
 * Writers as a command stores them: a plain name or { name } that means a band member becomes { musicianId }, anything
 * else stays { name }; the same person twice keeps the first. An id has to be a musician, except one the song already
 * had (`before`), so a list read back and resent still saves after that musician is gone. Returns the bad id instead.
 */
export function resolveWriters(input: readonly (SongWriter | string)[], musicians: readonly WriterMusician[], before: readonly SongWriter[]): { writers: SongWriter[] } | { unknownId: string; at: number } {
  const out: SongWriter[] = [];
  for (const [at, raw] of input.entries()) {
    let w: SongWriter;
    if (typeof raw === "string" || "name" in raw) {
      const name = (typeof raw === "string" ? raw : raw.name).trim().replace(/\s+/g, " ");
      const m = memberNamed(name, musicians);
      w = m ? { musicianId: m.id } : { name };
    } else {
      const known = musicians.some((m) => m.id === raw.musicianId && !m.deletedAt) || before.some((b) => "musicianId" in b && b.musicianId === raw.musicianId);
      if (!known) return { unknownId: raw.musicianId, at };
      w = { musicianId: raw.musicianId };
    }
    if (!out.some((x) => keyOf(x) === keyOf(w))) out.push(w);
  }
  return { writers: out };
}

/** Several songs' writers as one list (songs.merge): the first list's, then each other's new ones, in order. */
export function combineWriters(lists: readonly unknown[]): SongWriter[] {
  const out: SongWriter[] = [];
  for (const l of lists) for (const w of songWriters(l)) if (!out.some((x) => keyOf(x) === keyOf(w))) out.push(w);
  return out;
}
