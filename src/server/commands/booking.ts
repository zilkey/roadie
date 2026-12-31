import { z } from "zod";
import { defineCommand } from "./types";
import { patchInput, idInput } from "./util";
import { db, run, type Writer, type Doc } from "../db";
import { AppError } from "../errors";
import type { Ctx } from "../ctx";
import { checkPitchReplies, draftMail, placeOfPitch, requirePitchDoc, sendMail } from "./email";
import { pathOf } from "@/schema/owners";
import { isActive, sortedDates } from "@/lib/booking";
import { htmlToText, sanitizeHtml } from "@/lib/email-html";
import { archiveNote, artistIdOf, requireContact, ensureNote, hasPrivate, isPrivateField, noteOf, privateOf, refusePrivate, setContactRoles, sharedOf, writeNote } from "../venues";
import { CONTACT_ROLES } from "@/lib/venues";
import { archivedFor, bandNoteOf, bandNotesBy, createNoted, keepListed, setArchived, setVenuePromoters, unarchiveFestival, updateNoted, withBandNote, withKnownBy, writeBandNote } from "../bandNotes";
import { ensureVenueTypes, requireVenueType } from "../venueTypes";
import { requireActiveCampaign } from "./campaigns";
import { attachContact, detachContact, parentKind } from "../contactLinks";
import { SHARED_EDIT_NOTE, requirePlatformAdmin } from "../platform";
import { FESTIVAL_PAGE_SIZE, FESTIVAL_SORTS, festivalRows } from "@/lib/festivalPage";
import {
  BAND_NOTES, VenueInput, VENUE_ROLE_FIELDS, venueNoteId, slug, PromoterInput, FestivalInput, EditionInput, ContactInput, EmailTemplateInput, pitchStatus, dateStr, email as emailSchema, lowerEmail, e164,
} from "@/schema";

const ROLES = ["admin", "mcp"] as const;
/** The shared venue directory is open to every signed-in band user, members too (the private notes are not: see venues.ts). */
const VENUE_ROLES = ["admin", "member", "mcp"] as const;
const arr = <T extends z.ZodType>(s: T) => s.default([] as never);

/** A festival or year that exists for every band (this band may have archived it). */
async function requireLive(w: Writer, kind: "festivals" | "editions", id: string): Promise<Doc> {
  const d = await w.get(kind, id);
  if (!d || d.deletedAt) throw new AppError("not_found", kind === "festivals" ? "Festival not found" : "Festival year not found", 404);
  return d;
}

// ---------- places and people ----------

// The private fields stay optional (no default []): a member may not send them at all, and "not sent" must be told from "sent empty".
const VenueIn = VenueInput.extend({ phone: z.string().transform(e164).pipe(VenueInput.shape.phone.unwrap()).optional(), contactIds: VenueInput.shape.contactIds.optional(), promoterIds: VenueInput.shape.promoterIds.optional() });
// contactIds on a promoter or festival are this band's (its promoterNotes / festivalNotes): contacts belong to one band.
const contactIdList = z.array(z.string().min(1));
const PromoterIn = PromoterInput.extend({ contactIds: arr(contactIdList), venueIds: arr(PromoterInput.shape.venueIds) });
const FestivalIn = FestivalInput.extend({ contactIds: arr(contactIdList) });
const FestivalNew = FestivalIn.extend({ address: FestivalInput.shape.address.unwrap() });
const EditionIn = EditionInput.omit({ festivalName: true }).extend({ venueIds: arr(EditionInput.shape.venueIds) });
const lowerEmails = z.array(z.string().transform(lowerEmail).pipe(emailSchema));
const ContactIn = ContactInput.omit({ artistId: true }).extend({ emails: lowerEmails.default([]), phones: z.array(z.string().transform(e164).pipe(ContactInput.shape.phones.element)).default([]) });

async function requireVenue(w: Writer, id: string) {
  const v = await w.get("venues", id);
  if (!v || v.deletedAt) throw new AppError("not_found", "Venue not found", 404);
  return v;
}

