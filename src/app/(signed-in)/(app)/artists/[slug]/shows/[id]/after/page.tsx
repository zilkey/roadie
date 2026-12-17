"use client";
import Link from "@/lib/artist";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AdminOnly } from "@/components/Guard";
import { ErrorBox, PageHeader, useCommand, TextArea, TextInput } from "@/components/ui";
import { SaveStatus } from "@/components/SaveStatus";
import { QuickEntryCard } from "@/components/money/QuickEntryCard";
import type { SaveState } from "@/lib/autosave";
import { useNotFound } from "@/components/booking/common";
import { useDoc, type Row } from "@/lib/firestore-hooks";
import { fmtLong, showName } from "@/lib/shows";
import type { Show, ShowDeal } from "@/schema";

export default function Page() { return <AdminOnly><After /></AdminOnly>; }

function Stars({ label, value, onChange, testid }: { label: string; value: number; onChange(n: number): void; testid: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span>{label}</span>
      <span className="flex gap-1" role="group" aria-label={label}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" aria-pressed={value === n} aria-label={`${n} of 5`} data-testid={`${testid}-${n}`} onClick={() => onChange(n)}
            className={`text-xl leading-none ${n <= value ? "text-accent" : "text-muted"}`}>{n <= value ? "★" : "☆"}</button>
        ))}
      </span>
    </div>
  );
}

function After() {
  const { id } = useParams<{ id: string }>();
  const show = useDoc<Show>("shows", id);
  const deal = useDoc<ShowDeal>("showDeals", id);
  const nf = useNotFound(show.loading, show.doc, "show");
  if (nf || !show.doc) return nf;
  if (deal.loading) return null;
  return <AfterForm id={id} show={show.doc} deal={deal.doc} />;
}

interface Rating { show: number; venue: number; crowd: string; paid: string; notes: string }

/**
 * Everything here autosaves, like the rest of Roadie: a change is sent about a second after the last keystroke (shows.afterShow keeps
 * what is stored for anything left out), with the usual Saved label. The first save marks the show played. Money is the show's own
 * Quick entry card, so the guarantee and the merch sales are recorded without leaving the page.
 */
function AfterForm({ id, show, deal }: { id: string; show: Row<Show>; deal: Row<ShowDeal> | null }) {
  const { call, error } = useCommand();
  const r = deal?.rating;
  const crowd = deal?.crowd;
  const [v, setV] = useState<Rating>({ show: r?.show ?? 0, venue: r?.venue ?? 0, crowd: crowd != null ? String(crowd) : "", paid: deal?.paidAttendance != null ? String(deal.paidAttendance) : "", notes: r?.notes ?? "" });
  const [status, setStatus] = useState<SaveState>("idle");
  const [rated, setRated] = useState(!!r);
  const latest = useRef(v); latest.current = v;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);

  async function save() {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (!dirty.current) return;
    const x = latest.current;
    // Stars are optional and 0 means "none picked": left out so the command keeps whatever score is stored.
    const body = { id, ...(x.show ? { show: x.show } : {}), ...(x.venue ? { venue: x.venue } : {}), ...(x.crowd ? { crowd: Number(x.crowd) } : {}), ...(x.paid ? { paidAttendance: Number(x.paid) } : {}), ...(x.notes.trim() ? { notes: x.notes.trim() } : {}) };
    if (Object.keys(body).length === 1) return; // nothing filled in yet
    dirty.current = false; setStatus("saving");
    const ok = await call("shows.afterShow", body);
    if (ok) { setRated(true); setStatus("saved"); } else { dirty.current = true; setStatus("error"); }
  }
  const saveRef = useRef(save); saveRef.current = save;
  const set = (p: Partial<Rating>) => {
    setV({ ...latest.current, ...p }); latest.current = { ...latest.current, ...p }; dirty.current = true; setStatus("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void saveRef.current(), 900);
  };
  // Leaving the page sends what is waiting.
  useEffect(() => () => { void saveRef.current(); }, []);

  return (
    <div className="show-page dgrid" data-testid="after-page">
      <PageHeader title="How'd it go?" parents={[{ label: "Shows", href: "/shows" }, { label: showName(show), href: `/shows/${id}` }]} meta={`${showName(show)} · ${fmtLong(show.date)}`} primary={<SaveStatus status={status} />} />
      <ErrorBox error={error} />
      <div className="card grid gap-3">
        <Stars label="The show" value={v.show} onChange={(n) => set({ show: n })} testid="rate-show" />
        <Stars label="The venue" value={v.venue} onChange={(n) => set({ venue: n })} testid="rate-venue" />
        <label className="flex items-center justify-between gap-3"><span>Crowd (about how many)</span>
          <TextInput className="!w-28 text-right" type="number" min={0} value={v.crowd} onChange={(e) => set({ crowd: e.target.value })} onBlur={() => void save()} data-testid="rate-crowd" /></label>
        <label className="flex items-center justify-between gap-3"><span>Paid attendance</span>
          <TextInput className="!w-28 text-right" type="number" min={0} value={v.paid} onChange={(e) => set({ paid: e.target.value })} onBlur={() => void save()} data-testid="rate-paid" /></label>
        <TextArea rows={3} placeholder="Notes for next time…" value={v.notes} onChange={(e) => set({ notes: e.target.value })} onBlur={() => void save()} data-testid="rate-notes" />
      </div>
      <QuickEntryCard show={{ ...show, quickEntryClosed: false }} />
      {rated && <Link href={`/shows/${id}`} className="s font-semibold underline">Back to the show</Link>}
    </div>
  );
}
