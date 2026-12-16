"use client";
import Link, { useArtist, useArtistRouter as useRouter, useZone } from "@/lib/artist";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCollection, type Row } from "@/lib/firestore-hooks";
import { STATUS_LABEL, isActive, sortedDates, datePast, fmtPitchDate, todayStr, type Status } from "@/lib/booking";
import { useCommand, ErrorBox, PickChip, Select } from "@/components/ui";
import { CONTACT_ROLES, ROLE_LABEL, fmtPhone, rolesOf, withNotes, type NoteFields } from "@/lib/venues";
import { withBandNote, type BandNoteFields } from "@/lib/bandNotes";
import { REGION_LABEL } from "@/lib/regions";
import { SaveStatus } from "@/components/SaveStatus";
import { PencilButton } from "@/components/InlineValue";
import { DraftNote } from "@/components/drafts/UnfinishedCard";
import { useAutosave } from "@/lib/autosave";
import { useDraft } from "@/lib/drafts";
import { newMutationId, type CommandMeta } from "@/lib/commands";
import type { Campaign, Venue, VenueNote, Promoter, Festival, Edition, Contact, Pitch, Comment, FestivalNote, EditionNote, PromoterNote, ContactNote } from "@/schema";
import { VenueTypeSelect } from "@/components/booking/VenueTypeSelect";
import { linkLabel, withScheme } from "@/lib/links";
import { campaignArg, useFlagCampaign } from "@/components/booking/FlagCampaign";
import { US_ZONES } from "@/lib/timezone";

export type PitchRow = Row<Omit<Pitch, "createdAt" | "updatedAt" | "deletedAt" | "lastContactAt">> & { lastContactAt?: { toMillis(): number }; createdAt?: { toMillis(): number } };

/** A venue as the band sees it: the shared room with this band's private notes laid over it (so `contactIds` etc. are the band's own). */
export type VenueRow = Row<Omit<Venue, keyof NoteFields>> & NoteFields;
/** Festivals, years, contacts and promoters as the band sees them: the shared record with this band's notes laid over it (withBandNote). */
export type Noted<T> = T & BandNoteFields;
/** A promoter always has the band's venueIds and contactIds. */
export type PromoterRow = Noted<Row<Promoter>> & { venueIds: string[]; contactIds: string[] };
/** A festival with this band's notes on it: contactIds is always there (the band's, from its festivalNotes). */
export type FestivalRow = Noted<Row<Festival>> & { contactIds: string[] };

/**
 * All booking collections, live. Small data set, so every page just loads what it needs.
 * Venues are the shared directory (everyone reads it); the band's private notes are `venueNotes` (admins only, so for members nothing
 * but the venues is loaded). `venues` leaves out rooms this band archived and carries the band's notes; `venueNotes` has them all, archived too.
 * Festivals, years, promoters and contacts likewise carry this band's notes (`bandNotes` has the notes docs, for their revs).
 * Pitches are this band's only.
 */
export function useBooking() {
  const { artistId, role } = useArtist();
  const admin = role === "admin";
  const mine = { where: [["artistId", "==", artistId]] as [string, "==", string][], skip: !admin };
  const venues = useCollection<Venue>("venues");
  const notes = useCollection<VenueNote>("venueNotes", { ...mine, includeDeleted: true });
  const promoters = useCollection<Promoter>("promoters", { skip: !admin });
  const festivals = useCollection<Festival>("festivals", { skip: !admin });
  const editions = useCollection<Edition>("editions", { skip: !admin });
  // Contacts are this band's own (contacts/{id}.artistId).
  const contacts = useCollection<Contact>("contacts", mine);
  const pitches = useCollection<PitchRow>("pitches", mine);
  const fNotes = useCollection<FestivalNote>("festivalNotes", mine);
  const eNotes = useCollection<EditionNote>("editionNotes", mine);
  const pNotes = useCollection<PromoterNote>("promoterNotes", mine);
  const cNotes = useCollection<ContactNote>("contactNotes", mine);
  // Booking campaigns (#82): admins only, like pitches. Archived ones (an undone campaigns.create) are left out.
  const campaigns = useCollection<Campaign>("campaigns", mine);
  const venueNotes = useMemo(() => new Map((notes.rows ?? []).map((n) => [n.venueId, n])), [notes.rows]);
  const venueRows = useMemo<VenueRow[]>(
    () => (venues.rows ?? []).filter((v) => !venueNotes.get(v.id)?.deletedAt).map((v) => withNotes(v, venueNotes.get(v.id)) as VenueRow),
    [venues.rows, venueNotes]);
  const bandNotes = useMemo(() => ({
    festivals: new Map((fNotes.rows ?? []).map((n) => [n.festivalId, n])),
    editions: new Map((eNotes.rows ?? []).map((n) => [n.editionId, n])),
    promoters: new Map((pNotes.rows ?? []).map((n) => [n.promoterId, n])),
    contacts: new Map((cNotes.rows ?? []).map((n) => [n.contactId, n])),
  }), [fNotes.rows, eNotes.rows, pNotes.rows, cNotes.rows]);
  const noted = useMemo(() => ({
    promoters: (promoters.rows ?? []).map((d) => withBandNote("promoters", d, bandNotes.promoters.get(d.id)) as PromoterRow),
    festivals: (festivals.rows ?? []).map((d) => withBandNote("festivals", d, bandNotes.festivals.get(d.id)) as FestivalRow),
    editions: (editions.rows ?? []).map((d) => withBandNote("editions", d, bandNotes.editions.get(d.id)) as Noted<Row<Edition>>),
    contacts: (contacts.rows ?? []).map((d) => withBandNote("contacts", d, bandNotes.contacts.get(d.id)) as Noted<Row<Contact>>),
  }), [promoters.rows, festivals.rows, editions.rows, contacts.rows, bandNotes]);
  return {
    venues: venueRows, venueNotes, bandNotes, ...noted, pitches: pitches.rows ?? [], campaigns: campaigns.rows ?? [],
    loading: [venues, notes, promoters, festivals, editions, contacts, pitches, fNotes, eNotes, pNotes, cNotes, campaigns].some((c) => c.loading),
  };
}

