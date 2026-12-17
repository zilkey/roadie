import { z } from "zod";
import { entity, serverMask, id, dateStr, timeStr } from "./common";

/**
 * One place with coordinates, so directions and gas estimates work. address/lat/lng are optional because a few
 * rehearsals carry only the name of an old free-text place; anything saved from the app's autocomplete has all four.
 */
export const rehearsalLocation = z.strictObject({
  name: z.string().optional(),
  address: z.string().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
});
export type RehearsalLocation = z.infer<typeof rehearsalLocation>;

/** One agenda entry: a song of the rehearsal's, or a line of text ("Warm up", "Talk about the Dec 12 show"). */
export const agendaEntry = z.union([
  z.strictObject({ songId: id }),
  z.strictObject({ id: z.string().min(1).max(40), text: z.string().trim().min(1).max(500) }),
]);

export const Rehearsal = entity({
  /** The artist this record belongs to (tenancy phase 2: optional until the prod backfill). */
  artistId: id,
  date: dateStr,
  location: rehearsalLocation.optional(),
  venueId: id.optional(),
  /** The project its money belongs to (projects/{id}). Missing = the default project; rehearsals.update moves its money along when this changes. */
  projectId: id.optional(),
  startTime: timeStr.optional(),
  endTime: timeStr.optional(),
  /** Set by rehearsals.importSetlist: where the songs card says the list came from. Later edits don't touch the setlist. */
  fromSetlistId: id.optional(),
  /** What fromSetlistId points at: a setlist template (missing = template, the older records) or a show (its setlist's id is the show's). */
  fromSetlistKind: z.enum(["template", "show"]).optional(),
  personnel: z.array(id),
  songs: z.array(z.strictObject({ songId: id, title: z.string(), note: z.string().optional() })),
  /**
   * The agenda: songs (by songId, from `songs`) and text items in any order. Set only while it has a text item; without one
   * the songs' order is the agenda. Songs it doesn't place come at the end (src/lib/rehearsalAgenda.ts).
   */
  agenda: z.array(agendaEntry).optional(),
  notes: z.string().optional(),
  /** The event on the band calendar, set only when an admin sends it (rehearsals.calendar). */
  calendarEventId: z.string().optional(),
  /** A hash of the event as last sent, so the preview can say whether anything changed since. */
  calendarHash: z.string().optional(),
});
export const RehearsalInput = Rehearsal.omit(serverMask);
export type Rehearsal = z.infer<typeof Rehearsal>;
