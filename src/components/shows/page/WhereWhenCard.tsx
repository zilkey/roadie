"use client";
import { useMemo, useRef, useState } from "react";
import Link, { useArtist } from "@/lib/artist";
import { useCollection, type Row } from "@/lib/firestore-hooks";
import { ErrorBox, useCommand, NativeSelect, TextInput } from "@/components/ui";
import { InlineValue, PencilButton } from "@/components/InlineValue";
import { SaveStatus } from "@/components/SaveStatus";
import { useAutosave } from "@/lib/autosave";
import { endsAt, fmtDuration, parseDuration } from "@/lib/duration";
import { fmtTime, isOff, kindOf, showAddress, showCity, showName } from "@/lib/shows";
import { CalendarSend } from "@/components/CalendarSend";
import { archivedPlaces } from "@/lib/bandNotes";
import type { Contact, Edition, EditionNote, FestivalNote, Venue } from "@/schema";
import type { ShowRow } from "../common";
import { UnfinishedPlaceholder } from "./kit";
import { DayPreview, dayMinute } from "./DayPreview";
import { DayOfContact } from "./DayOfContact";
import { ShowTourRow, useShowTour } from "./ShowTourRow";
import { WherePicker } from "./WherePicker";
import { NewRecordDrawer } from "@/components/drafts/NewRecordDrawer";
import { venueForm } from "@/components/booking/common";
import { draftPath } from "@/schema/drafts";

type Where = "venue" | "house" | "festival";
type TimeKey = "loadIn" | "soundcheck" | "doors" | "showStart" | "set";
const TIMES: [TimeKey, string][] = [["loadIn", "Load in"], ["soundcheck", "Soundcheck"], ["doors", "Doors"], ["showStart", "Show starts"], ["set", "Set starts"]];

/** The pencil form: only where the show is and when. Times and the day-of contact edit in place. */
interface Form { where: Where; venueId: string; hostContactIds: string[]; city: string; address: string; editionId: string; date: string }

const whereOf = (s: ShowRow): Where => { const k = kindOf(s); return k === "house" ? "house" : k === "festival" ? "festival" : "venue"; };

function formOf(s: ShowRow): Form {
  return {
    where: whereOf(s), venueId: s.venue?.id ?? "", hostContactIds: s.hostContactIds ?? [], city: s.place?.city ?? "", address: s.place?.address ?? "",
    editionId: s.editionId ?? "", date: s.date,
  };
}

/** Why this combination can't be saved yet, or null. A draft saves without a place (it can't be added without one). */
function problemOf(f: Form, draft = false): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) return "Pick a date.";
  if (draft && f.where !== "house") return null;
  if (f.where !== "house" && !f.venueId && !f.editionId) return "Choose a venue, or the festival if the venue is TBD.";
  if (f.where === "house" && !f.city.trim()) return "Add the city.";
  return null;
}

/** The shows.update patch that takes `was` to `f` (kind, venueId, place, hostContactIds, editionId, date). */
function patchOf(was: Form, f: Form): Record<string, unknown> {
  const ne = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
  const patch: Record<string, unknown> = {};
  if (f.where !== was.where) patch.kind = f.where;
  if (f.where === "house") {
    if (was.where !== "house") patch.venueId = null;
    const place = { city: f.city.trim(), ...(f.address.trim() ? { address: f.address.trim() } : {}) };
    if (was.where !== "house" || ne(place, { city: was.city.trim(), ...(was.address.trim() ? { address: was.address.trim() } : {}) })) patch.place = place;
    if (was.where !== "house" || ne(f.hostContactIds, was.hostContactIds)) patch.hostContactIds = f.hostContactIds;
  } else {
    if (f.venueId !== was.venueId) patch.venueId = f.venueId || null;
    if (was.where === "house") { patch.place = null; patch.hostContactIds = []; }
  }
  if (f.editionId !== was.editionId) patch.editionId = f.editionId || null;
  if (f.date !== was.date) patch.date = f.date;
  return patch;
}