export const venuesCreate = defineCommand({
  name: "venues.create", roles: [...VENUE_ROLES], input: VenueIn,
  description:
    "Add a venue. type is a key from the venue type list (records.list venueTypes; add one with venueTypes.add). A venue with the same name and city merges into the existing one ({id, merged: true}); adding a room this band archived brings it back. phone is the room's own line (stored E.164; a person's number goes on their contact) and submissionForm the link to its booking or music submission form. Name, address, type, region, capacity, ages, sound, website, instagram, phone, submissionForm and sources are the shared room: " +
    "every band that uses Roadie sees them. loadInNotes, notes, contactIds, promoterIds, bookingContactIds and dayOfContactIds are this band's private notes (admins only; a member who sends them gets a 403). " +
    "bookingContactIds / dayOfContactIds say which of contactIds handle booking and who to call on the day (contacts.setRoles sets one person's).",
  run: (ctx, input) => run(ctx, async (w) => {
    const priv = Object.fromEntries(Object.entries(input).filter(([k, v]) => isPrivateField(k) && v !== undefined));
    const shared = Object.fromEntries(Object.entries(input).filter(([k]) => !isPrivateField(k)));
    refusePrivate(ctx, Object.keys(priv));
    await requireVenueType(w, shared.type);
    const r = await w.create("venues", shared);
    if (ctx.role !== "member") {
      const wants = hasPrivate(privateOf(priv));
      const artistId = w.ctx.artistId;
      const venue = (await w.get("venues", r.id))!;
      const { doc, fields } = await noteOf(w, venue, artistId);
      if (wants) {
        // Adding a room that is already in the directory fills what the band has not said yet and links more; it never replaces.
        const next = await writeNote(w, venue, artistId, {
          ...(priv.loadInNotes && !fields.loadInNotes ? { loadInNotes: priv.loadInNotes } : {}), ...(priv.notes && !fields.notes ? { notes: priv.notes } : {}),
          contactIds: [...new Set([...fields.contactIds, ...((priv.contactIds as string[] | undefined) ?? [])])],
          promoterIds: [...new Set([...fields.promoterIds, ...((priv.promoterIds as string[] | undefined) ?? [])])],
          ...Object.fromEntries(VENUE_ROLE_FIELDS.map((k) => [k, [...new Set([...fields[k], ...((priv[k] as string[] | undefined) ?? [])])]])),
        });
        if (priv.promoterIds) await setVenuePromoters(w, artistId, r.id, next.promoterIds);
      } else if (doc?.deletedAt) await ensureNote(w, venue, artistId); // adding a room this band had archived brings it back
    }
    return r;
  }),
});
export const venuesUpdate = defineCommand({
  name: "venues.update", roles: [...VENUE_ROLES], input: patchInput(VenueIn),
  description:
    "Edit a venue. address and sound are whole objects (city and state required; sound needs provider): Roadie fills missing keys from the record, other callers send the whole object. notes and loadInNotes replace the text (to add, read first and resend). contactIds/promoterIds replace the list (prefer contacts.attach/detach for contacts; contacts.setRoles for who handles booking or is the day-of contact). ages is all|18|21. phone is the room's own line (stored E.164; a person's number goes on their contact) and submissionForm the link to its booking or music submission form. Name, address, type, region, capacity, ages, sound, website, instagram, phone, submissionForm and sources are the SHARED room: a change here changes it for every band that uses Roadie, " +
    "and your name goes in its history, so only change what you know is right. loadInNotes, notes, contactIds, promoterIds, bookingContactIds and dayOfContactIds are this band's private notes (admins only). Renaming updates its pitches and shows." + SHARED_EDIT_NOTE,
  run: (ctx, { id, patch }) => run(ctx, async (w) => {
    const sharedPatch = Object.fromEntries(Object.entries(patch).filter(([k, v]) => !isPrivateField(k) && v !== undefined));
    const privPatch = Object.fromEntries(Object.entries(patch).filter(([k, v]) => isPrivateField(k) && v !== undefined));
    refusePrivate(ctx, Object.keys(privPatch));
    const venue = await requireVenue(w, id);
    await requireVenueType(w, sharedPatch.type, venue.type);
    let changed = false;
    if (Object.keys(sharedPatch).length) changed = (await w.update("venues", id, sharedPatch)).changed;
    if (Object.keys(privPatch).length) {
      const artistId = await artistIdOf(w);
      // The autosave form sends the notes' rev: conflict checks follow the notes doc, not the shared one.
      if (ctx.baseRev?.id === id && !Object.keys(sharedPatch).length) ctx.baseRev = { id: venueNoteId(artistId, id), rev: ctx.baseRev.rev };
      await writeNote(w, venue, artistId, privPatch);
      if (privPatch.promoterIds) await setVenuePromoters(w, artistId, id, privPatch.promoterIds as string[]);
      changed = true;
    }
    return { id, changed };
  }),
});
export const venuesRemove = defineCommand({
  name: "venues.remove", roles: ["admin"], input: idInput,
  description: "Archive a venue for this band: it leaves this band's lists. The shared room stays for every other band (to fix a duplicate use venues.mergeInto).",
  run: (ctx, { id }) => run(ctx, async (w) => {
    const venue = await requireVenue(w, id);
    await archiveNote(w, venue, await artistIdOf(w));
    return { id, changed: true };
  }),
});

/** Merge two text notes: both kept, the incoming one after, nothing doubled. */
const joinText = (a?: string, b?: string) => (!a ? b : !b || a.includes(b) ? a : `${a}\n\n${b}`);

