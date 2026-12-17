"use client";
import { ButtonLink } from "@/components/ui";
import { useZone } from "@/lib/artist";
import { todayStr } from "@/lib/booking";
import { useDoc } from "@/lib/firestore-hooks";
import { isPlayed } from "@/lib/shows";
import type { Show, ShowDeal } from "@/schema";

/** Whether a show has an after-show page worth offering: it was played, or its date has passed. */
export function useAfterShow(show: Pick<Show, "id" | "date" | "status">) {
  const zone = useZone();
  const deal = useDoc<ShowDeal>("showDeals", show.id);
  const past = isPlayed(show, todayStr(zone));
  return { past, rated: !!deal.doc?.rating, loading: deal.loading };
}

/** Top of Show details for a played or past show (admins): rate the night and log the money, on the /after page. */
export function AfterShowEntry({ show }: { show: Pick<Show, "id" | "date" | "status"> }) {
  const a = useAfterShow(show);
  if (!a.past || a.loading) return null;
  return (
    <div className="card hi flex flex-wrap items-center justify-between gap-3" data-testid="after-entry" role="status">
      <span><b>How&apos;d it go?</b> {a.rated ? "Change the ratings, or log the money." : "Rate the night, log the money."}</span>
      <ButtonLink href={`/shows/${show.id}/after`} variant={a.rated ? "secondary" : "primary"} testid="after-entry-link">{a.rated ? "Open" : "Rate the night"}</ButtonLink>
    </div>
  );
}
