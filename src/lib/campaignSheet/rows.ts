/**
 * The campaign sheet's rows (docs/designs/campaign-sheet section 3): one row per pitch in the page's scope, joined to its place
 * (the venue, the promoter, or the festival year and its festival) and with its email cells worked out once. Unlike the list
 * view (listRows), a place with two pitches in scope shows twice; the Status cell tells them apart.
 *
 * Pass the same `cache` map on every call: a row whose pitch, place and threads haven't changed comes back as the same object,
 * so memoised cells don't re-render.
 */
import { goneQuiet } from "@/lib/booking";
import { emailCells, type CellPitch, type EmailCells, type ThreadLike } from "@/lib/emailCells";

type Address = { city?: string; state?: string } | null | undefined;
export interface SheetPitch extends CellPitch {
  target: { kind: "venue" | "promoter" | "edition" | string; id: string; name: string };
  rev?: number; pitchedAs?: string | null; dates?: readonly string[]; notes?: string | null; campaignId?: string | null;
  gmailDrafts?: readonly { draftId: string; scheduled?: boolean; subject: string; threadId: string; account: string; messageId: string; at: string }[];
}
export interface SheetBooking<P extends SheetPitch = SheetPitch> {
  venues: readonly { id: string; name: string; address: Address; type?: string; promoterIds: readonly string[]; contactIds: readonly string[]; bookingContactIds?: readonly string[]; website?: string; phone?: string; submissionForm?: string }[];
  promoters: readonly { id: string; name: string; venueIds: readonly string[]; contactIds: readonly string[]; website?: string }[];
  festivals: readonly { id: string; name: string; address?: Address; contactIds: readonly string[]; website?: string }[];
  editions: readonly { id: string; festivalId: string; label: string; appOpens?: { date: string; sure: string }; appDeadline?: { date: string; sure: string }; startDate?: string; endDate?: string; applyUrl?: string }[];
  contacts: readonly { id: string; emails: readonly string[]; phones: readonly string[] }[];
  pitches: readonly P[];
}

/** A venue-calendar show on the pitch (Pitch this), with the answer to our ask to open it. */
export interface PitchedShow { eventId: string; name: string; date: string; response?: string }

export interface SheetRow<P extends SheetPitch = SheetPitch> {
  /** The pitch id: the row's key everywhere (cells, picks, saves). */
  id: string;
  pitch: P;
  kind: "venue" | "promoter" | "edition";
  /** The place the pitch is on (pitch.target.id). */
  placeId: string;
  name: string;
  type: "Venue" | "Festival" | "Promoter";
  /** A venue's or festival's town; each town a promoter's venues are in. */
  cities: string[];
  states: string[];
  venueType?: string;
  /** A venue's first promoter; a promoter's own row, itself. */
  promoter?: { id: string; name: string };
  festival?: { id: string; name: string };
  website?: string;
  /** The place's first contact's first email. */
  email?: string;
  /** A number to call: a venue's booking contact's, else the room's own line, else the first one any of the place's contacts has. */
  phone?: string;
  /** Where acts ask to play: a venue's submission form, a festival year's application link. */
  form?: string;
  /** Any of the place's contacts has an email or a phone. */
  hasContact: boolean;
  appOpens?: { date: string; sure: string }; deadline?: { date: string; sure: string }; startDate?: string; endDate?: string;
  weKnow: boolean;
  /** Pitched or Talking and gone quiet (the list's yellow row). */
  quiet: boolean;
  cells: EmailCells;
  /** The shows on the pitch, soonest first (the Responses column). */
  shows: readonly PitchedShow[];
}

export type RowCache<P extends SheetPitch = SheetPitch> = Map<string, { sig: string; row: SheetRow<P> }>;