export const venuesMergeInto = defineCommand({
  name: "venues.mergeInto", roles: ["admin", "mcp"], input: z.strictObject({ from: z.string().min(1), into: z.string().min(1) }),
  description:
    "Merge a duplicate venue (from) into the one to keep (into), for EVERY band. Only Roadie's platform admins may merge; anyone else gets 403 forbidden: tell the person, don't retry. Their shows, pitches, promoter and festival-year links move to `into`, each band's private notes are joined onto its notes for `into`, " +
    "empty shared fields on `into` are filled from `from`, and `from` is archived with a pointer to `into` (its page redirects). One run: history.undoRun reverses it. Never returns another band's private notes.",
  run: async (ctx, { from, into }) => { await requirePlatformAdmin(ctx); return run(ctx, async (w) => {
    if (from === into) throw new AppError("invalid_input", "Pick a different venue to merge into", 400);
    const src = await requireVenue(w, from), dst = await requireVenue(w, into);
    const copy = { id: dst.id, name: dst.name as string, address: [dst.address?.street, dst.address?.city].filter(Boolean).join(", "), city: dst.address?.city as string | undefined };
    const moved = { shows: 0, pitches: 0, promoters: 0, editions: 0, notes: 0 };

    // Every band's shows, pitches and notes pointing at `from` move to `into`: past the platform-admin check, so system view.
    // Writes to ANOTHER band's records are `derived` (copies of the merge, which the caller's band couldn't undo); the caller's own
    // band's records are ordinary entries, so one Undo from this band puts them back.
    const foreign = <T,>(artistId: unknown, fn: () => Promise<T>) => (artistId && artistId !== ctx.artistId ? w.system(fn, { derived: true }) : fn());
    await w.system(async () => {
      for (const s of await w.query("shows", (q) => q.where("venue.id", "==", from))) { await foreign(s.artistId, () => w.update("shows", s.id, { venue: copy })); moved.shows++; }
      for (const p of await w.query("pitches", (q) => q.where("target.id", "==", from))) {
        if (p.target?.kind === "venue") { await foreign(p.artistId, () => w.update("pitches", p.id, { target: { ...p.target, id: into, name: dst.name } })); moved.pitches++; }
      }
      // promoterNotes: each band's promoter links.
      for (const [coll, key] of [["promoterNotes", "promoters"], ["editions", "editions"]] as const) {
        for (const d of await w.query(coll, (q) => q.where("venueIds", "array-contains", from))) {
          const ids = [...new Set((d.venueIds as string[]).map((x) => (x === from ? into : x)))];
          await foreign(d.artistId, () => w.update(coll, d.id, { venueIds: ids }));
          moved[key]++;
        }
      }

      // Each band's notes move across; where a band already has notes on `into` they are joined. Another band's content is written, never returned.
      const notes = await w.query("venueNotes", (q) => q.where("venueId", "==", from), { includeDeleted: true });
      const artists = new Set(notes.map((n) => n.artistId as string));
      for (const artistId of artists) {
        const mine = await noteOf(w, src, artistId), theirs = await noteOf(w, dst, artistId);
        if (!mine.doc && !hasPrivate(mine.fields)) continue;
        const a = theirs.fields, b = mine.fields;
        const joined = {
          loadInNotes: joinText(a.loadInNotes, b.loadInNotes) ?? null, notes: joinText(a.notes, b.notes) ?? null,
          contactIds: [...new Set([...a.contactIds, ...b.contactIds])], promoterIds: [...new Set([...a.promoterIds, ...b.promoterIds])],
          bookingContactIds: [...new Set([...a.bookingContactIds, ...b.bookingContactIds])], dayOfContactIds: [...new Set([...a.dayOfContactIds, ...b.dayOfContactIds])],
        };
        const archived = !!mine.doc?.deletedAt && !!theirs.doc?.deletedAt; // the room stays hidden for a band only if it hid both
        if (mine.doc?.deletedAt && !hasPrivate(mine.fields) && !theirs.doc) continue; // nothing to carry over
        await foreign(artistId, async () => {
          await writeNote(w, dst, artistId, joined);
          if (archived) await w.softDelete("venueNotes", venueNoteId(artistId, into));
          if (mine.doc && !mine.doc.deletedAt) await w.softDelete("venueNotes", venueNoteId(artistId, from));
        });
        moved.notes++;
      }
    });

    const fill = sharedOf(src);
    if (Object.keys(fill).length) await w.merge("venues", into, fill);
    await w.update("venues", from, { mergedInto: into });
    await w.softDelete("venues", from);
    return { id: into, merged: from, moved };
  }); },
});

// ---------- venue types ----------

/** The one list of venue types (src/schema/venueTypes.ts). A venue's type is the key; the label is what everyone sees. */
export const venueTypesAdd = defineCommand({
  name: "venueTypes.add", roles: [...VENUE_ROLES], input: z.strictObject({ label: z.string().trim().min(1) }),
  description: "Add a venue type (\"Winery\") to the list every band picks from, and return its key ({id}) to set as a venue's type. One that is already there (any case) is returned as it is ({existing: true})." + SHARED_EDIT_NOTE,
  run: (ctx, { label }) => run(ctx, async (w) => {
    await ensureVenueTypes(w);
    const key = slug(label);
    if (!key) throw new AppError("invalid_input", "Type a name with a letter or number in it", 400);
    const same = (await w.query("venueTypes", (q) => q.where("matchKey", "==", key).limit(1)))[0] ?? (await w.get("venueTypes", key));
    if (same && !same.deletedAt) return { id: same.id, existing: true };
    if (same) { await w.restore("venueTypes", same.id); await w.update("venueTypes", same.id, { label }); return { id: same.id }; }
    return w.create("venueTypes", { label }, { id: key });
  }),
});
export const venueTypesRename = defineCommand({
  name: "venueTypes.rename", roles: ["admin"], input: z.strictObject({ id: z.string().min(1), label: z.string().trim().min(1) }),
  description: "Rename a venue type for every band (Roadie's platform admins only). Its venues keep it (they hold the key, not the name).",
  run: async (ctx, { id, label }) => { await requirePlatformAdmin(ctx); return run(ctx, async (w) => {
    await ensureVenueTypes(w);
    const t = await w.get("venueTypes", id);
    if (!t || t.deletedAt) throw new AppError("not_found", "Venue type not found", 404);
    const clash = (await w.query("venueTypes", (q) => q.where("matchKey", "==", slug(label)).limit(2))).find((x) => x.id !== id);
    if (clash) throw new AppError("conflict", `There is already a type called ${clash.label}`, 409);
    return w.update("venueTypes", id, { label });
  }); },
});
export const venueTypesRemove = defineCommand({
  name: "venueTypes.remove", roles: ["admin"], input: idInput,
  description: "Take a venue type off the list for every band (Roadie's platform admins only). Refused while any venue still has it: change those venues first.",
  run: async (ctx, { id }) => { await requirePlatformAdmin(ctx); return run(ctx, async (w) => {
    await ensureVenueTypes(w);
    const used = await w.query("venues", (q) => q.where("type", "==", id));
    if (used.length) throw new AppError("conflict", `${used.length} ${used.length === 1 ? "venue has" : "venues have"} this type. Change ${used.length === 1 ? "it" : "them"} first.`, 409);
    return w.softDelete("venueTypes", id);
  }); },
});