const mapsUrl = (q: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
const venueAddress = (v?: Row<Venue>) => (v ? [v.address.street, v.address.city, v.address.state].filter(Boolean).join(", ") : "");
const L = ({ children }: { children: React.ReactNode }) => <span className="lbl">{children}</span>;

/** The show's times as shows.update takes them, with one key changed ("" removes it). */
function timesWith(s: ShowRow, change: Partial<Record<TimeKey, string>> & { setLengthSec?: number | null }) {
  const t: Record<string, string | number> = {};
  for (const [k] of TIMES) { const v = k in change ? change[k] : s.times[k]; if (v) t[k] = v; }
  const sec = "setLengthSec" in change ? change.setLengthSec : s.times.setLengthSec;
  if (sec) t.setLengthSec = sec;
  return t;
}

/** Where & when: venue, address (Google Maps), times, day-of contact, calendar. Admins change the venue and date behind the pencil; everything else edits in place. */
export function WhereWhenCard({ show, admin, focusFirst }: { show: ShowRow; admin: boolean; focusFirst?: boolean }) {
  const { call, error: cmdError, setError } = useCommand();
  // A draft opens with its fields ready: where it is and when are what it needs.
  const [editing, setEditing] = useState(!!show.draft);
  const [form, setForm] = useState<Form>(() => formOf(show));
  const [problem, setProblem] = useState<string | null>(null);
  const [addingTimes, setAddingTimes] = useState(false);
  const [newVenue, setNewVenue] = useState(false);
  // The last valid form sent to autosave: each change sends only what differs from it.
  const sent = useRef<Form>(form);
  const as = useAutosave({ command: "shows.update", id: show.id, rev: show.rev, scope: "where-when", title: showName(show) });

  // Admin-only reads (rules): venues are readable by all, contacts and editions by admins. Only while the form is open.
  const venues = useCollection<Venue>("venues", { skip: !editing });
  const { artistId } = useArtist();
  const contacts = useCollection<Contact>("contacts", { where: [["artistId", "==", artistId]], skip: !admin || !editing });
  const editions = useCollection<Edition>("editions", { skip: !admin || !editing });
  // Festivals and years this band archived aren't offered (a show already on one keeps it).
  const festivalNotes = useCollection<FestivalNote>("festivalNotes", { where: [["artistId", "==", artistId]], skip: !admin || !editing });
  const editionNotes = useCollection<EditionNote>("editionNotes", { where: [["artistId", "==", artistId]], skip: !admin || !editing });
  const gone = useMemo(() => archivedPlaces(festivalNotes.rows ?? [], editionNotes.rows ?? []), [festivalNotes.rows, editionNotes.rows]);
  const venue = (venues.rows ?? []).find((v) => v.id === form.venueId);
  const edition = (editions.rows ?? []).find((e) => e.id === form.editionId);
  // What the Where box reads when it is not being typed in.
  const whereLabel = form.where === "house" ? "Private event"
    : form.venueId ? (venue ? `${venue.name} · ${venue.address.city}` : show.venue?.name ?? "")
    : form.editionId ? (edition ? `${edition.festivalName} ${edition.label}` : show.editionName ?? "") : "";

  function start() {
    const f = formOf(show);
    sent.current = f; setForm(f); setProblem(null); setEditing(true);
  }
  function done() { void as.flush(); setEditing(false); setProblem(null); }
  function set(p: Partial<Form>) {
    const next = { ...form, ...p };
    setForm(next);
    const why = problemOf(next, !!show.draft);
    setProblem(why);
    if (why) return;
    const patch = patchOf(sent.current, next);
    sent.current = next;
    as.patch(patch);
  }

  async function saveTimes(change: Parameters<typeof timesWith>[1]): Promise<boolean> {
    setError(null);
    return (await call("shows.update", { id: show.id, patch: { times: timesWith(show, change) } })) !== undefined;
  }

  const tourInfo = useShowTour(show, admin);
  async function pickTour(next: string): Promise<boolean> {
    setError(null);
    if (next === (show.tourId ?? "")) return true;
    const r = next ? await call("tours.addShow", { tourId: next, showId: show.id }) : await call("tours.removeItem", { tourId: show.tourId, showId: show.id });
    return r !== undefined;
  }

  // ---------- view ----------
  const t = show.times;
  const len = t.setLengthSec;
  const addr = showAddress(show);
  const city = showCity(show);
  const mapQ = addr ?? (city ? `${showName(show)} ${city}` : showName(show));
  const mapLabel = addr ?? city;
  const nothing = !t.loadIn && !t.soundcheck && !t.doors && !t.showStart && !t.set && !len;
  const setText = t.set ? (len ? `${fmtTime(t.set)} – ${endsAt(t.set, len).toLowerCase()}` : fmtTime(t.set)) : "";
  const nameEl = show.venue
    ? <Link href={`/booking/venues/${show.venue.id}`} className="text-lg font-extrabold" style={{ color: "var(--ink)" }} data-testid="where-venue">{show.venue.name}</Link>
    : <span className="text-lg font-extrabold" data-testid="where-venue">{show.editionId && kindOf(show) !== "house" ? "Venue TBD" : showName(show)}</span>;

  const arrives = tourInfo.arrival && <span className="s d-muted" data-testid="where-arrival"> · arriving {fmtTime(tourInfo.arrival)} from the tour&apos;s drive</span>;
  const row = (k: TimeKey, label: string) => (
    <div key={k} className="contents" data-testid={`where-row-${k}`}>
      <span className="lbl self-center">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center">
        <InlineValue testid={`where-${k}`} label={label} kind="time" value={t[k] ?? ""} canEdit={admin} openOnTab autoStart={addingTimes && k === "loadIn" && nothing}
          display={<b className="whitespace-nowrap">{k === "set" ? setText : fmtTime(t[k] ?? "")}</b>} emptyLabel="Add…" className="justify-self-start"
          onSave={(v) => saveTimes({ [k]: v })} error={cmdError} />
        {k === "loadIn" && t.loadIn && arrives}
      </div>
    </div>
  );
  const lengthRow = (
    <div key="length" className="contents" data-testid="where-row-length">
      <span className="lbl self-center">Set length</span>
      <div className="flex min-w-0 items-center">
        <InlineValue testid="where-length" label="Set length" kind="text" value={len ? fmtDuration(len) : ""} canEdit={admin} openOnTab placeholder="2h, 2:30, 90m"
          display={<b>{len ? fmtDuration(len) : ""}</b>} className="justify-self-start"
          validate={(v) => (v && parseDuration(v) === null ? "Couldn't read that. Try 2h, 2:30 or 90m." : null)}
          onSave={(v) => saveTimes({ setLengthSec: v ? parseDuration(v) : null })} error={cmdError} />
      </div>
    </div>
  );
  // In the order they happen: the times that are set by clock time, then the empty ones in their usual order. Set length follows the set.
  const shown = TIMES.filter(([k]) => k !== "showStart" || t.showStart);
  const ordered = [...shown.filter(([k]) => t[k]).sort((a, b) => dayMinute(t[a[0]]!) - dayMinute(t[b[0]]!)), ...shown.filter(([k]) => !t[k])];
  const rows = ordered.flatMap(([k, label]) => (k === "set" ? [row(k, label), lengthRow] : [row(k, label)]));

  const f = form;
  return (
    <section className={`card${editing ? " editing" : ""}`} data-testid="where-when" data-editing={editing ? "1" : undefined}>
      <div className="card-head">
        <div className="flex flex-wrap items-center gap-3"><h2>Where &amp; when</h2></div>
        {editing ? <span className="badge neutral sm">Editing</span>
          : admin && <PencilButton label="Change venue or date" onClick={start} testid="where-when-edit" />}
      </div>
      <div className="grid gap-4">
        {editing && (
          <>
            <label className="grid gap-1"><L>Where</L>
              <WherePicker autoFocus={focusFirst} value={whereLabel}
                venues={(venues.rows ?? []).map((v) => ({ kind: "venue" as const, id: v.id, label: v.name, sub: v.address.city }))}
                festivals={(editions.rows ?? []).filter((e) => !gone.edition(e)).map((e) => ({ kind: "festival" as const, id: e.id, label: `${e.festivalName} ${e.label}` }))}
                onPick={(o) => {
                  if (o.kind === "new") setNewVenue(true);
                  else if (o.kind === "house") set({ where: "house", venueId: "", editionId: "" });
                  else if (o.kind === "festival") set({ where: "festival", editionId: o.id, venueId: "" });
                  else set({ where: "venue", venueId: o.id, editionId: "" });
                }} />
              {venue && <span className="s" data-testid="where-venue-hint">{venueAddress(venue)} — from the venue record · <a href={mapsUrl(venueAddress(venue) || venue.name)} target="_blank" rel="noopener noreferrer">Directions ↗</a></span>}
            </label>
            <label className="grid gap-1"><L>Date</L>
              <TextInput measure="s" type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} data-testid="where-date" /></label>
            {f.where === "house" && <HostFields f={f} set={set} contacts={contacts.rows ?? []} />}
            {newVenue && <NewVenueDrawer onClose={() => setNewVenue(false)} onMade={(id) => { setNewVenue(false); set({ where: "venue", venueId: id, editionId: "" }); }} />}
            <ErrorBox error={problem} />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SaveStatus {...as.statusProps} />
              <button type="button" className="btn acc" onClick={done} data-testid="where-when-done">Done</button>
            </div>
            <hr style={{ border: 0, borderTop: "1px solid var(--border)", margin: 0 }} />
          </>
        )}
        <div className="@container"><div className={`grid gap-6${nothing ? "" : " @xl:grid-cols-2"}`}>
          <div className="grid min-w-0 content-start gap-4">
            {!editing && (
              <div className="grid justify-items-start gap-1">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  {nameEl}
                  <a href={mapsUrl(mapQ)} target="_blank" rel="noopener noreferrer" className="text-base" data-testid="where-maps">Directions ↗</a>
                </div>
                {mapLabel && <span className="s" data-testid="where-address-line">{mapLabel}</span>}
              </div>
            )}
            {nothing && !addingTimes ? (
              <UnfinishedPlaceholder testid="where-no-times" lead="No times yet."
                actions={admin ? <button type="button" className="btn ghost sm" onClick={() => setAddingTimes(true)} data-testid="where-add-times">Add times</button> : undefined}>
                Load-in, soundcheck, doors, set time.
              </UnfinishedPlaceholder>
            ) : (
              <div className="grid content-start gap-2">
                <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2" data-testid="where-times">{rows}</div>
                {addingTimes && admin && <span className="s" data-testid="where-times-hint">Tab moves to the next time. Each one saves as you leave it.</span>}
              </div>
            )}
          </div>
          {!nothing && <DayPreview times={t} />}
        </div>
        {/* Below the timeline, so these rows run the card's full width instead of a narrow column beside it. */}
        <div className="mt-4 grid min-w-0 content-start gap-4">
          {!editing && <ShowTourRow show={show} admin={admin} info={tourInfo} onPick={pickTour} />}
          <DayOfContact show={show} admin={admin} />
          {!editing && (
            <div className="s flex flex-wrap items-center gap-x-6 gap-y-1" data-testid="where-foot">
              <CalendarSend kind="shows" id={show.id} eventId={show.calendarEventId} admin={admin} off={isOff(show)} testid="where-calendar" />
            </div>
          )}
        </div></div>
      </div>
    </section>
  );
}

