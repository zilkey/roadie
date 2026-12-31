"use client";
import { useRef, useState } from "react";
import { useArtist, useArtistRouter } from "@/lib/artist";
import { Dialog, ErrorBox, Select, NativeSelect, TextInput } from "@/components/ui";
import { CommandError, newMutationId, runCommandFull } from "@/lib/commands";
import { useCollection } from "@/lib/firestore-hooks";
import { useBooking, type PitchRow } from "@/components/booking/common";
import { bookingPlaceOf, editionDays, fmtPitchDate, sortedDates } from "@/lib/booking";
import { calendarInvitees } from "@/lib/shows";
import { celebrateBookingNext } from "@/components/Celebrate";
import type { Comment, Musician, User } from "@/schema";

/**
 * The Booked it dialog's form ("Booked it! Turn this pitch into a show"): which of the pitch's dates (or another one), the final configuration (starts as the pitch's)
 * and whether to copy the comments. A promoter pitch names no room, so it also asks which venue (the promoter's own venues first;
 * one linked venue is picked for you). Nothing happens until Create show (the button reads "Creating show…" while it runs); the pitch then moves to Past pitches as "Became a show",
 * and the app goes to the new show, where the celebration plays (Celebrate.tsx).
 */
export function BookedItForm({ p, commentCount, onCancel, onWorking }: { p: PitchRow; commentCount: number; onCancel(): void; onWorking?(on: boolean): void }) {
  const { doc: artist } = useArtist();
  const router = useArtistRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const b = useBooking();
  // A festival year with no possible dates of its own offers the days it runs (the year's Starts and Ends).
  const edition = p.target.kind === "edition" ? b.allEditions.find((e) => e.id === p.target.id) : undefined;
  const dates = sortedDates([...(p.dates ?? []), ...(edition ? editionDays(edition.startDate, edition.endDate) : [])]);
  // The picked day, or the first offered (the festival years load after the form opens, so it can't be read once).
  const [pickedDate, setDate] = useState<string | null>(null);
  const date = pickedDate ?? dates[0] ?? "other";
  const [other, setOther] = useState("");
  const [cfg, setCfg] = useState(p.pitchedAs ?? "");
  const [copy, setCopy] = useState(true);
  const musicians = useCollection<Musician>("musicians").rows ?? [];
  const users = useCollection<User>("users").rows ?? [];
  const [invite, setInvite] = useState<boolean | null>(null); // null = not touched: follows whether anyone would be invited
  const recipients = artist ? calendarInvitees(artist.configurations.find((c) => c.id === cfg)?.musicianIds ?? [], musicians, users, artist.id) : [];
  const sendInvites = recipients.length > 0 && (invite ?? true);
  const isPromoter = p.target.kind === "promoter";
  const theirIds = isPromoter ? (b.promoters.find((x) => x.id === p.target.id)?.venueIds ?? []) : [];
  const byName = [...b.venues].sort((x, y) => x.name.localeCompare(y.name));
  const theirs = byName.filter((v) => theirIds.includes(v.id)), others = byName.filter((v) => !theirIds.includes(v.id));
  const [picked, setPicked] = useState<string | null>(null); // null = not touched: the promoter's one venue, if it has exactly one
  const venueId = picked ?? (theirs.length === 1 ? theirs[0].id : "");
  const mutationId = useRef(newMutationId());
  const invalid = (date === "other" && !other) || (isPromoter && !venueId);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (invalid) return;
    const day = date === "other" ? other : date;
    setBusy(true); onWorking?.(true); setError(null);
    try {
      const out = await runCommandFull<{ id: string }>("shows.create", {
        pitchId: p.id, ...(isPromoter ? { venueId } : bookingPlaceOf(p.target)), date: day, billedAs: cfg || null, sendInvites, copyPitchComments: copy && commentCount > 0,
      }, { clientMutationId: mutationId.current });
      const showId = out.result?.id;
      if (!showId) throw new Error("The show was made, but its page could not be found");
      celebrateBookingNext({ showId, place: isPromoter ? b.venues.find((v) => v.id === venueId)?.name ?? p.target.name : p.target.name, day, runId: out.runId, pitchId: p.id });
      router.push(`/shows/${showId}`); // the dialog stays on "Creating show…" until the page changes
    } catch (err) {
      const ce = err as CommandError;
      setError(ce.issues?.length ? `${ce.message}: ${ce.issues.map((i) => `${i.path} ${i.message}`).join("; ")}` : ce.message);
      setBusy(false); onWorking?.(false);
    }
  }

  return (
    <form className="grid gap-4" onSubmit={create} data-testid="book-form" aria-busy={busy}>
      <p className="d-muted m-0 text-sm">The pitch ends as “Became a show”.</p>
      <fieldset className="m-0 grid gap-2 border-0 p-0">
        <legend className="lbl mb-2 p-0">Which date?</legend>
        <div className="flex flex-wrap items-center gap-2">
          {[...dates.map((d) => [d, fmtPitchDate(d)] as const), ["other", "Another date"] as const].map(([v, label]) => (
            <label key={v} className="pick" aria-pressed={date === v}>
              <input type="radio" name={`book-date-${p.id}`} className="pick-input" checked={date === v} onChange={() => setDate(v)} data-testid={`book-date-${v}`} />{label}
            </label>
          ))}
          {date === "other" && <TextInput className="w-auto" type="date" aria-label="Other date" value={other} onChange={(e) => setOther(e.target.value)} data-testid="book-other-date" />}
        </div>
      </fieldset>
      {isPromoter && (
        <label className="grid max-w-sm gap-1">
          <span className="lbl">Which venue?</span>
          <NativeSelect value={venueId} required onChange={(e) => setPicked(e.target.value)} data-testid="book-venue">
            <option value="">Choose a venue…</option>
            {theirs.length > 0 && <optgroup label={`Venues ${p.target.name} books`}>{theirs.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.address.city}</option>)}</optgroup>}
            <optgroup label={theirs.length ? "Other venues" : "All venues"}>{others.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.address.city}</option>)}</optgroup>
          </NativeSelect>
        </label>
      )}
      <label className="grid max-w-xs gap-1">
        <span className="lbl">Final configuration</span>
        <Select<string> value={cfg} onChange={setCfg} placeholder="Not sure yet" label="Final configuration" testid="book-config"
          options={(artist?.configurations ?? []).map((c) => [c.id, c.name] as [string, string])} />
      </label>
      <label className="inline-flex min-h-control cursor-pointer items-center gap-3 self-start">
        <input type="checkbox" className="m-0 h-[18px] w-[18px]" checked={copy} onChange={(e) => setCopy(e.target.checked)} data-testid="book-copy" />
        Copy over comments <span className="s">({commentCount})</span>
      </label>
      <div className="grid gap-1" data-testid="book-invites">
        <label className={`inline-flex min-h-control items-center gap-3 self-start ${recipients.length ? "cursor-pointer" : "opacity-60"}`}>
          <input type="checkbox" className="m-0 h-[18px] w-[18px]" checked={sendInvites} disabled={!recipients.length} onChange={(e) => setInvite(e.target.checked)} data-testid="book-invite" />
          Invite them when the show goes on the band calendar
        </label>
        <p className="s m-0" data-testid="book-invite-list">
          {recipients.length
            ? <>Booking doesn&apos;t touch Google Calendar. When you add the show to the band calendar (from its page), {recipients.map((id) => musicians.find((m) => m.id === id)?.name ?? "someone").join(", ")} get the invitation.</>
            : "Nobody would be invited: pick a configuration with band members who are on the team and have an email."}
        </p>
      </div>
      <ErrorBox error={error} />
      <div className="d-sep" />
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn ghost" onClick={onCancel} disabled={busy} data-testid="book-cancel">Cancel</button>
        <button type="submit" className="btn acc" disabled={busy || invalid} data-testid="book-submit">{busy ? "Creating show…" : "Create show"}</button>
      </div>
    </form>
  );
}

/** The Booked it form in a dialog (dimmed page, focus kept inside, Escape and Cancel close it with nothing changed). Opens from the Booked it button, the status picker, and a status cell in a list or sheet. */
export function BookedItDialog({ pitch, onClose }: { pitch: PitchRow | null; onClose(): void }) {
  const comments = useCollection<Comment>(`pitches/${pitch?.id ?? "none"}/comments`, { skip: !pitch }).rows ?? [];
  const working = useRef(false); // Escape and the backdrop wait while the show is being made
  return (
    <Dialog open={!!pitch} onClose={() => { if (!working.current) onClose(); }} title="Booked it! Turn this pitch into a show" testid="book-dialog">
      {pitch && <BookedItForm p={pitch} commentCount={comments.length} onCancel={onClose} onWorking={(on) => { working.current = on; }} />}
    </Dialog>
  );
}
