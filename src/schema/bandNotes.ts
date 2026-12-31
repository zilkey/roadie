import { z } from "zod";
import { entity, serverMask, id } from "./common";

/**
 * One band's private notes about a shared booking record, the same split venues have (venueNotes.ts): festivals, festival years
 * (editions), promoters and contacts are one record for every band, and what a band thinks of them lives in
 * `{coll}/{artistId}__{entityId}`. Only that artist's admins read it (firestore.rules). Created the first time the band writes a note.
 * The commands for the shared record (festivals.update etc.) still accept these fields and write them here. `fields` are text, `lists` id
 * arrays, `flags` booleans (false or null clears one).
 */
export const BAND_NOTES = {
  /** `contactIds`: this band's contacts for the festival or promoter (contacts belong to one band). */
  festivals: { coll: "festivalNotes", key: "festivalId", fields: ["notes"], lists: ["contactIds"], flags: [] },
  editions: { coll: "editionNotes", key: "editionId", fields: ["notes", "payNotes"], lists: [], flags: [] },
  /** `venueIds`: the venues this promoter books, as this band knows it (the other side of venueNotes.promoterIds). */
  promoters: { coll: "promoterNotes", key: "promoterId", fields: ["notes", "howToPitch"], lists: ["venueIds", "contactIds"], flags: [] },
  /**
   * `weKnow`: someone in the band knows this person (networking, #82 S10: the venue page's Network tab). `knownBy`: which band members
   * (musician ids) know them, for Booking → Network; naming someone also sets weKnow.
   */
  contacts: { coll: "contactNotes", key: "contactId", fields: ["notes"], lists: ["knownBy"], flags: ["weKnow"] },
  /** Acts (#77): `relationship` is openFor | cobill | tourWith | notFit (src/schema/acts.ts); `contactIds`, the act's people as this band's contacts; `weKnow`, we know the band; `knownBy`, the band members (musician ids) who know it. */
  acts: { coll: "actNotes", key: "actId", fields: ["note", "relationship"], lists: ["contactIds", "knownBy"], flags: ["shortlist", "weKnow"] },
} as const;
export type NotedKind = keyof typeof BAND_NOTES;
export const isNotedKind = (k: string): k is NotedKind => k in BAND_NOTES;
export const bandNoteId = (artistId: string, entityId: string) => `${artistId}__${entityId}`;

const text = z.string().optional();
/**
 * `archived`: this band hid the festival (all its years) or the one year from its lists and calendar; other bands keep it. A field of its
 * own, not the doc's deletedAt: undoing the run that first wrote a note archives that doc, which must not hide the festival.
 */
const archived = z.boolean().optional();
export const FestivalNote = entity({ artistId: id, festivalId: id, notes: text, contactIds: z.array(id).optional(), archived });
export const EditionNote = entity({ artistId: id, editionId: id, notes: text, payNotes: text, archived });
export const PromoterNote = entity({ artistId: id, promoterId: id, notes: text, howToPitch: text, venueIds: z.array(id).optional(), contactIds: z.array(id).optional() });
export const ContactNote = entity({ artistId: id, contactId: id, notes: text, weKnow: z.boolean().optional(), knownBy: z.array(id).optional() });
export const ActNote = entity({
  artistId: id, actId: id, shortlist: z.boolean().optional(), weKnow: z.boolean().optional(), relationship: z.enum(["openFor", "cobill", "tourWith", "notFit"]).optional(), note: text, contactIds: z.array(id).optional(),
  knownBy: z.array(id).optional(),
});
export const FestivalNoteInput = FestivalNote.omit(serverMask);
export const EditionNoteInput = EditionNote.omit(serverMask);
export const PromoterNoteInput = PromoterNote.omit(serverMask);
export const ContactNoteInput = ContactNote.omit(serverMask);
export const ActNoteInput = ActNote.omit(serverMask);
export type FestivalNote = z.infer<typeof FestivalNote>;
export type EditionNote = z.infer<typeof EditionNote>;
export type PromoterNote = z.infer<typeof PromoterNote>;
export type ContactNote = z.infer<typeof ContactNote>;
export type ActNote = z.infer<typeof ActNote>;