export const KIND_PATH = { venue: "venues", promoter: "promoters", edition: "editions", festival: "festivals", contact: "contacts", act: "acts" } as const;
/** Contacts have their own section (/contacts); everything else lives under /booking. */
export const hrefFor = (kind: keyof typeof KIND_PATH, id: string) => kind === "contact" ? `/contacts/${id}` : `/booking/${KIND_PATH[kind]}/${id}`;

export { BackLink } from "@/components/BackLink";

/** A contact's web links (LinkedIn, their agency's page), each opening in a new tab. */
export function ContactLinks({ links, testid = "contact-links" }: { links: string[]; testid?: string }) {
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1 text-sm" data-testid={testid}>
      {links.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer" className="link">{linkLabel(u)} ↗</a>)}
    </span>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(text); } catch {
      const t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select();
      try { document.execCommand("copy"); } finally { t.remove(); }
    }
    setDone(true); setTimeout(() => setDone(false), 1500);
  }
  return <button type="button" className="btn ghost sm" onClick={copy} data-testid="copy-email" data-copy={text}>{done ? "Copied" : label}</button>;
}

export function StatusChip({ status, label }: { status: string; /** Instead of the status's name ("3 Pitched"). */ label?: string }) {
  const cls = status === "booked" ? "g" : status === "declined" || status === "dropped" ? "" : status === "idea" || status === "toPitch" ? "a" : "m";
  return <span className={`chip ${cls}`} data-testid="status-chip">{label ?? STATUS_LABEL[status as Status] ?? status}</span>;
}

/** The status shown beside a page title: neutral pill, green when booked. */
export function StatusPill({ status }: { status: string }) {
  return <span className={`pill${status === "booked" ? " ok" : ""}`} data-testid="status-chip">{STATUS_LABEL[status as Status] ?? status}</span>;
}

/** The flag used for the pitch list; `filled` when the thing is on it. */
export const FlagIcon = ({ filled }: { filled: boolean }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M6 3v18M6 4h12l-3 4 3 4H6" />
  </svg>
);

/**
 * A pitch's configuration, picked from the artist's configurations (stores the id; "" = not sure yet). With none yet,
 * admins get the link to make some instead of an empty dropdown. Pitches are admin-only, so the link is always allowed.
 */
export function ConfigurationPicker({ value, onChange, testid, onKeyDown }: { value: string; onChange(id: string): void; testid?: string; onKeyDown?: React.KeyboardEventHandler }) {
  const artist = useArtist();
  const configs = artist.doc?.configurations ?? [];
  const edit = artist.role === "admin" && <Link href="/admin/artist" className="link text-[0.8125rem] font-semibold" data-testid="edit-configurations">{configs.length === 0 ? "Add configurations" : "Edit"}</Link>;
  return (
    <div className="grid gap-1" onKeyDown={onKeyDown}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="lbl">Configuration</span>
        {edit}
      </div>
      {configs.length === 0
        ? <span className="s">No configurations yet.</span>
        : <Select<string> value={value} onChange={onChange} placeholder="Not sure yet" label="Configuration" testid={testid} options={configs.map((c) => [c.id, c.name] as [string, string])} />}
    </div>
  );
}

/**
 * A pitch's possible dates: one date input with a round + beside it, and the dates so far as chips ("Sat, Nov 21") with an x to
 * remove each. + (or Enter in the input) adds the typed date, the input clears, + is off while it is empty, a date already there is
 * ignored. `dates` is the sorted, unique list; the one control used by the flag form, the pitch page and the venue page.
 */
export function PitchDatesField({ dates, onChange, onBlur, testid, today: todayIn }: { dates: string[]; onChange(dates: string[]): void; onBlur?(): void; testid: string; today?: string }) {
  const zone = useZone(), today = todayIn ?? todayStr(zone);
  const [draft, setDraft] = useState("");
  // A date typed but not added with + still counts: leaving the input (to Save, or to any other field) adds it.
  function add() {
    if (draft) onChange(sortedDates([...dates, draft]));
    setDraft("");
  }
  const enter = (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); add(); } };
  return (
    <div className="grid gap-2" data-testid={testid} onBlur={onBlur}>
      <label className="lbl" htmlFor={`${testid}-date`}>Possible dates</label>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5">
          <input id={`${testid}-date`} className="input !w-auto" type="date" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={enter} onBlur={add} data-testid={`${testid}-date`} />
          <button type="button" className="round-btn" aria-label="Add date" disabled={!draft} onClick={add} data-testid={`${testid}-add`}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
          </button>
        </div>
        {dates.map((d, i) => <RemovableDateChip key={d} date={d} today={today} onRemove={() => onChange(dates.filter((x) => x !== d))} testid={testid} index={i} />)}
      </div>
    </div>
  );
}

