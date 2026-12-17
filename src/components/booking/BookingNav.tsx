"use client";
import { createContext, useContext, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { useArtist, useHref } from "@/lib/artist";
import { useCollection, useDoc } from "@/lib/firestore-hooks";
import { ROUTES } from "@/lib/routes";
import type { Campaign } from "@/schema";
import { FlagCampaignProvider } from "@/components/booking/FlagCampaign";
import { sortCampaigns } from "@/lib/campaigns";
import { isActive } from "@/lib/booking";
import { hrefFor } from "@/components/booking/common";
import { SectionLayout, SectionNav, type SectionItem } from "@/components/ui/SectionNav";
import { useCrumbs } from "@/components/ui/Breadcrumbs";

/**
 * The Booking sub-nav (admins only): Campaigns, Places, Discover, Set up. Beside the page on desktop; on a phone a list of
 * its own that the Booking tab opens (SectionNav). Members who open a venue page get the page alone.
 */
export function BookingLayout({ children }: { children: React.ReactNode }) {
  const { role } = useArtist();
  const [q, setQ] = useState("");
  if (role !== "admin") return <>{children}</>;
  return (
    <SearchContext.Provider value={{ q, setQ }}><FlagCampaignProvider>
      <SectionLayout title="Booking" nav={(phone) => <BookingNav phone={phone} />}>{children}</SectionLayout>
    </FlagCampaignProvider></SearchContext.Provider>
  );
}

/**
 * The search typed on a Booking list. The list publishes it here so the sub-nav's links carry it along as ?q= (the next
 * section opens already searching), as the tabs did.
 */
const SearchContext = createContext<{ q: string; setQ(q: string): void }>({ q: "", setQ: () => {} });
export const useBookingSearch = () => useContext(SearchContext);

type Key = "campaigns" | "pitches" | "venues" | "festivals" | "promoters" | "contacts" | "calendars" | "acts" | "network" | "templates" | `campaign-${string}`;
interface Item { key: Key; href: string; label: string; /** Paths under /booking that light this item up besides its own (record pages that belong to it). */ also?: string[]; /** Drawn under All campaigns, with tree lines (desktop). */ kid?: boolean; exact?: boolean }
/**
 * Campaigns (#82) replace the Pitch List: All campaigns, Ongoing (key "pitches", where every pitch with no campaign is), then
 * each active campaign (added in BookingNav, from the band's campaigns). Closed campaigns are on All campaigns only.
 */
const GROUPS: { head: string; items: Item[] }[] = [
  { head: "Campaigns", items: [
    { key: "campaigns", href: ROUTES.bookingCampaigns.path, label: "All campaigns", exact: true },
    { key: "pitches", href: ROUTES.bookingPitches.path, label: ROUTES.bookingPitches.title },
  ] },
  { head: "Places", items: [
    { key: "venues", href: ROUTES.bookingVenues.path, label: ROUTES.bookingVenues.title },
    { key: "festivals", href: ROUTES.bookingFestivals.path, label: ROUTES.bookingFestivals.title, also: ["/booking/editions"] },
    { key: "promoters", href: ROUTES.bookingPromoters.path, label: ROUTES.bookingPromoters.title },
    { key: "contacts", href: ROUTES.contacts.path, label: ROUTES.contacts.title }, // its own section (/booking/contacts redirects there)
  ] },
  { head: "Discover", items: [
    { key: "calendars", href: ROUTES.bookingCalendars.path, label: ROUTES.bookingCalendars.title },
    { key: "acts", href: ROUTES.bookingActs.path, label: ROUTES.bookingActs.title },
    { key: "network", href: ROUTES.bookingNetwork.path, label: ROUTES.bookingNetwork.title },
  ] },
  { head: "Set up", items: [{ key: "templates", href: ROUTES.bookingTemplates.path, label: ROUTES.bookingTemplates.title }] },
];
const SECTIONS = GROUPS.flatMap((g) => g.items);
/** The lists the search carries to (Contacts and Email templates have no Booking search). */
const SEARCHABLE: Key[] = ["venues", "festivals", "promoters", "calendars", "acts"];

function BookingNav({ phone }: { phone: boolean }) {
  const path = usePathname();
  const full = useHref();
  const { artistId } = useArtist();
  const { q } = useBookingSearch();
  // A page the sidebar has no link for (a pitch, an email, Search Gmail) lights up the deepest crumb of the way taken that is
  // a sidebar link: the pitch's campaign, Ongoing, or the place's section.
  const trail = useCrumbs().map((c) => c.href.split("?")[0]!);
  const campaigns = useCollection<Campaign>("campaigns", { where: [["artistId", "==", artistId]] });
  // Ongoing and each active campaign hang under All campaigns as a small tree (no counts: Jeff, 2026-11-12).
  const groups = useMemo(() => GROUPS.map((g, n) => n > 0 ? g : { ...g, items: [
    ...g.items.map((i) => i.key === "pitches" ? { ...i, kid: true } : i),
    ...sortCampaigns(campaigns.rows ?? []).active.map((c): Item => ({ key: `campaign-${c.id}`, href: `/booking/campaigns/${c.id}`, label: c.name, kid: true })),
  ] }), [campaigns.rows]);
  const under = (href: string) => path === full(href) || path.startsWith(full(href) + "/");
  // The current item: the link to this very page; else the deepest crumb that is a link here (a pitch's campaign); else the
  // section the path is under.
  const items = groups.flatMap((g) => g.items);
  const current = items.find((i) => path === full(i.href))
    ?? [...trail].reverse().map((h) => items.find((i) => full(i.href) === h)).find(Boolean)
    ?? items.find((i) => (i.exact ? path === full(i.href) : under(i.href)) || (i.also ?? []).some((a) => under(a)));
  const href = (i: SectionItem) => SEARCHABLE.includes(i.key as Key) && q.trim() ? `${i.href}?q=${encodeURIComponent(q)}` : i.href;
  return (
    <SectionNav label="Booking" testid="booking-nav" itemTestid={(k) => `booking-seg-${k}`} groups={groups} current={phone ? undefined : current?.key} href={href} phone={phone} />
  );
}

/** A crumb as Booking's pages list them; the last one (the page itself) has no link. `parentsOf` turns a list into PageHeader's `parents`. */
export interface Crumb { label: string; href?: string }
/** The linked crumbs, for PageHeader `parents` (the fixed trail a page with no history falls back on, e.g. a shared link). */
export const parentsOf = (items: Crumb[]): { label: string; href: string }[] => items.flatMap((c) => c.href ? [{ label: c.label, href: c.href }] : []);

type PlaceKind = Parameters<typeof hrefFor>[0];
const SECTION: Record<PlaceKind, { title: string; path: string }> = {
  venue: ROUTES.bookingVenues, promoter: ROUTES.bookingPromoters, festival: ROUTES.bookingFestivals, edition: ROUTES.bookingFestivals,
  act: ROUTES.bookingActs, contact: ROUTES.contacts,
} as Record<PlaceKind, { title: string; path: string }>;
/** The Booking section a kind of record is listed in, as a crumb. */
export const sectionCrumb = (kind: PlaceKind): Crumb => ({ label: SECTION[kind].title, href: SECTION[kind].path });
/** Where a pitch is listed: its campaign's page while that is live and active (or the pitch is closed), else Ongoing. */
export const campaignCrumb = (campaign?: { id: string; name: string; status: string } | null, pitchActive = true): Crumb =>
  campaign && (campaign.status === "active" || !pitchActive) ? { label: campaign.name, href: `/booking/campaigns/${campaign.id}` } : { label: ROUTES.bookingPitches.title, href: ROUTES.bookingPitches.path };
export const campaignsCrumb: Crumb = { label: ROUTES.bookingCampaigns.title, href: ROUTES.bookingCampaigns.path };
/** A pitch's campaign crumb (its campaign, or Ongoing), read from the pitch; undefined without a pitch. */
export function usePitchCampaignCrumb(pitchId?: string | null): Crumb | undefined {
  const { doc: p } = useDoc<{ status: string; campaignId?: string | null }>("pitches", pitchId ?? "", { skip: !pitchId });
  const { doc: c } = useDoc<Campaign>("campaigns", p?.campaignId ?? "", { skip: !p?.campaignId });
  return pitchId ? campaignCrumb(c, isActive(p?.status ?? "toPitch")) : undefined;
}
/**
 * The trail down to a place, or to its pitch when there is one: Campaigns › the pitch's campaign (or Ongoing) › the place's
 * pitch, else Venues › the venue.
 */
export const placeTrail = (kind: PlaceKind, id: string, name: string, pitchId?: string, campaign?: Crumb): Crumb[] => pitchId
  ? [campaignsCrumb, campaign ?? { label: ROUTES.bookingPitches.title, href: ROUTES.bookingPitches.path }, { label: name, href: `/booking/pitches/${pitchId}` }]
  : [sectionCrumb(kind), { label: name, href: hrefFor(kind, id) }];