export const promotersCreate = defineCommand({
  name: "promoters.create", roles: [...ROLES], input: PromoterIn,
  description: "Add a promoter or booking group. Same name merges into the existing one. kind: promoter|venueGroup|nonprofit|buyer. venueIds/contactIds are the whole lists; link contacts with contacts.attach. " +
    "notes and howToPitch are this band's private notes (other bands never see them); everything else is shared with every band.",
  run: (ctx, input) => run(ctx, (w) => createNoted(w, "promoters", input)),
});
export const promotersUpdate = defineCommand({
  name: "promoters.update", roles: [...ROLES], input: patchInput(PromoterIn),
  description: "Edit a promoter. kind: promoter|venueGroup|nonprofit|buyer. venueIds/contactIds replace the lists; link contacts with contacts.attach. " +
    "notes and howToPitch are this band's private notes (they replace the text: read first to add); everything else is shared with every band." + SHARED_EDIT_NOTE,
  run: (ctx, { id, patch }) => run(ctx, (w) => updateNoted(ctx, w, "promoters", id, patch as Record<string, unknown>)),
});
export const promotersRemove = defineCommand({
  name: "promoters.remove", roles: ["admin"], input: idInput, description: "Archive a promoter for every band (Roadie's platform admins only).",
  run: async (ctx, { id }) => { await requirePlatformAdmin(ctx); return db.softDelete(ctx, "promoters", id); },
});

export const festivalsCreate = defineCommand({
  name: "festivals.create", roles: [...ROLES], input: FestivalNew,
  description: "Add a festival or series. address is {city, state}: the one town it happens in (a series in several towns: its main one). Same name merges into the existing one. notes is this band's private notes (other bands never see them); everything else is shared with every band. Adding one this band archived brings it back.",
  run: (ctx, input) => run(ctx, async (w) => {
    const r = await createNoted(w, "festivals", input);
    if (r.merged) await unarchiveFestival(w, r.id);
    return r;
  }),
});
export const festivalsUpdate = defineCommand({
  name: "festivals.update", roles: [...ROLES], input: patchInput(FestivalIn),
  description: "Edit a festival. type: festival|series. contactIds replaces the list; link contacts with contacts.attach. Renaming updates its editions and their pitches. " +
    "address is {city, state}: the one town it happens in (a series in several towns: its main one). " +
    "notes is this band's private notes (replaces the text: read first to add); everything else is shared with every band." + SHARED_EDIT_NOTE,
  run: (ctx, { id, patch }) => run(ctx, (w) => updateNoted(ctx, w, "festivals", id, patch as Record<string, unknown>)),
});
export const festivalsPage = defineCommand({
  name: "festivals.page", roles: [...ROLES],
  description:
    "One page of the Festivals tab, in order: rows are {kind: edition|festival, id}, one per edition (a festival with no edition is one festival row). " +
    `q matches a festival's name or its contacts, like the booking search. sort: ${FESTIVAL_SORTS.join("|")} (deadline = application deadline, date = edition start, "-" = latest first; ` +
    `rows without one go last). Festivals and years this band archived are left out. year: only that year's editions, plus festivals with no edition at all yet. offset/limit page through it (limit default ${FESTIVAL_PAGE_SIZE}); total is every match, nextOffset null on the last page.`,
  input: z.strictObject({
    q: z.string().default(""), sort: z.enum(FESTIVAL_SORTS).default("name"), year: z.number().int().min(1900).max(2200).optional(),
    offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(500).default(FESTIVAL_PAGE_SIZE),
  }),
  async run(ctx, i) {
    const [allFestivals, allEditions, contacts, notes, gone] = await Promise.all([db.list(ctx, "festivals"), db.list(ctx, "editions"), db.list(ctx, "contacts"), bandNotesBy(ctx, "festivals"), archivedFor(ctx)]);
    const { festivals: listed, editions } = keepListed(allFestivals, allEditions, gone);
    // A festival whose years were all archived one by one has no row: it would read as one with no year yet.
    const had = new Set(allEditions.map((e) => e.festivalId)), has = new Set(editions.map((e) => e.festivalId));
    const festivals = listed.filter((f) => has.has(f.id) || !had.has(f.id));
    // A festival's contacts are this band's notes on it.
    const fests = festivals.map((f) => withBandNote("festivals", f, notes.get(f.id)));
    const all = festivalRows({ festivals: fests, editions, contacts } as unknown as Parameters<typeof festivalRows>[0], i.q, i.sort, i.year);
    const end = i.offset + i.limit;
    return { total: all.length, rows: all.slice(i.offset, end), nextOffset: end < all.length ? end : null };
  },
});
const HIDES = "It leaves this band's calendar, Festivals & series, search and Next 10, and other bands keep it. Its pitches, shows and notes stay. ";
export const festivalsRemove = defineCommand({
  name: "festivals.remove", roles: ["admin"], input: idInput,
  description: "Archive a festival or series, with all its years, for this band. " + HIDES + "Any of the band's admins may. Undo with festivals.restore. To archive one year use editions.remove.",
  run: (ctx, { id }) => run(ctx, async (w) => { await requireLive(w, "festivals", id); return { id, changed: await setArchived(w, "festivals", id, true) }; }),
});
export const festivalsRestore = defineCommand({
  name: "festivals.restore", roles: ["admin"], input: idInput,
  description: "Bring a festival or series this band archived back to its lists and calendar. A year archived by itself stays archived (editions.restore).",
  run: (ctx, { id }) => run(ctx, async (w) => { await requireLive(w, "festivals", id); return { id, changed: await setArchived(w, "festivals", id, false) }; }),
});
export const festivalsRemoveShared = defineCommand({
  name: "festivals.removeShared", roles: ["admin"], input: idInput,
  description: "Delete a festival and its years for EVERY band (Roadie's platform admins only; anyone else gets 403 forbidden: don't retry). To take it off this band's lists use festivals.remove.",
  run: async (ctx, { id }) => {
    await requirePlatformAdmin(ctx);
    return run(ctx, async (w) => {
      for (const e of await w.query("editions", (q) => q.where("festivalId", "==", id))) await w.softDelete("editions", e.id);
      return w.softDelete("festivals", id);
    });
  },
});