/** A date chip with its × button: the one used by the editor and by the pitch card's quick-remove. */
function RemovableDateChip({ date, today, onRemove, testid, index, busy }: { date: string; today: string; onRemove(): void; testid: string; index: number; busy?: boolean }) {
  return (
    <span className={`chip w lg ${datePast(date, today) ? "opacity-60" : ""}`} data-past={datePast(date, today) ? "1" : "0"} data-testid={`${testid}-chip-${index}`}>
      {fmtPitchDate(date)}
      <button type="button" aria-label={`Remove ${fmtPitchDate(date)}`} disabled={busy} onClick={onRemove} data-testid={`${testid}-remove-${index}`}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </span>
  );
}

/** A pitch's dates as read-only chips, past ones dimmed. Nothing when there are none (pass `empty` to say so). With `onRemove` each chip gets a × that calls it with the date. */
export function PitchDates({ dates, today, testid, empty, onRemove, busy }: { dates?: readonly string[]; today: string; testid?: string; empty?: string; onRemove?(date: string): void; busy?: boolean }) {
  const list = sortedDates(dates);
  if (!list.length) return empty ? <span className="s" data-testid={testid}>{empty}</span> : null;
  return (
    <span className="flex flex-wrap items-center gap-1.5" data-testid={testid}>
      {onRemove ? list.map((d, i) => <RemovableDateChip key={d} date={d} today={today} busy={busy} onRemove={() => onRemove(d)} testid={testid ?? "pitch-dates"} index={i} />)
        : list.map((d) => <span key={d} className={`chip w ${datePast(d, today) ? "opacity-60" : ""}`} data-past={datePast(d, today) ? "1" : "0"}>{fmtPitchDate(d)}</span>)}
    </span>
  );
}

/**
 * Flag = add to the Pitch List. `button` is the flag itself (filled = already there; tapping it opens the pitch, unflagged opens
 * the form). `form` is the add form: render it under the row's button line, never inside the button's flex row.
 * `strip` is the summary of the open pitch (configuration, dates, last comment); it is empty while there is no pitch.
 */
function useFlag(kind: "venue" | "promoter" | "edition", id: string, pitches: PitchRow[], opts: { big?: boolean; square?: boolean; label?: string } = {}) {
  const { call, error, busy } = useCommand();
  const router = useRouter();
  const open = pitches.find((p) => p.target.kind === kind && p.target.id === id && isActive(p.status));
  const [showForm, setShowForm] = useState(false);
  const [pitchedAs, setPitchedAs] = useState("");
  const [comment, setComment] = useState("");
  const [dates, setDates] = useState<string[]>([]);
  const btn = useRef<HTMLButtonElement>(null);
  const formOpen = showForm && !open;

  function close() { setShowForm(false); setPitchedAs(""); setComment(""); setDates([]); btn.current?.focus(); }
  const fc = useFlagCampaign();
  async function tap(e: React.MouseEvent) {
    e.preventDefault(); e.stopPropagation();
    if (open) return router.push(`/booking/pitches/${open.id}`);
    if (formOpen) return close();
    if (await fc.ask()) setShowForm(true); // which campaign (#82), once per page
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    const r = await call<{ id: string }>("pitches.flag", { kind, id, ...(dates.length ? { dates } : {}), ...(pitchedAs ? { pitchedAs } : {}), ...campaignArg(fc.chosen) });
    if (!r) return;
    // the first comment is a real comment on the new pitch (its timeline), not the pitch's notes field
    if (comment.trim()) await call("pitches.comment", { id: r.id, body: comment.trim() });
    close();
  }
  const escape = (e: React.KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };

  const button = (
    <button ref={btn} type="button" onClick={tap} onKeyDown={(e) => { if (formOpen) escape(e); }} disabled={busy} data-testid={`flag-${id}`} data-flagged={open ? "1" : "0"} data-open={formOpen ? "1" : "0"}
      aria-label={opts.label ? undefined : open ? "On the Pitch List" : "Add to Pitch List"} title={open ? "Open the pitch" : `Pitch this ${kind === "edition" ? "festival" : kind}`} aria-pressed={!!open || formOpen} aria-expanded={open ? undefined : formOpen}
      className={opts.square ? "flag-sq" : `${opts.label ? "btn acc" : opts.big ? `btn ${open ? "ghost" : "acc"}` : `btn sm ${open ? "acc" : "ghost"}`} flag-btn`}>
      <FlagIcon filled={opts.label ? false : !!open} />{opts.label ?? (opts.big && (open ? "On the Pitch List" : "Add to Pitch List"))}
    </button>
  );
  const form = (
    <>
      {formOpen && (
        <form onSubmit={submit} onClick={(e) => e.stopPropagation()} onKeyDown={escape} aria-label="Add to Pitch List"
          className={`@container ${opts.square ? "card-tint grid gap-4" : "mt-2 grid w-full gap-2 border-t border-line pt-2"}`} data-testid={`flag-form-${id}`}>
          {/* side by side only when the form itself is wide: in a narrow column a date chip would wrap and move the buttons mid-click */}
          <div className="grid gap-4 @xl:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] @xl:items-start">
            <ConfigurationPicker value={pitchedAs} onChange={setPitchedAs} testid={`flag-pitchedAs-${id}`} />
            <PitchDatesField dates={dates} onChange={setDates} testid={`flag-dates-${id}`} />
          </div>
          <label className="grid gap-1">
            <span className="lbl">First comment <span className="font-medium">(optional)</span></span>
            <input className="input" type="text" value={comment} placeholder="e.g. Emailed Sam, they book 3 months out" data-testid={`flag-comment-${id}`}
              onChange={(e) => setComment(e.target.value)} />
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn ghost" onClick={close} data-testid={`flag-cancel-${id}`}>Cancel</button>
            <button type="submit" className="btn acc" disabled={busy} data-testid={`flag-submit-${id}`}>Add to {fc.chosen ? fc.label(fc.chosen) : "Ongoing"}</button>
          </div>
        </form>
      )}
      {error && <ErrorBox error={error} />}
    </>
  );
  const strip = open && opts.square ? <PitchStrip pitch={open} /> : null;
  return { button, form, strip };
}

