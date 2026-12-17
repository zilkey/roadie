"use client";
import { useState } from "react";
import Link, { useArtist, useArtistRouter as useRouter } from "@/lib/artist";
import { useSearchParams, usePathname } from "next/navigation";
import { Menu, type MenuItem } from "@/components/Menu";
import { Button, useUndo } from "@/components/ui";
import { campaignCrumb } from "@/components/booking/BookingNav";
import { Flagged, PitchStatus, useBooking, type PitchRow } from "@/components/booking/common";
import { TabBar as Tabs } from "@/components/ui";
import { PitchBody } from "@/components/booking/PitchBody";
import { canBookIt, isActive } from "@/lib/booking";
import { monthLabel } from "@/lib/format";
import { useCollection } from "@/lib/firestore-hooks";
import { fmtLong, showName } from "@/lib/shows";
import type { Show } from "@/schema";

/**
 * The Pitch tab shared by a place's one page (#82, Jeff 2026-11-12): a promoter (Pitch | Promoter details) and a festival year
 * (Pitch | Festival details); venues have their own (VenueWorkspace, with Venue events too). The route names the pitch, else the
 * band's active pitch on the place shows, else "Start a pitch". It also gives the page's one header its trail crumb, status pill,
 * Booked it button and the pitch's More items.
 */
export type PlaceTab = "pitch" | "details" | "network";
/** `network`: a third tab, Network (promoters: how we reach their venues through people we know, WhoWeKnow.tsx). */
export function usePlacePitch(kind: "promoter" | "edition", id: string, pitchId: string | undefined, defaultTab: "pitch" | "details", { network = false } = {}) {
  const { artistId } = useArtist();
  const b = useBooking();
  const sp = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const undo = useUndo();
  const [booking, setBooking] = useState(false);
  const mine = b.pitches.filter((p) => p.artistId === artistId && p.target.kind === kind && p.target.id === id);
  const pitch = mine.find((p) => p.id === pitchId) ?? mine.find((p) => isActive(p.status));
  const past = mine.filter((p) => p.id !== pitch?.id).sort((a, c) => (c.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
  const campaign = pitch?.campaignId ? b.campaigns.find((c) => c.id === pitch.campaignId) : undefined;
  const asked = sp.get("tab");
  const tab: PlaceTab = asked === "pitch" || asked === "details" || (network && asked === "network") ? asked : defaultTab;
  const setTab = (t: PlaceTab) => router.replace(`${pathname}${t === defaultTab ? "" : `?tab=${t}`}`);
  const allShows = useCollection<Show>("shows").rows ?? [];
  // With no open pitch, the latest one that became a show: the tab leads with that show.
  const bookedPitch = pitch ? undefined : past.find((p) => p.status === "booked" && p.showIds.length > 0);
  const crumb = pitch ? campaignCrumb(campaign, isActive(pitch.status)) : undefined;
  const pill = pitch ? <PitchStatus status={pitch.status} /> : undefined;
  const bookedIt = pitch && tab === "pitch" && canBookIt(pitch)
    ? <Button variant="primary" onClick={() => setBooking(true)} testid="booked-it">Booked it</Button> : null;
  const moreItems: MenuItem[] = pitch && isActive(pitch.status) ? [{ key: "remove", testid: "pitch-menu-remove", label: "Remove from Pitch List", danger: true,
    onSelect: async () => { if (await undo.run("pitches.remove", { id: pitch.id }, { done: "Taken off the Pitch List" })) router.replace(campaignCrumb(campaign).href!); } }] : [];
  if (pitch && pitch.status === "booked" && !canBookIt(pitch)) moreItems.unshift({ key: "again", testid: "book-another", label: "Book another date", onSelect: () => setBooking(true) });
  if (pitch && pitch.status !== "dropped") moreItems.push({ key: "abandon", testid: "pitch-abandon", label: "Abandon pitch", danger: true,
    onSelect: () => { void undo.run("pitches.move", { id: pitch.id, status: "dropped" }, { done: "Pitch abandoned. It moved to Past pitches" }); } });
  const tabs = (details: string) => <Tabs<PlaceTab> testid="place-tab" value={tab} onChange={setTab} options={[["pitch", "Pitch"], ["details", details], ...(network ? [["network", "Network"] as [PlaceTab, string]] : [])]} />;
  const body = tab === "pitch" && (
    <>
      {pitch ? <PitchBody key={pitch.id} id={pitch.id} embedded booking={booking} setBooking={setBooking} /> : (
        <section className="card" data-testid={bookedPitch ? "place-booked" : "place-no-pitch"}>
          <div className="card-head"><h2>{bookedPitch ? "Booked" : "No pitch here yet"}</h2></div>
          {bookedPitch ? (
            <div className="grid gap-2" data-testid="place-booked-shows">
              {bookedPitch.showIds.map((sid) => allShows.find((x) => x.id === sid)).filter((x): x is NonNullable<typeof x> => !!x).map((x) => (
                <Link key={x.id} href={`/shows/${x.id}`} className="card" data-testid={`place-booked-show-${x.id}`}><b>{fmtLong(x.date)} · {showName(x)}</b><span className="s">{x.status}</span></Link>
              ))}
              <span className="s">The pitch became a show and is closed. <Link href={`/booking/pitches/${bookedPitch.id}`} className="underline">See the pitch</Link></span>
            </div>
          ) : <span className="s">Start one to track lineup, dates, emails and the conversation.</span>}
          <Flagged kind={kind} id={id} pitches={b.pitches} label={bookedPitch ? "Start a new pitch" : "Start a pitch"}>{(button, form) => <div className="grid justify-items-start gap-2">{button}{form}</div>}</Flagged>
        </section>
      )}
      {past.length > 0 && <PastPitches pitches={past} other={!!pitch} />}
    </>
  );
  return { tab, tabs, body, crumb, pill, bookedIt, moreItems, pitch, error: undo.error };
}

export function PastPitches({ pitches, other }: { pitches: PitchRow[]; other: boolean }) {
  return (
    <section className="card" data-testid="past-pitches">
      <div className="card-head"><h2>{other ? "Other pitches here" : "Past pitches here"}</h2></div>
      {pitches.map((p) => <Link key={p.id} href={`/booking/pitches/${p.id}`} className="flex flex-wrap items-center gap-2" data-testid={`past-pitch-${p.id}`}><PitchStatus status={p.status} /><span className="s">{p.createdAt ? monthLabel(new Date(p.createdAt.toMillis()).toISOString()) : ""}</span></Link>)}
    </section>
  );
}

/** The page header's ⋯ menu: the pitch's items first, then the place's. Nothing when there are none. */
export const placeMenu = (testid: string, items: MenuItem[]) =>
  items.length > 0 ? { element: <Menu label="More actions" testid={testid} items={items} /> } : undefined;