export const editionsCreate = defineCommand({
  name: "editions.create", roles: [...ROLES], input: EditionIn.extend({ festivalId: z.string().min(1) }),
  description: "Add a dated year of a festival (applications, deadline, dates). notes and payNotes are this band's private notes (other bands never see them); everything else is shared with every band.",
  run: (ctx, input) => run(ctx, async (w) => {
    const f = await w.get("festivals", input.festivalId);
    if (!f || f.deletedAt) throw new AppError("not_found", "Festival not found", 404);
    const r = await createNoted(w, "editions", { ...input, festivalName: f.name });
    await unarchiveFestival(w, f.id, r.merged ? r.id : undefined); // a new year of a festival this band had archived brings it back
    return r;
  }),
});
export const editionsUpdate = defineCommand({
  name: "editions.update", roles: [...ROLES], input: patchInput(EditionIn.omit({ festivalId: true })),
  description: "Edit an edition. Changing the label updates its pitches. notes and payNotes are this band's private notes (they replace the text: read first to add); everything else is shared with every band." + SHARED_EDIT_NOTE,
  run: (ctx, { id, patch }) => run(ctx, (w) => updateNoted(ctx, w, "editions", id, patch as Record<string, unknown>)),
});
export const editionsRemove = defineCommand({
  name: "editions.remove", roles: ["admin"], input: idInput,
  description: "Archive one year of a festival for this band. " + HIDES + "Any of the band's admins may. Undo with editions.restore. For the whole festival use festivals.remove.",
  run: (ctx, { id }) => run(ctx, async (w) => { await requireLive(w, "editions", id); return { id, changed: await setArchived(w, "editions", id, true) }; }),
});
export const editionsRestore = defineCommand({
  name: "editions.restore", roles: ["admin"], input: idInput,
  description: "Bring a festival year this band archived back to its lists and calendar (and its festival, if that was archived too).",
  run: (ctx, { id }) => run(ctx, async (w) => { const e = await requireLive(w, "editions", id); await unarchiveFestival(w, e.festivalId as string, id); return { id, changed: true }; }),
});
export const editionsRemoveShared = defineCommand({
  name: "editions.removeShared", roles: ["admin"], input: idInput,
  description: "Delete a festival year for EVERY band (Roadie's platform admins only; anyone else gets 403 forbidden: don't retry). To take it off this band's lists use editions.remove.",
  run: async (ctx, { id }) => { await requirePlatformAdmin(ctx); return db.softDelete(ctx, "editions", id); },
});

export const contactsCreate = defineCommand({
  name: "contacts.create", roles: [...ROLES], input: ContactIn.extend({ attachTo: z.strictObject({ kind: parentKind, id: z.string().min(1) }).optional() }),
  description: "Add a person to this band's contacts. Same email (or name when no email) merges into the band's existing contact. attachTo links them to a venue, promoter or festival. Contacts and their notes are this band's own (other bands never see them).",
  run: (ctx, { attachTo, ...input }) => run(ctx, async (w) => {
    const r = await createNoted(w, "contacts", await withKnownBy(w, input));
    if (attachTo) await attachContact(w, attachTo.kind, attachTo.id, r.id);
    return r;
  }),
});
export const contactsUpdate = defineCommand({
  name: "contacts.update", roles: [...ROLES], input: patchInput(ContactIn),
  description: "Edit a contact. emails/phones replace the lists (first email is primary; emails lowercased, phones stored E.164): read first. Use contacts.attach/detach for links. notes is this band's private notes (replaces the text: read first to add). " +
    "weKnow: true when someone in the band knows this person (\"we know Kate\", \"Sam's a friend\"), false to unmark (also clears knownBy); only when the person says so. " +
    "knownBy: the band members who know them, as musician ids (\"Ingrid knows Kate\"); replaces the list, and naming someone sets weKnow.",
  run: (ctx, { id, patch }) => run(ctx, async (w) => { await requireContact(w, id); return updateNoted(ctx, w, "contacts", id, await withKnownBy(w, patch as Record<string, unknown>)); }),
});
export const contactsRemove = defineCommand({
  name: "contacts.remove", roles: ["admin"], input: idInput, description: "Archive a contact and unlink them from places.",
  run: (ctx, { id }) => run(ctx, async (w) => {
    await requireContact(w, id);
    for (const kind of parentKind.options) {
      if (kind === "venues") {
        // Archiving a contact unlinks them from the band's venue notes.
        // An archived note (a room the band hid, or a merged duplicate) can't be written; the dead id there is skipped wherever contacts are read.
        for (const n of await w.query("venueNotes", (q) => q.where("contactIds", "array-contains", id))) {
          const drop = (k: string) => (n[k] as string[] | undefined)?.includes(id) ? { [k]: (n[k] as string[]).filter((x) => x !== id) } : {};
          await w.update("venueNotes", n.id, { contactIds: (n.contactIds as string[]).filter((x) => x !== id), ...drop("bookingContactIds"), ...drop("dayOfContactIds") });
        }
        continue;
      }
      // The band's festival and promoter notes carry the links.
      const { coll, key } = BAND_NOTES[kind];
      const parents = new Set((await w.query(coll, (q) => q.where("contactIds", "array-contains", id))).map((n) => n[key] as string));
      for (const pid of parents) await detachContact(w, kind, pid, id);
    }
    return w.softDelete("contacts", id);
  }),
});