const NO_SHOWS: readonly PitchedShow[] = [];
const uniq = (xs: (string | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];
const site = (w?: string) => (w?.trim() ? w.trim() : undefined);
const threadSig = (t: ThreadLike) => [t.id, t.subject, t.firstDate, t.lastDate, t.lastDirection, t.messageCount, t.target.id, (t.pitchIds ?? [t.pitchId]).join("+"),
  (t.removedPitchIds ?? []).join("+"), t.createdAt?.toMillis(), t.lastSeenAt?.toMillis()].join("|");

export function sheetRows<P extends SheetPitch>(b: SheetBooking<P>, scope: (p: P) => boolean, threads: readonly ThreadLike[], today: string, zone: string,
  opts: { weKnow?: ReadonlySet<string>; cache?: RowCache<P>; shows?: ReadonlyMap<string, readonly PitchedShow[]> } = {}): SheetRow<P>[] {
  const venues = new Map(b.venues.map((v) => [v.id, v]));
  const promoters = new Map(b.promoters.map((p) => [p.id, p]));
  const festivals = new Map(b.festivals.map((f) => [f.id, f]));
  const editions = new Map(b.editions.map((e) => [e.id, e]));
  const contacts = new Map(b.contacts.map((c) => [c.id, c]));
  const phoneOf = (ids: readonly string[]) => ids.map((id) => contacts.get(id)?.phones[0]).find(Boolean);
  const reach = (ids: readonly string[], booking: readonly string[] = [], line?: string) => {
    const c = contacts.get(ids[0]);
    return { email: c?.emails[0], phone: phoneOf(booking.filter((id) => ids.includes(id))) ?? (line?.trim() || undefined) ?? phoneOf(ids), hasContact: ids.some((id) => { const x = contacts.get(id); return !!x && (x.emails.length > 0 || x.phones.length > 0); }) };
  };
  // Threads by the place they're on and by pitch, so each row reads only its own (emailCells filters again; this just narrows).
  const byPlace = new Map<string, ThreadLike[]>();
  for (const t of threads) byPlace.set(t.target.id, [...(byPlace.get(t.target.id) ?? []), t]);
  const byPitch = new Map<string, ThreadLike[]>();
  for (const t of threads) for (const id of t.pitchIds ?? (t.pitchId ? [t.pitchId] : [])) byPitch.set(id, [...(byPitch.get(id) ?? []), t]);

  const seen = new Set<string>();
  const out: SheetRow<P>[] = [];
  for (const p of b.pitches) {
    if (!scope(p)) continue;
    const kind = p.target.kind === "promoter" ? "promoter" : p.target.kind === "edition" ? "edition" : "venue";
    let row: Omit<SheetRow<P>, "cells" | "quiet" | "pitch" | "id" | "shows">;
    let threadPlace = p.target.id;
    if (kind === "venue") {
      const v = venues.get(p.target.id);
      const pr = v?.promoterIds.map((id) => promoters.get(id)).find(Boolean);
      row = { kind, placeId: p.target.id, name: v?.name ?? p.target.name, type: "Venue", cities: uniq([v?.address?.city]), states: uniq([v?.address?.state]),
        venueType: v?.type, promoter: pr ? { id: pr.id, name: pr.name } : undefined, website: site(v?.website), form: site(v?.submissionForm), ...reach(v?.contactIds ?? [], v?.bookingContactIds, v?.phone), weKnow: !!opts.weKnow?.has(p.target.id) };
    } else if (kind === "promoter") {
      const pr = promoters.get(p.target.id);
      const vs = (pr?.venueIds ?? []).map((id) => venues.get(id));
      row = { kind, placeId: p.target.id, name: pr?.name ?? p.target.name, type: "Promoter", cities: uniq(vs.map((v) => v?.address?.city)), states: uniq(vs.map((v) => v?.address?.state)),
        promoter: { id: p.target.id, name: pr?.name ?? p.target.name }, website: site(pr?.website), ...reach(pr?.contactIds ?? []), weKnow: false };
    } else {
      const e = editions.get(p.target.id), f = e ? festivals.get(e.festivalId) : undefined;
      if (e) threadPlace = e.festivalId;
      row = { kind, placeId: p.target.id, name: f && e ? `${f.name} ${e.label}` : p.target.name, type: "Festival", cities: uniq([f?.address?.city]), states: uniq([f?.address?.state]),
        festival: f ? { id: f.id, name: f.name } : undefined, website: site(f?.website), form: site(e?.applyUrl), ...reach(f?.contactIds ?? []), weKnow: false,
        appOpens: e?.appOpens, deadline: e?.appDeadline, startDate: e?.startDate, endDate: e?.endDate };
    }
    const mine = [...new Set([...(byPitch.get(p.id) ?? []), ...(byPlace.get(threadPlace) ?? [])])];
    const shows = opts.shows?.get(p.id) ?? NO_SHOWS;
    const sig = JSON.stringify([pitchSig(p), row, mine.map(threadSig), shows, today, zone]);
    seen.add(p.id);
    const hit = opts.cache?.get(p.id);
    if (hit && hit.sig === sig) { out.push(hit.row); continue; }
    const full: SheetRow<P> = { id: p.id, pitch: p, ...row, quiet: goneQuiet(p, today, zone), cells: emailCells(p, mine, threadPlace, today, zone), shows };
    opts.cache?.set(p.id, { sig, row: full });
    out.push(full);
  }
  if (opts.cache) for (const id of [...opts.cache.keys()]) if (!seen.has(id)) opts.cache.delete(id);
  return out;
}

/** A pitch's identity for the cache: its rev when it has one, else everything it holds (Timestamps as millis). */
function pitchSig(p: SheetPitch): unknown {
  const ms = (t?: { toMillis?: () => number } | null) => t?.toMillis?.();
  return [p.id, p.rev, p.status, p.nextStep, p.pitchedAs, p.dates, p.notes, p.campaignId, p.gmailDrafts, p.target, ms(p.lastContactAt), ms(p.createdAt)];
}
