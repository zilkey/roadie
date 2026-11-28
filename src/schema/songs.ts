import { z } from "zod";
import { entity, serverMask, driveRef, id } from "./common";
import { checklist } from "./shows";

/**
 * Who plays what on a song: one entry per musician, naming some of their instruments (Musician.instruments, matched by
 * name ignoring case). instruments [] = they sit this song out. No entry = not set. A setlist item can override it (SetlistItem.plays).
 */
export const SongPart = z.strictObject({ musicianId: id, instruments: z.array(z.string().trim().min(1)) });
export type SongPart = z.infer<typeof SongPart>;

/** One writer of a song: a band member (by id, so a rename follows) or anyone else, by name ("Neil Young"). */
export const SongWriter = z.union([
  z.strictObject({ musicianId: id }),
  z.strictObject({ name: z.string().trim().min(1) }),
]);
export type SongWriter = z.infer<typeof SongWriter>;

export const Song = entity({
  /** The artist this record belongs to (tenancy phase 2: optional until the prod backfill). */
  artistId: id,
  title: z.string().min(1),
  /** What a printed setlist shows when "Short titles" is on (a long title that would wrap). */
  shortTitle: z.string().optional(),
  /**
   * Who wrote it (SongWriter), in credit order; [] = not set. Read it with songWriters (src/lib/writers.ts).
   * The string arm is the old free-text value, kept only until prod's songs are migrated to chips; nothing writes it.
   */
  writers: z.union([z.array(SongWriter), z.string()]).default([]),
  key: z.string().optional(),
  bpm: z.number().int().optional(),
  lengthSec: z.number().int().optional(),
  /** "writing": still being written (the Songwriting tab); its uploaded audio goes to the Songwriting folder, not Demos. */
  status: z.enum(["active", "learning", "retired", "writing"]),
  lyricsDoc: driveRef.optional(),
  notes: z.string().optional(),
  /** The band's usual way into this song (a setlist transition note). Set from a setlist's "Make default"; a song added to a setlist by hand starts with it as its transition note. */
  defaultTransition: z.string().optional(),
  /** Values for the artist's songFields, by field id (not label: a rename keeps them). No entry = no value; never an empty string. */
  fields: z.array(z.strictObject({ fieldId: id, value: z.string() })).default([]),
  /** Who plays what (SongPart): at most one entry per musician. Shown on the song page and compared by setlist transitions. */
  parts: z.array(SongPart).default([]),
  /** The song's to-dos: named lists, in order, like a show's (song templates). Written by the checklists.* commands only. */
  checklists: z.array(checklist).default([]),
  /** Set by songs.merge on a duplicate that was folded into another song (the doc is soft-deleted; its page redirects there). */
  mergedInto: id.optional(),
  /** Set by songs.merge on the song that was kept: the songs folded into it, so its history can say "Merged The Bliss (learning) into this song". */
  mergedFrom: z.array(z.strictObject({ id, title: z.string(), status: z.enum(["active", "learning", "retired", "writing"]) })).optional(),
});
/** What db.ts validates for `songs` (the merge markers are written by songs.merge only). */
export const SongRecord = Song.omit(serverMask);
/**
 * What the songs commands accept. Writers are chips only (never the old string); a { name } that names a band member is
 * linked to them by songs.create/update. (Objects only: Gemini can't read a list of "object or string".)
 */
export const SongInput = SongRecord.omit({ artistId: true, mergedInto: true, mergedFrom: true, checklists: true })
  .extend({ writers: z.array(SongWriter).default([]) });
export type Song = z.infer<typeof Song>;