const linkInput = z.strictObject({ contactId: z.string().min(1), kind: parentKind, id: z.string().min(1) });
export const contactsAttach = defineCommand({
  name: "contacts.attach", roles: [...ROLES], input: linkInput, description: "Link an existing contact to a venue, promoter, festival or act (an act's booker, manager or a member).",
  run: (ctx, i) => run(ctx, async (w) => { await attachContact(w, i.kind, i.id, i.contactId); return { id: i.contactId }; }),
});
export const contactsDetach = defineCommand({
  name: "contacts.detach", roles: [...ROLES], input: linkInput, description: "Unlink a contact from a venue, promoter, festival or act (a venue contact's roles go with it).",
  run: (ctx, i) => run(ctx, async (w) => { await detachContact(w, i.kind, i.id, i.contactId); return { id: i.contactId }; }),
});
export const contactsSetRoles = defineCommand({
  name: "contacts.setRoles", roles: [...ROLES],
  input: z.strictObject({ contactId: z.string().min(1), venueId: z.string().min(1), roles: z.array(z.enum(CONTACT_ROLES)) }),
  description:
    "Say what a contact does for this band at a venue: roles is their whole set, booking (who you pitch and book with) and/or dayOf (who to call on the day of a show); [] clears both. " +
    "Links them to the venue first if they aren't. Several people can share a role. A new show at the venue takes its first dayOf contact as the show's day-of contact; pitch emails go to booking contacts first.",
  run: (ctx, i) => run(ctx, async (w) => {
    const venue = await requireVenue(w, i.venueId);
    await requireContact(w, i.contactId);
    await setContactRoles(w, venue, await artistIdOf(w), i.contactId, i.roles);
    return { id: i.contactId };
  }),
});

// ---------- pitches ----------

const target = z.strictObject({ kind: z.enum(["venue", "promoter", "edition"]), id: z.string().min(1) });
const nextStep = z.strictObject({ text: z.string().min(1), due: dateStr });
const pitchDates = z.array(dateStr);
const COLL = { venue: "venues", promoter: "promoters", edition: "editions" } as const;

async function targetName(w: Writer, kind: keyof typeof COLL, id: string) {
  const t = await w.get(COLL[kind], id);
  if (!t || t.deletedAt) throw new AppError("not_found", `${kind} not found`, 404);
  return kind === "edition" ? `${t.festivalName} ${t.label}` : (t.name as string);
}
/** The artist this call is for (ctx.artistId). */
async function artistOf(w: Writer) {
  const a = await w.get("artists", w.ctx.artistId);
  if (!a || a.deletedAt) throw new AppError("not_found", "Set up the artist first", 404);
  return a;
}
function personnelFor(artist: Doc, configId: string | null | undefined): string[] | undefined {
  if (!configId) return undefined;
  const c = (artist.configurations as { id: string; musicianIds: string[] }[]).find((x) => x.id === configId);
  if (!c) throw new AppError("invalid_input", `No configuration "${configId}"`, 400);
  return c.musicianIds;
}
const activityOf = (w: Writer, pitchId: string) => pathOf("activity", { artistId: w.ctx.artistId, parent: { kind: "pitches", id: pitchId } });
async function requirePitch(w: Writer, id: string) {
  const p = await w.get("pitches", id);
  if (!p || p.deletedAt) throw new AppError("not_found", "Pitch not found", 404);
  return p;
}
async function requireUser(w: Writer, uid: string) {
  const u = await w.get("users", uid);
  if (!u || u.deletedAt) throw new AppError("not_found", "Assignee must be a signed-in person", 404);
}

const FlagIn = target.extend({
  pitchedAs: z.string().optional(), personnel: z.array(z.string()).optional(), assigneeId: z.string().optional(),
  nextStep: nextStep.optional(), notes: z.string().optional(), dates: pitchDates.optional(),
  campaignId: z.string().min(1).optional(),
});
export const pitchesFlag = defineCommand({
  name: "pitches.flag", roles: [...ROLES], description: "Add a venue, promoter or edition to the Pitch List. If it is already there, returns that pitch ({existing: true, campaignId}). " +
    "campaignId: the booking campaign a new pitch goes in (an active one; records.list campaigns); none = Ongoing. It never moves an existing pitch: pitches.setCampaign does that. " +
    "dates: possible dates for the gig [YYYY-MM-DD, ...], any number; they are stored sorted and unique. pitchedAs is a configuration id (context.now artist.configurations or records.get artists); assigneeId a user id (context.now band[].userId).",
  input: FlagIn,
  run: (ctx, i) => run(ctx, (w) => flagPitch(w, ctx, i)),
});

