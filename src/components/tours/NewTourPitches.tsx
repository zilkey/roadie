"use client";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useArtist } from "@/lib/artist";
import { useCommand } from "@/components/ui";
import { useCollection } from "@/lib/firestore-hooks";
import { fmtPitchDate } from "@/lib/booking";
import type { Pitch, Tour } from "@/schema";

/** Pitches still in play: the ones a tour can start with. */
const OPEN_PITCH = new Set(["idea", "toPitch", "pitched", "talking"]);

/**
 * "Start with these pitches" on a draft tour: the pitches offering a date between its Starts and Ends, plus any picked on the
 * Pitch List (?pitchIds=), each ticked. Putting a pitch on a tour changes the pitch, so a draft only lists them: the ticked ones
 * go on the tour when it is added (addAll), a booked pitch bringing its shows.
 */
export function useNewTourPitches(tour: Tour & { id: string }) {
  const picks = (useSearchParams().get("pitchIds") ?? "").split(",").filter(Boolean);
  const { artistId } = useArtist();
  const pitches = useCollection<Pitch>("pitches", { where: [["artistId", "==", artistId]], skip: !tour.draft }).rows ?? [];
  const [skip, setSkip] = useState<string[]>([]);
  const inRange = (d: string) => !!tour.startDate && !!tour.endDate && d >= tour.startDate && d <= tour.endDate;
  const offering = pitches.filter((p) => picks.includes(p.id) || (OPEN_PITCH.has(p.status) && !p.tourId && (p.dates ?? []).some(inRange)))
    .sort((a, b) => ((a.dates ?? []).find(inRange) ?? "~") < ((b.dates ?? []).find(inRange) ?? "~") ? -1 : 1);
  const ticked = offering.filter((p) => !skip.includes(p.id));
  const { call } = useCommand();
  async function addAll() {
    for (const p of ticked) {
      if (p.showIds.length) for (const showId of p.showIds) await call("tours.addShow", { tourId: tour.id, showId });
      else await call("tours.addPitch", { tourId: tour.id, pitchId: p.id });
    }
  }
  const card = tour.draft && (offering.length > 0 || (tour.startDate && tour.endDate)) ? (
    <section className="card grid gap-1" data-testid="tour-draft-pitches">
      <h2 className="m-0 text-base font-semibold">Start with these pitches</h2>
      <span className="s">{tour.startDate && tour.endDate ? `Pitches offering dates between ${fmtPitchDate(tour.startDate)} and ${fmtPitchDate(tour.endDate)}. ` : ""}They go on the tour when you add it.</span>
      {offering.length === 0 && <span className="d-muted">None yet.</span>}
      {offering.map((p) => (
        <label key={p.id} className="flex min-h-[44px] items-center gap-3 border-b border-divider last:border-b-0" data-testid={`tour-pitch-${p.target.name}`}>
          <input type="checkbox" className="h-[18px] w-[18px]" checked={!skip.includes(p.id)} onChange={(e) => setSkip(e.target.checked ? skip.filter((x) => x !== p.id) : [...skip, p.id])} />
          <span><b>{p.target.name}</b> <span className="d-muted">· {(p.showIds.length > 0 ? "Booked" : (p.dates ?? []).filter(inRange).map(fmtPitchDate).join(", ")) || "No dates in range"}</span></span>
        </label>
      ))}
    </section>
  ) : null;
  return { addAll, card, count: ticked.length };
}
