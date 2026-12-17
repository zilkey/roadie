"use client";
import Link, { useArtist } from "@/lib/artist";
import { useFansOn, useShowFans } from "@/lib/fans-client";

/** On a show's page, in the after-show area: new fans from this show who haven't been sent to the email provider yet. Members see the count; admins get the link. */
export function ShowFansBanner({ showId }: { showId: string }) {
  const on = useFansOn();
  const admin = useArtist().role === "admin";
  const fans = useShowFans(showId);
  if (!on || !fans || fans.notSent <= 0) return null;
  return (
    <div className="card hi" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 12px" }} data-testid="show-fans-banner" role="status">
      <span><b data-testid="show-fans-count">{fans.notSent}</b> new {fans.notSent === 1 ? "fan" : "fans"} from {fans.label}</span>
      {admin && <Link href="/email-list?export=1" className="font-semibold underline" data-testid="show-fans-export">Put them on your list</Link>}
    </div>
  );
}