/** pitches.flag in a writer the caller already has (tours.addPitch flags a venue and puts it on the tour in one transaction). */
export async function flagPitch(w: Writer, ctx: Ctx, i: z.input<typeof FlagIn>): Promise<{ id: string; existing: boolean; campaignId: string | null }> {
  const artist = await artistOf(w);
  // Another band's pitch on the same target is theirs: only this band's own active pitch counts as "already there".
  const open = (await w.query("pitches", (q) => q.where("target.id", "==", i.id))).find((p) => p.target.kind === i.kind && isActive(p.status));
  if (open) return { id: open.id, existing: true, campaignId: (open.campaignId as string | undefined) ?? null };
  if (i.campaignId) await requireActiveCampaign(w, i.campaignId, artist.id);
  const name = await targetName(w, i.kind, i.id);
  const assigneeId = i.assigneeId ?? ctx.uid;
  await requireUser(w, assigneeId);
  const r = await w.create("pitches", {
    target: { kind: i.kind, id: i.id, name }, status: "toPitch",
    pitchedAs: i.pitchedAs, personnel: i.personnel ?? personnelFor(artist, i.pitchedAs) ?? [], assigneeId,
    nextStep: i.nextStep, notes: i.notes, dates: sortedDates(i.dates), showIds: [], ...(i.campaignId ? { campaignId: i.campaignId } : {}),
  });
  await w.create(activityOf(w, r.id), { type: "status", toStatus: "toPitch", text: "Added to Pitch List" });
  if (i.kind === "venue") await ensureNote(w, (await w.get("venues", i.id))!, artist.id); // the band now cares about this room
  if (i.kind === "edition") { const e = await w.get("editions", i.id); if (e) await unarchiveFestival(w, e.festivalId as string, e.id); }
  return { id: r.id, existing: false, campaignId: i.campaignId ?? null };
}

const pitchPatch = z.strictObject({
  pitchedAs: z.string().nullable().optional(), personnel: z.array(z.string()).optional(), assigneeId: z.string().nullable().optional(),
  nextStep: nextStep.nullable().optional(), notes: z.string().nullable().optional(), dates: pitchDates.optional(),
});
export const pitchesUpdate = defineCommand({
  name: "pitches.update", roles: [...ROLES], description: "Edit a pitch: pitchedAs (configuration id from context.now artist.configurations or records.get artists; null for not sure; fills personnel unless given), personnel, assigneeId (user id, context.now band[].userId), nextStep {text, due} (the follow-up date), notes, dates (the whole list of possible dates [YYYY-MM-DD, ...]; replaces the old list, stored sorted; [] clears).",
  input: z.strictObject({ id: z.string().min(1), patch: pitchPatch }),
  run: (ctx, { id, patch }) => run(ctx, async (w) => {
    await requirePitch(w, id);
    const p: Record<string, unknown> = { ...patch };
    if (patch.pitchedAs && !patch.personnel) p.personnel = personnelFor(await artistOf(w), patch.pitchedAs);
    if (patch.assigneeId) await requireUser(w, patch.assigneeId);
    if (patch.dates) p.dates = sortedDates(patch.dates);
    return w.update("pitches", id, p);
  }),
});

export const pitchesMove = defineCommand({
  name: "pitches.move", roles: [...ROLES], description: "Move a pitch to another status and log it on the timeline. Statuses: idea = Future Pitch, a place we might pitch later; toPitch = To Pitch, on the list, not sent; pitched = we sent it, waiting to hear back; talking; booked; declined = They Declined, they said no; dropped = We Declined, we stopped. " +
    "Moving to pitched/talking records contact now (how \"I pitched X today\" is logged). booked alone creates no show: use shows.create with pitchId (\"Booked it\").",
  input: z.strictObject({ id: z.string().min(1), status: pitchStatus, text: z.string().optional() }),
  run: (ctx, i) => run(ctx, async (w) => {
    const p = await requirePitch(w, i.id);
    if (p.status === i.status) return { id: i.id, changed: false };
    // One active pitch per place per band (as flagPitch keeps it): reopening a closed pitch can't make a second one.
    if (isActive(i.status) && !isActive(p.status)) {
      const other = (await w.query("pitches", (q) => q.where("target.id", "==", p.target.id)))
        .find((o) => o.id !== p.id && !o.deletedAt && o.target.kind === p.target.kind && isActive(o.status));
      if (other) throw new AppError("conflict", `${p.target.name} already has an open pitch. Work on that one instead.`, 409);
    }
    await w.update("pitches", i.id, { status: i.status, ...(["pitched", "talking"].includes(i.status) ? { lastContactAt: w.now } : {}), ...(i.status === "booked" && p.nextStep ? { nextStep: null } : {}) });
    await w.create(activityOf(w, i.id), { type: "status", fromStatus: p.status, toStatus: i.status, text: i.text });
    return { id: i.id, changed: true };
  }),
});