/** The pitch behind a flagged row: its configuration, possible dates and the latest comment, in the tinted strip under the row. */
export function PitchStrip({ pitch }: { pitch: PitchRow }) {
  const artist = useArtist();
  const config = artist.doc?.configurations?.find((c) => c.id === pitch.pitchedAs)?.name ?? "No configuration yet";
  const dates = sortedDates(pitch.dates);
  const zone = useZone();
  const today = todayStr(zone);
  const last = useCollection<Comment>(`pitches/${pitch.id}/comments`, { order: ["createdAt", "desc"], limit: 1 }).rows?.[0];
  const at = last?.createdAt;
  const when = at ? (at instanceof Date ? at : at.toDate()).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
  return (
    <div className="card-tint grid gap-2" data-testid={`pitch-strip-${pitch.id}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <b className={pitch.pitchedAs ? "" : "font-medium text-muted"} data-testid={`pitch-strip-config-${pitch.id}`}>{config}</b>
        <span className="text-muted" aria-hidden>|</span>
        <PitchDates dates={dates} today={today} testid={`pitch-strip-dates-${pitch.id}`} empty="No dates yet" />
      </div>
      {last && (
        <div className="flex min-w-0 items-baseline gap-2 text-sm" data-testid={`pitch-strip-comment-${pitch.id}`}>
          <span className="lbl uppercase tracking-wider">Last comment</span>
          <span className="min-w-0 flex-1 truncate">{last.body}</span><span className="s shrink-0">{when}</span>
        </div>
      )}
    </div>
  );
}

/** Render prop over the flag: `{(button, form, strip) => ...}`. Put the button in the row's flex line and the form (or, once pitched, the strip) below that line. `square` is the list row's 44px flag button and tinted panels. */
export function Flagged({ kind, id, pitches, big, square, label, children }: { kind: "venue" | "promoter" | "edition"; id: string; pitches: PitchRow[]; big?: boolean; square?: boolean; label?: string; children(button: React.ReactNode, form: React.ReactNode, strip: React.ReactNode): React.ReactNode }) {
  const f = useFlag(kind, id, pitches, { big, square, label });
  return <>{children(f.button, f.form, f.strip)}</>;
}

/** View switcher or filter: a tab bar, never a form field. Arrow keys / Home / End move between tabs. */
export function Tabs<T extends string>({ value, options, onChange, testid }: { value: T; options: [T, React.ReactNode, string?][]; onChange(v: T): void; testid?: string }) {
  function onKey(e: React.KeyboardEvent<HTMLDivElement>) {
    const i = options.findIndex(([v]) => v === value);
    const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % options.length
      : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i - 1 + options.length) % options.length
      : e.key === "Home" ? 0 : e.key === "End" ? options.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(options[next][0]);
    (e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next])?.focus();
  }
  // No option selected (a hand-picked filter, say): the first one takes the tab stop so the row stays reachable.
  const stop = options.some(([v]) => v === value) ? value : options[0]?.[0];
  return (
    <div className="tabs" role="tablist" data-testid={testid} onKeyDown={onKey}>
      {options.map(([v, l, cls]) => (
        <button key={v} type="button" role="tab" className={cls} aria-selected={value === v} tabIndex={stop === v ? 0 : -1} onClick={() => onChange(v)} data-testid={`${testid}-${v}`}>{l}</button>
      ))}
    </div>
  );
}

// ---------- generic entity form ----------

export interface Field {
  key: string; label: string; type?: "text" | "number" | "date" | "textarea" | "select" | "venueType"; required?: boolean;
  options?: [string, string][]; placeholder?: string; half?: boolean;
}
export type Values = Record<string, string>;

/** The field grid shared by every EntityForm mode. */
export function FormFields({ fields, v, set, testid, onBlur }: { fields: Field[]; v: Values; set(k: string, val: string): void; testid: string; onBlur?(): void }) {
  return (
    <div className="grid grid-cols-2 gap-2" onBlur={onBlur}>
      {fields.map((f) => (
        <label key={f.key} className={`grid gap-1 ${f.half ? "" : "col-span-2"}`}>
          <span className="lbl">{f.label}{f.required ? " *" : ""}</span>
          {f.type === "textarea" ? (
            <textarea className="input" rows={3} value={v[f.key] ?? ""} placeholder={f.placeholder} data-testid={`${testid}-${f.key}`} onChange={(e) => set(f.key, e.target.value)} />
          ) : f.type === "venueType" ? (
            <VenueTypeSelect value={v[f.key] ?? ""} testid={`${testid}-${f.key}`} onChange={(val) => set(f.key, val)} />
          ) : f.type === "select" ? (
            <select className="select" value={v[f.key] ?? ""} data-testid={`${testid}-${f.key}`} onChange={(e) => set(f.key, e.target.value)}>
              {f.options!.map(([val, l]) => <option key={val} value={val}>{l}</option>)}
            </select>
          ) : (
            <input className="input" type={f.type ?? "text"} required={f.required} value={v[f.key] ?? ""} placeholder={f.placeholder}
              data-testid={`${testid}-${f.key}`} onChange={(e) => set(f.key, e.target.value)} />
          )}
        </label>
      ))}
    </div>
  );
}

/** Sent with a create so a double tap creates once and the draft goes away with it. Pass it on: `call("x.create", data, meta)`. */
export type SubmitMeta = CommandMeta;

interface EntityFormProps {
  fields: Field[]; initial: Values; build(v: Values): Record<string, unknown>; testid: string; onCancel?(): void;
  /** Label of the explicit button (create forms and legacy edit forms). Not used with `autosave`. */
  submitLabel?: string;
  /** Resolves true to reset the form (create forms). `meta` has clientMutationId (+ clearDraft with `draft`): pass it to `call`. */
  onSubmit?(data: Record<string, unknown>, meta: SubmitMeta): Promise<boolean | void>;
  /** EXISTING record: no Save button; each field saves as a patch through `command` (a `<kind>.update`) on blur / after a pause. */
  autosave?: { command: string; id: string; rev?: number; /** Name of the record, for the "Unsaved changes to ..." note */ title?: string };
  /** NEW record: values are kept as a draft (device + server) and restored on any machine. The explicit create button stays. */
  draft?: { path: string; title?(v: Values): string; route?: string };
}

/**
 * `build` turns form values into command input; undefined fields are sent as null on edit (cleared).
 * Three modes: plain (legacy Save button), `autosave` (existing record), `draft` (new record).
 */
export function EntityForm(p: EntityFormProps) {
  if (p.autosave) return <AutoEntityForm {...p} autosave={p.autosave} />;
  if (p.draft) return <DraftEntityForm {...p} draft={p.draft} />;
  return <PlainEntityForm {...p} />;
}

function SubmitRow({ busy, label, testid, onCancel }: { busy: boolean; label?: string; testid: string; onCancel?(): void }) {
  return (
    <div className="flex gap-2">
      <button className="btn acc" disabled={busy} data-testid={`${testid}-submit`}>{label ?? "Save"}</button>
      {onCancel && <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>}
    </div>
  );
}

function PlainEntityForm({ fields, initial, build, submitLabel, onSubmit, testid, onCancel }: EntityFormProps) {
  const [v, setV] = useState<Values>(initial);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { if ((await onSubmit?.(build(v), {})) === true) setV(initial); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="card" data-testid={testid}>
      <FormFields fields={fields} v={v} set={(k, val) => setV({ ...v, [k]: val })} testid={testid} />
      <SubmitRow busy={busy} label={submitLabel} testid={testid} onCancel={onCancel} />
    </form>
  );
}

const jsonOf = (o: Record<string, unknown>) => JSON.stringify(o);
/** Top-level keys whose built value differs between two form states (undefined = cleared = null). */
export function changedKeys(build: (v: Values) => Record<string, unknown>, a: Values, b: Values) {
  const pa = toPatch(build(a)), pb = toPatch(build(b)), out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(pa), ...Object.keys(pb)])) if (jsonOf({ v: pa[k] ?? null }) !== jsonOf({ v: pb[k] ?? null })) out[k] = pb[k] ?? null;
  return out;
}

function AutoEntityForm({ fields, initial, build, testid, autosave }: EntityFormProps & { autosave: NonNullable<EntityFormProps["autosave"]> }) {
  const [v, setV] = useState<Values>(initial);
  const queued = useRef<Values>(initial); // the form state the last queued patch brought the server to; edits are diffed against it
  const as = useAutosave({ ...autosave, onUseTheirs: () => { setV(initial); queued.current = initial; } });
  // Follow the live document (someone else's edit, an Undo) whenever nothing of ours is waiting to be saved.
  const initialKey = JSON.stringify(initial);
  useEffect(() => { if (!as.isBusy()) { setV(initial); queued.current = initial; } }, [initialKey]); // eslint-disable-line react-hooks/exhaustive-deps
  function set(k: string, val: string) {
    const next = { ...v, [k]: val };
    setV(next);
    const missing = fields.find((f) => f.required && !(next[f.key] ?? "").trim());
    if (missing) return as.hold(`${missing.label} is required`); // the server would refuse it; saved once it is filled in
    as.patch(changedKeys(build, queued.current, next));
    queued.current = next;
  }
  return (
    <form className="card" data-testid={testid} onSubmit={(e) => e.preventDefault()}>
      <FormFields fields={fields} v={v} set={set} testid={testid} onBlur={() => void as.flush()} />
      <SaveStatus {...as.statusProps} />
    </form>
  );
}

function DraftEntityForm({ fields, initial, build, submitLabel, onSubmit, testid, onCancel, draft }: EntityFormProps & { draft: NonNullable<EntityFormProps["draft"]> }) {
  const d = useDraft<Values>(draft.path, initial, { title: draft.title, route: draft.route });
  const [busy, setBusy] = useState(false);
  const mutationId = useRef(newMutationId());
  if (!d.ready) return null;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      await d.settle();
      if ((await onSubmit?.(build(d.value), { clientMutationId: mutationId.current, clearDraft: d.draftId })) === true) {
        await d.clear({ reset: true }); mutationId.current = newMutationId();
      }
    } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="card" data-testid={testid}>
      <FormFields fields={fields} v={d.value} set={(k, val) => d.setValue((x) => ({ ...x, [k]: val }))} testid={testid} />
      <DraftNote restoredAt={d.restoredAt} status={d.status} onStartOver={() => void d.clear({ reset: true })} />
      <SubmitRow busy={busy} label={submitLabel} testid={testid} onCancel={onCancel && (() => { void d.clear({ reset: true }); onCancel(); })} />
    </form>
  );
}

const opt = (s: string) => (s.trim() ? s.trim() : undefined);
const num = (s: string) => (s.trim() ? Number(s) : undefined);
const list = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
const o = (...pairs: [string, string][]) => pairs;
const REGIONS = o(...Object.entries(REGION_LABEL));

/** The shared room: name, address and facts every band sees. Edited with an explicit Save (and a confirmation), because it changes the room for every band. */
export const roomForm = {
  fields: [
    { key: "name", label: "Name", required: true },
    { key: "type", label: "Type", type: "venueType", half: true },
    { key: "region", label: "Region", type: "select", half: true, options: REGIONS },
    { key: "city", label: "City", required: true, half: true }, { key: "state", label: "State", required: true, half: true },
    { key: "street", label: "Street", half: true }, { key: "zip", label: "Zip", half: true },
    { key: "capacity", label: "Capacity", type: "number", half: true },
    { key: "ages", label: "Ages", type: "select", half: true, options: o(["", "Not sure"], ["all", "All ages"], ["18", "18+"], ["21", "21+"]) },
    { key: "soundProvider", label: "Sound", type: "select", half: true, options: o(["", "Not sure"], ["venueProvided", "Venue provides"], ["bandProvided", "Band brings"]) },
    { key: "soundNotes", label: "Sound notes", half: true },
    { key: "website", label: "Website", half: true }, { key: "instagram", label: "Instagram", half: true },
    { key: "phone", label: "Phone", half: true }, { key: "submissionForm", label: "Submission form (link)", half: true },
    { key: "timeZone", label: "Time zone", type: "select", half: true, options: o(["", "Artist time zone"], ...US_ZONES) },
  ] as Field[],
  initial: (d: Pick<Venue, "name" | "type" | "region" | "address" | "capacity" | "ages" | "sound" | "website" | "instagram" | "phone" | "submissionForm" | "timeZone">): Values => ({
    name: d.name, type: d.type, region: d.region, city: d.address.city, state: d.address.state, street: d.address.street ?? "", zip: d.address.zip ?? "",
    capacity: d.capacity?.toString() ?? "", ages: d.ages ?? "", soundProvider: d.sound?.provider ?? "", soundNotes: d.sound?.notes ?? "",
    website: d.website ?? "", instagram: d.instagram ?? "", phone: d.phone ? fmtPhone(d.phone) : "", submissionForm: d.submissionForm ?? "", timeZone: d.timeZone ?? "",
  }),
  build: (v: Values) => ({
    name: v.name, type: v.type, region: v.region, address: { city: v.city, state: v.state, street: opt(v.street ?? ""), zip: opt(v.zip ?? "") },
    capacity: num(v.capacity ?? ""), ages: opt(v.ages ?? ""), sound: v.soundProvider ? { provider: v.soundProvider, notes: opt(v.soundNotes ?? "") } : undefined,
    website: opt(v.website ?? ""), instagram: opt(v.instagram ?? ""), phone: opt(v.phone ?? ""), submissionForm: opt(v.submissionForm ?? ""), timeZone: opt(v.timeZone ?? ""),
  }),
};
/** This band's private notes on a venue (admins only). They autosave. */
export const venueNotesForm = {
  fields: [{ key: "loadInNotes", label: "Load-in notes", type: "textarea" }, { key: "notes", label: "Notes", type: "textarea" }] as Field[],
  initial: (d: NoteFields): Values => ({ loadInNotes: d.loadInNotes ?? "", notes: d.notes ?? "" }),
  build: (v: Values) => ({ loadInNotes: opt(v.loadInNotes ?? ""), notes: opt(v.notes ?? "") }),
};
/** The new-venue form: the room plus (for admins) the band's first notes. venues.create splits it across the two documents. */
export const venueForm = {
  fields: [...roomForm.fields, ...venueNotesForm.fields],
  blank: { type: "bar", region: "denver", city: "", state: "CO", ages: "", soundProvider: "" } as Values,
  build: (v: Values) => ({ ...roomForm.build(v), ...venueNotesForm.build(v) }),
};
export const promoterForm = {
  fields: [
    { key: "name", label: "Name", required: true },
    { key: "kind", label: "Kind", type: "select", half: true, options: o(["promoter", "Promoter"], ["venueGroup", "Venue group"], ["nonprofit", "Nonprofit"], ["buyer", "Buyer"]) },
    { key: "website", label: "Website", half: true },
    { key: "howToPitch", label: "How to pitch", type: "textarea" }, { key: "notes", label: "Notes", type: "textarea" },
  ] as Field[],
  blank: { kind: "promoter" } as Values,
  initial: (d: Noted<Promoter>): Values => ({ name: d.name, kind: d.kind, website: d.website ?? "", howToPitch: d.howToPitch ?? "", notes: d.notes ?? "" }),
  build: (v: Values) => ({ name: v.name, kind: v.kind, website: opt(v.website ?? ""), howToPitch: opt(v.howToPitch ?? ""), notes: opt(v.notes ?? "") }),
};
/** Adding an act by hand (#77): its name; the rest is Look up's, or click-to-edit on the act page. */
export const actForm = {
  fields: [{ key: "name", label: "Name", required: true }] as Field[],
  blank: {} as Values,
  build: (v: Values) => ({ name: v.name }),
};
export const festivalForm = {
  fields: [
    { key: "name", label: "Name", required: true },
    { key: "type", label: "Type", type: "select", half: true, options: o(["festival", "Festival"], ["series", "Series"]) },
    { key: "city", label: "City", required: true, half: true }, { key: "state", label: "State", required: true, half: true },
    { key: "genres", label: "Genres", half: true }, { key: "typicalMonth", label: "Usual month (1-12)", type: "number", half: true },
    { key: "website", label: "Website" }, { key: "notes", label: "Notes", type: "textarea" },
  ] as Field[],
  blank: { type: "festival", city: "", state: "CO" } as Values,
  initial: (d: Noted<Festival>): Values => ({ name: d.name, type: d.type, city: d.address?.city ?? "", state: d.address?.state ?? "CO", genres: d.genres ?? "", typicalMonth: d.typicalMonth?.toString() ?? "", website: d.website ?? "", notes: d.notes ?? "" }),
  build: (v: Values) => ({ name: v.name, type: v.type, ...(v.city?.trim() ? { address: { city: v.city.trim(), state: (v.state ?? "").trim() } } : {}), genres: opt(v.genres ?? ""), typicalMonth: num(v.typicalMonth ?? ""), website: opt(v.website ?? ""), notes: opt(v.notes ?? "") }),
};
export const editionForm = {
  fields: [
    { key: "label", label: "Label (e.g. 2027)", required: true, half: true }, { key: "year", label: "Year", type: "number", required: true, half: true },
    { key: "startDate", label: "Starts", type: "date", half: true }, { key: "endDate", label: "Ends", type: "date", half: true },
    { key: "appOpens", label: "Applications open", type: "date", half: true },
    { key: "appOpensSure", label: "How sure", type: "select", half: true, options: o(["estimated", "Estimated"], ["confirmed", "Confirmed"]) },
    { key: "appDeadline", label: "Application deadline", type: "date", half: true },
    { key: "appDeadlineSure", label: "How sure", type: "select", half: true, options: o(["estimated", "Estimated"], ["confirmed", "Confirmed"], ["target", "Our target"]) },
    { key: "notifyDate", label: "Decision by", type: "date", half: true }, { key: "applyUrl", label: "Apply link", half: true },
    { key: "payNotes", label: "Pay", half: true }, { key: "notes", label: "Notes", type: "textarea" },
  ] as Field[],
  blank: { year: String(new Date().getFullYear() + 1), appOpensSure: "estimated", appDeadlineSure: "estimated" } as Values,
  initial: (d: Noted<Edition>): Values => ({
    label: d.label, year: String(d.year), startDate: d.startDate ?? "", endDate: d.endDate ?? "", appOpens: d.appOpens?.date ?? "", appOpensSure: d.appOpens?.sure ?? "estimated",
    appDeadline: d.appDeadline?.date ?? "", appDeadlineSure: d.appDeadline?.sure ?? "estimated", notifyDate: d.notifyDate ?? "", applyUrl: d.applyUrl ?? "", payNotes: d.payNotes ?? "", notes: d.notes ?? "",
  }),
  build: (v: Values) => ({
    label: v.label, year: Number(v.year), startDate: opt(v.startDate ?? ""), endDate: opt(v.endDate ?? ""),
    appOpens: v.appOpens ? { date: v.appOpens, sure: v.appOpensSure } : undefined, appDeadline: v.appDeadline ? { date: v.appDeadline, sure: v.appDeadlineSure } : undefined,
    notifyDate: opt(v.notifyDate ?? ""), applyUrl: opt(v.applyUrl ?? ""), payNotes: opt(v.payNotes ?? ""), notes: opt(v.notes ?? ""),
  }),
};
export const contactForm = {
  fields: [
    { key: "name", label: "Name", required: true, half: true }, { key: "title", label: "Role", half: true },
    { key: "emails", label: "Emails (comma separated, first is primary)" }, { key: "phones", label: "Phones (comma separated)", half: true },
    { key: "instagram", label: "Instagram", half: true }, { key: "links", label: "Links (LinkedIn, website; comma separated)" },
    { key: "notes", label: "Notes", type: "textarea" },
  ] as Field[],
  blank: {} as Values,
  initial: (d: Noted<Contact>): Values => ({ name: d.name, title: d.title ?? "", emails: d.emails.join(", "), phones: d.phones.join(", "), instagram: d.instagram ?? "", links: (d.links ?? []).join(", "), notes: d.notes ?? "" }),
  build: (v: Values) => ({ name: v.name, title: opt(v.title ?? ""), emails: list(v.emails ?? ""), phones: list(v.phones ?? ""), instagram: opt(v.instagram ?? ""), links: list(v.links ?? "").map(withScheme), notes: opt(v.notes ?? "") }),
};

/**
 * A contact's own info, everything but the notes (those save in place, into this band's contactNotes). It autosaves, so it builds only its
 * own keys: a key left out would be cleared on the server. The contact page's Contact info card and the pencil on a Contacts card's row.
 */
export const contactInfoForm = {
  fields: contactForm.fields.filter((f) => f.key !== "notes"),
  build: (v: Values) => Object.fromEntries(Object.entries(contactForm.build(v)).filter(([k]) => k !== "notes")),
};

/** Turn builder output into a patch: undefined means clear. */
export const toPatch = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === undefined ? null : v]));

const NOUN = { venues: "venue", promoters: "promoter", festivals: "festival", acts: "act" } as const;

/**
 * A place's people, for the body of a "Contacts" DetailCard (its plus opens AddContactDialog). Each row: name, title, emails with Email
 * and copy buttons, phones; on a venue (`roles`) Booking and Day-of chips that toggle on tap; a pencil that opens the person's info (name,
 * role, emails, phones, links) in place, autosaving, with Done (Jeff, 2026-12-16: fix a phone or email right on a pitch); an × that unlinks
 * the person (they stay in Contacts).
 * `canEdit` false (members): the same rows as plain text, roles as pills, no toggles and no ×.
 */
export function ContactsPanel({ kind, parentId, contactIds, contacts, roles, canEdit = true, pitchId }: {
  kind: "venues" | "promoters" | "festivals" | "acts"; parentId: string; contactIds: string[]; contacts: Row<Contact>[];
  roles?: Pick<NoteFields, "bookingContactIds" | "dayOfContactIds">; canEdit?: boolean;
  /** The active pitch for this place, if any: Email then logs the mail on it. */
  pitchId?: string;
}) {
  const { call, error, busy } = useCommand();
  const [editing, setEditing] = useState<string | null>(null);
  const mine = contactIds.map((id) => contacts.find((c) => c.id === id)).filter((c): c is Row<Contact> => !!c);
  const noun = NOUN[kind];
  return (
    <div className="grid gap-2" data-testid="contacts-panel">
      <ErrorBox error={error} />
      {mine.length === 0 && <div className="empty">No one yet.</div>}
      {mine.length > 0 && (
        <div>
          {mine.map((c) => {
            const has = roles ? rolesOf(roles, c.id) : [];
            if (canEdit && editing === c.id) return (
              <div key={c.id} className="d-row contact-row grid gap-2" data-testid={`contact-${c.name}`}>
                <EntityForm testid="contact-row-edit" fields={contactInfoForm.fields} initial={contactForm.initial(c)} build={contactInfoForm.build}
                  autosave={{ command: "contacts.update", id: c.id, rev: c.rev, title: c.name }} />
                <div><button type="button" className="btn acc" data-testid="contact-row-edit-done" onClick={() => setEditing(null)}>Done</button></div>
              </div>
            );
            return (
              <div key={c.id} className="d-row contact-row" data-testid={`contact-${c.name}`}>
                <div className="grid min-w-0 flex-[1_1_260px] gap-1">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                    <Link href={hrefFor("contact", c.id)} className="font-bold text-[var(--accent-text)] hover:underline" data-testid={`contact-link-${c.name}`}>{c.name}</Link>
                    {c.title && <span className="s">{c.title}</span>}
                  </div>
                  {(c.links?.length ?? 0) > 0 && <ContactLinks links={c.links!} />}
                  {c.emails.map((e, i) => (
                    <div key={e} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <a href={`mailto:${e}`} className="link font-mono text-sm break-all">{e}</a>
                      <span className="flex items-center gap-1">
                        {i === 0 && <Link href={`/booking/email/new?target=${kind.slice(0, -1)}:${parentId}&to=${c.id}${pitchId ? `&pitch=${pitchId}` : ""}`} className="btn sm ghost" data-testid={`contact-email-${c.name}`}>Email</Link>}
                        <CopyButton text={e} label="Copy email" />
                      </span>
                    </div>
                  ))}
                  {c.phones.length > 0 && (
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      {c.phones.map((p) => <a key={p} href={`tel:${p}`} className="link text-sm">{fmtPhone(p)}</a>)}
                    </div>
                  )}
                </div>
                {roles && (canEdit
                  ? (
                    <div className="contact-roles flex gap-1.5" role="group" aria-label={`${c.name}'s roles`}>
                      {CONTACT_ROLES.map((r) => (
                        <PickChip key={r} on={has.includes(r)} testid={`contact-role-${r}`}
                          onToggle={() => { if (!busy) void call("contacts.setRoles", { contactId: c.id, venueId: parentId, roles: has.includes(r) ? has.filter((x) => x !== r) : [...has, r] }); }}>
                          {ROLE_LABEL[r]}
                        </PickChip>
                      ))}
                    </div>
                  )
                  : has.length > 0 && <div className="flex gap-1.5">{has.map((r) => <span key={r} className="chip a" data-testid={`contact-role-${r}`}>{ROLE_LABEL[r]}</span>)}</div>)}
                {canEdit && <PencilButton label={`Edit ${c.name}`} onClick={() => setEditing(c.id)} testid={`contact-edit-${c.name}`} />}
                {canEdit && (
                  <button type="button" className="row-x" aria-label={`Remove ${c.name} from this ${noun}`} title={`Remove from this ${noun}`} disabled={busy}
                    onClick={() => call("contacts.detach", { contactId: c.id, kind, id: parentId })} data-testid={`contact-remove-${c.name}`}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12" /></svg>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {canEdit && mine.length > 0 && (
        <span className="s" data-testid="contacts-foot">
          {roles ? "Tap a role to turn it on or off. " : ""}× takes the person off this {noun}; they stay in Contacts.
        </span>
      )}
    </div>
  );
}

export function useNotFound<T>(loading: boolean, d: T | null, what: string) {
  if (loading) return <></>; // not null: callers do `if (nf) return nf`, and the top bar shows the wait
  if (!d) return <div className="empty" data-testid="not-found"><span>That {what} isn&apos;t here any more.</span> <Link href="/booking" className="font-bold">Back to Booking</Link></div>;
  return null;
}