/** Private event: who hosts (contacts) and where. The address stays with the band. */
function HostFields({ f, set, contacts }: { f: Form; set(p: Partial<Form>): void; contacts: Row<Contact>[] }) {
  const hosts = f.hostContactIds.map((id) => contacts.find((c) => c.id === id)).filter((c): c is Row<Contact> => !!c);
  const others = contacts.filter((c) => !f.hostContactIds.includes(c.id)).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="grid gap-3">
      <L>Hosts</L>
      <div className="flex flex-wrap gap-2" data-testid="where-hosts">
        {hosts.map((c) => <button key={c.id} type="button" className="btn sm acc" aria-label={`Remove ${c.name}`} onClick={() => set({ hostContactIds: f.hostContactIds.filter((x) => x !== c.id) })}>{c.name} ×</button>)}
        {!hosts.length && <span className="s">No host yet.</span>}
      </div>
      <NativeSelect value="" aria-label="Add a host" data-testid="where-host-add" onChange={(e) => e.target.value && set({ hostContactIds: [...f.hostContactIds, e.target.value] })}>
        <option value="">Add a host from contacts…</option>
        {others.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </NativeSelect>
      <div className="grid gap-4 tablet:grid-cols-2">
        <label className="grid gap-1"><L>City</L><TextInput value={f.city} onChange={(e) => set({ city: e.target.value })} data-testid="where-city" /></label>
        <label className="grid gap-1"><L>Address (band only)</L><TextInput value={f.address} onChange={(e) => set({ address: e.target.value })} data-testid="where-address" /></label>
      </div>
    </div>
  );
}

/** "+ New venue" from the Where box: the booking list's own few fields (name, town, type), saved to the venue directory. */
function NewVenueDrawer({ onClose, onMade }: { onClose(): void; onMade(id: string): void }) {
  const { call } = useCommand();
  return (
    <NewRecordDrawer title="New venue" testid="new-venue" draft={{ path: draftPath.newIn("venues"), title: (v) => `New venue${v.name ? ` · ${v.name}` : ""}` }}
      fields={["name", "city", "state", "type"].map((k) => venueForm.fields.find((f) => f.key === k)!)} initial={venueForm.blank} build={venueForm.build}
      onSubmit={async (d, meta) => { const r = await call<{ id: string }>("venues.create", d, meta); if (r?.id) onMade(r.id); return !!r; }} onClose={onClose}
      note={<p className="s m-0">Other bands will see this venue&apos;s name, address and details.</p>} />
  );
}