export const pitchesComment = defineCommand({
  name: "pitches.comment", roles: ["admin", "mcp"], description: "Post to the discussion thread on a pitch (the team talking). For a call, email, visit or note on the timeline use pitches.log.",
  input: z.strictObject({ id: z.string().min(1), body: z.string().min(1) }),
  run: (ctx, i) => run(ctx, async (w) => { await requirePitch(w, i.id); return w.create(pathOf("comments", { artistId: w.ctx.artistId, parent: { kind: "pitches", id: i.id } }), { authorId: ctx.uid, body: i.body }); }),
});
export const pitchesLog = defineCommand({
  name: "pitches.log", roles: [...ROLES], description: "Timeline entry on a pitch: a call, email or visit (sets last contact) or a note. The discussion thread is pitches.comment.",
  input: z.strictObject({ id: z.string().min(1), type: z.enum(["call", "email", "visit", "note"]), text: z.string().min(1) }),
  run: (ctx, i) => run(ctx, async (w) => {
    await requirePitch(w, i.id);
    const r = await w.create(activityOf(w, i.id), { type: i.type, text: i.text });
    if (i.type !== "note") await w.update("pitches", i.id, { lastContactAt: w.now });
    return r;
  }),
});
export const pitchesRemove = defineCommand({
  name: "pitches.remove", roles: ["admin"], input: idInput, description: "Take a pitch off the Pitch List (archive).",
  run: (ctx, { id }) => db.softDelete(ctx, "pitches", id),
});

// ---------- email ----------

export const templatesCreate = defineCommand({
  name: "emailTemplates.create", roles: ["admin", "mcp"], input: EmailTemplateInput.omit({ artistId: true }).extend({ targetKinds: arr(EmailTemplateInput.shape.targetKinds) }),
  description: "Add an email template. Use {{venue.name}}, {{contact.firstName}}, {{user.name}}, {{artist.name}} etc. Write the message in body as plain text; html is for the app's formatted editor.",
  run: (ctx, input) => db.create(ctx, "emailTemplates", templateBody(input)),
});
/** A template's body follows its html (sanitized) when html is given; a new plain `body` alone drops the old html. */
function templateBody<T extends { body?: string; html?: string }>(v: T): T {
  if (v.html !== undefined) {
    const html = sanitizeHtml(v.html);
    return { ...v, html, body: htmlToText(html) };
  }
  return v.body !== undefined ? { ...v, html: "" } : v;
}
export const templatesUpdate = defineCommand({
  name: "emailTemplates.update", roles: ["admin", "mcp"], input: patchInput(EmailTemplateInput.omit({ artistId: true })), description: "Edit an email template.",
  run: (ctx, { id, patch }) => db.update(ctx, "emailTemplates", id, templateBody(patch as { body?: string; html?: string }) as Record<string, unknown>),
});
export const templatesRemove = defineCommand({
  name: "emailTemplates.remove", roles: ["admin"], input: idInput, description: "Delete an email template.",
  run: (ctx, { id }) => db.softDelete(ctx, "emailTemplates", id),
});

export const pitchesSendEmail = defineCommand({
  name: "pitches.sendEmail", roles: ["admin"],
  description: "Send an already filled-in email from the booking mailbox (or the caller's own Gmail when the band has none), log emailSent on the pitch timeline and set lastContactAt. The thread lands on the pitch's place (see email.send). pitchIds: more pitches the same email covers (each gets the same log). Refuses text that still has {{fields}}.",
  input: z.strictObject({
    id: z.string().min(1), to: z.array(emailSchema).min(1), cc: z.array(emailSchema).optional(),
    subject: z.string().min(1), body: z.string().min(1), threadId: z.string().optional(), markPitched: z.boolean().default(false),
    pitchIds: z.array(z.string().min(1)).optional(),
  }),
  async run(ctx, { id, ...i }) {
    const r = await sendMail(ctx, { ...i, pitchId: id, place: await placeOfPitch(ctx, await requirePitchDoc(ctx, id)) });
    return { id: r.activityId, messageId: r.messageId, threadId: r.threadId };
  },
});

export const pitchesDraftEmail = defineCommand({
  name: "pitches.draftEmail", roles: ["admin", "mcp"],
  description:
    "Write an email as a DRAFT in the booking mailbox (or the caller's own Gmail when the band has none; never sends) and note it on the pitch timeline. A person reviews and sends it from the app. " +
    "Refuses text that still has {{fields}}.",
  input: z.strictObject({
    id: z.string().min(1), to: z.array(emailSchema).min(1), cc: z.array(emailSchema).optional(),
    subject: z.string().min(1), body: z.string().min(1), threadId: z.string().optional(),
    pitchIds: z.array(z.string().min(1)).optional(),
  }),
  run: (ctx, { id, ...i }) => draftMail(ctx, { ...i, pitchId: id }),
});

export const pitchesCheckReplies = defineCommand({
  name: "pitches.checkReplies", roles: ["admin"],
  description: "Look in the Gmail threads on this pitch's place and add new replies to the timeline as emailReply.",
  input: idInput,
  run: (ctx, { id }) => checkPitchReplies(ctx, id),
});

export const bookingCommands = [
  venuesCreate, venuesUpdate, venuesRemove, venuesMergeInto, promotersCreate, promotersUpdate, promotersRemove,
  venueTypesAdd, venueTypesRename, venueTypesRemove,
  festivalsCreate, festivalsUpdate, festivalsRemove, festivalsRestore, festivalsRemoveShared, festivalsPage, editionsCreate, editionsUpdate, editionsRemove, editionsRestore, editionsRemoveShared,
  contactsCreate, contactsUpdate, contactsRemove, contactsAttach, contactsDetach, contactsSetRoles,
  pitchesFlag, pitchesUpdate, pitchesMove, pitchesComment, pitchesLog, pitchesRemove,
  templatesCreate, templatesUpdate, templatesRemove, pitchesSendEmail, pitchesDraftEmail, pitchesCheckReplies,
];
