"use client";
import Link, { useArtist, useArtistRouter as useRouter, useZone } from "@/lib/artist";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { AdminOnly } from "@/components/Guard";
import { Button, DataTable, EmptyState, ErrorBox, ListToolbar, ListView, SearchBox, TabBar, useTabParam, PageHeader, PlusIcon, StatusBadge, TableLoading, useCommand, useUndo, type DataColumn, type ListColumn, type ListGroup, NativeSelect } from "@/components/ui";
import { useCollection } from "@/lib/firestore-hooks";
import { NewRecordDrawer } from "@/components/drafts/NewRecordDrawer";
import { draftPath } from "@/schema/drafts";
import { DraftChannel } from "@/lib/draftSync";
import { useProfile } from "@/lib/auth";
import { WelcomeEmpty } from "@/components/WelcomeEmpty";
import { Menu } from "@/components/Menu";
import {
  EntityForm, PitchStatus, type PitchRow, type SubmitMeta, type Values, actForm, festivalForm, hrefFor, promoterForm, useBooking, venueForm,
} from "@/components/booking/common";
import { PitchModal, type PitchTarget } from "@/components/booking/PitchModal";
import { fmtPhone, listRows, type ListRow, type Place, type Ref } from "@/components/booking/listRows";
import { useVenueTypes, venueTypeLabel } from "@/lib/venueTypes";
import { CheckFilter } from "@/components/booking/CheckFilter";
import { FESTIVAL_SORTS, editionYears, type FestivalSort } from "@/lib/festivalPage";
import { useFestivalYear } from "@/components/booking/useFestivalYear";
import { useFestivalPage } from "@/components/booking/useFestivalPage";
import { weekOut, goneQuiet, STATUSES, STATUS_LABEL, isActive, buildSearchItems, fmtDate, highlight, pitchCellText, searchItems, todayStr, type Status } from "@/lib/booking";
import { fmtInstant } from "@/lib/timezone";
import type { Show } from "@/schema";
import { AddToTourDialog } from "@/components/booking/AddToTourDialog";
import { SearchBuckets } from "@/components/booking/SearchBuckets";
import { VenueCalendars } from "@/components/booking/VenueCalendars";
import { ROUTES } from "@/lib/routes";
import { monthLabel } from "@/lib/format";
import { ActsTab } from "@/components/booking/ActsTab";
import { campaignsCrumb, parentsOf, useBookingSearch } from "@/components/booking/BookingNav";
import { CAMPAIGN_SORTS, DEFAULT_CAMPAIGN_COLUMNS, campaignColumns, columnLabel, faviconUrl, hasMatch, isCampaignSort, siteHref, sortCampaignRows, type CampaignSort, type HasFilter } from "@/lib/campaignTable";
import { homeOf, inCampaign, liveCampaigns, ONGOING, statusCounts, type CampaignKey } from "@/lib/campaigns";
import { InlineValue } from "@/components/InlineValue";
import { BookedItDialog } from "@/components/booking/BookedItForm";
import { MoveToCampaignDialog } from "@/components/booking/MoveToCampaign";
import { FlagCampaignSelect, campaignArg, useFlagCampaign } from "@/components/booking/FlagCampaign";
import { gmailDraftLink } from "@/lib/email-compose";
import { groupByPromoter, type Grouped } from "@/lib/promoterGroups";
import { emailCells, type ThreadLike } from "@/lib/emailCells";
import { queueHref, type QueueItem } from "@/lib/emailQueue";
import { FollowUpDialog } from "@/components/booking/FollowUpDialog";

import type { EmailThread } from "@/schema";
import type { Campaign } from "@/schema";
import type { CampaignColumn } from "@/schema/campaigns";
import { CampaignColumnsDialog } from "@/components/booking/CampaignColumns";
import { WeKnowChip, useVenuesWeKnow } from "@/components/booking/WhoWeKnow";
import { CampaignViewToggle, useCampaignView } from "@/components/booking/CampaignViewToggle";
import { CampaignSheet } from "@/components/booking/CampaignSheet";
import { NextFestivalsTab } from "@/components/booking/NextFestivalsTab";
import { PitchStatusEdit } from "@/components/booking/PitchStatusEdit";
import { Icon } from "@/components/ui/icons";
import { usePhone } from "@/components/ui/DataTable";

/** The booking index. Each section has its own route (/booking, /booking/pitches, /booking/venues, …) so it can be linked to; the Booking sub-nav (BookingNav) switches between them. */
export function BookingIndex({ seg, campaign }: { seg: Tab; /** seg "pitches": a campaign's page, by id, or ONGOING. */ campaign?: CampaignKey }) {
  return <AdminOnly><Booking seg={seg} campaign={seg === "pitches" ? campaign ?? ONGOING : undefined} /></AdminOnly>;
}

/** The table kinds. Contacts is not a Booking section (it has its own section) but its table still draws the search results. */
export type Seg = "pitches" | "venues" | "festivals" | "promoters" | "contacts";
/** "calendars" (Venue calendars) is every venue's upcoming shows and "acts" the bands on them (#77): not tables of booking records, so no ListRow kind. */
type Tab = Exclude<Seg, "contacts"> | "calendars" | "acts";
type Add = null | "venue" | "promoter" | "festival" | "act";

function Booking({ seg, campaign }: { seg: Tab; campaign?: CampaignKey }) {
  const router = useRouter();
  const b = useBooking();
  // A campaign page is the List (today's table) or the Spreadsheet, each person's own choice (docs/designs/campaign-sheet).
  const cv = useCampaignView();
  const sheetView = seg === "pitches" && cv.view === "sheet";
  // Every pitch, or the next 10 festivals to work on (scored on the server). `?tab=next10`, so it can be linked.
  const [tab, setTab] = useTabParam<"pitches" | "next10">(["pitches", "next10"]);
  const weKnow = useVenuesWeKnow(b, seg !== "venues" && !sheetView);
  const { call, error } = useCommand();
  const undo = useUndo();
  // A campaign page (#82) is the pitch table narrowed to that campaign's pitches before each place picks its one (M9).
  const live = useMemo(() => liveCampaigns(b.campaigns), [b.campaigns]);
  const camp = campaign && campaign !== ONGOING ? live.get(campaign) : undefined;
  const scope = useMemo(() => campaign ? (p: PitchRow) => inCampaign(p, campaign, live) : undefined, [campaign, live]);
  // Reached from a campaign's "Add pitches from" (?campaign=): the trail leads back to it (Jeff, 2026-11-12).
  const carried = useSearchParams().get("campaign");
  const fromCampaign = !campaign && carried && (carried === ONGOING || live.has(carried))
    ? { label: carried === ONGOING ? ROUTES.bookingPitches.title : live.get(carried)!.name, href: carried === ONGOING ? ROUTES.bookingPitches.path : `/booking/campaigns/${carried}` } : null;
  const base = campaign ? (campaign === ONGOING ? ROUTES.bookingPitches.path : `/booking/campaigns/${campaign}`) : `/booking/${seg}`;
  // The search survives switching sections: the sub-nav's links carry it along as ?q= on the section's route.
  const params = useSearchParams();
  const [q, setQ] = useState(() => params.get("q") ?? "");
  const search = useBookingSearch();
  useEffect(() => { search.setQ(q); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => search.setQ(""), []); // eslint-disable-line react-hooks/exhaustive-deps
  // Clearing the search (the field's own cancel button, or deleting the text) brings the list back and drops ?q= from the URL.
  const changeQ = (v: string) => {
    setQ(v);
    if (!v.trim() && params.get("q") !== null) router.replace(`${base}${keepCampaign()}`);
  };
  // "New venue" (promoter, festival, act) opens a drawer with the few fields it needs, then the new record's own page.
  const [add, setAdd] = useState<Add>(null);

  // Rooms this band has something on (notes, a pitch, a show) come first; the rest of the shared directory follows.
  const shows = useCollection<Show>("shows");
  const ours = useMemo(() => {
    const ids = new Set<string>();
    for (const [id, n] of b.venueNotes) if (!n.deletedAt) ids.add(id);
    for (const p of b.pitches) if (p.target.kind === "venue") ids.add(p.target.id);
    for (const s of shows.rows ?? []) if (s.venue) ids.add(s.venue.id);
    return ids;
  }, [b.venueNotes, b.pitches, shows.rows]);

  // Campaign pages: narrow to one status ("" = every active pitch, "all" = any), a category, places and venue types (none checked = all). Venues use the venue types too.
  // A closed campaign opens on every status: it has no active pitches of its own left, only its history.
  const [statusPick, setStatus] = useState<Status | "" | "all" | null>(null);
  const status = statusPick ?? (camp?.status === "closed" ? "all" : "");
  const [category, setCategory] = useState<Category | "">("");
  const [place, setPlace] = useState<string[]>([]);
  const [venueType, setVenueType] = useState<string[]>([]);
  const [website, setWebsite] = useState<HasFilter>("");
  const [reachable, setReachable] = useState<HasFilter>("");
  // Sort by (campaign pages): kept in ?by= so a reload keeps it.
  const [campSort, setCampSortState] = useState<CampaignSort>(() => {
    const s = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("by");
    return isCampaignSort(s) ? s : "name";
  });
  const setCampSort = (s: CampaignSort) => {
    setCampSortState(s);
    const qs = new URLSearchParams(window.location.search);
    if (s === "name") qs.delete("by"); else qs.set("by", s);
    const t = qs.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${t ? `?${t}` : ""}`);
  };
  const statusFilter = seg === "pitches" ? status : "";
  const listSeg: Exclude<Seg, "contacts"> = seg === "calendars" || seg === "acts" ? "venues" : seg; // these tabs draw no ListRows; any table kind will do
  const listed = useMemo(() => {
    const searching = q.trim().length > 0;
    const hit = searching ? new Set(searchItems(buildSearchItems(b), q).map((i) => `${i.kind}:${i.id}`)) : null;
    return listRows(b, listSeg, ours, hit, statusFilter || undefined, seg === "pitches" ? scope : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b.venues, b.promoters, b.festivals, b.editions, b.contacts, b.pitches, ours, q, listSeg, statusFilter, scope]);
  const types = useVenueTypes();
  const places = useMemo(() => placeOptions(listed), [listed]);
  const typeFilter = category === "festival" ? [] : venueType; // venue types mean nothing to festivals: the filter hides
  // Venues: whether a venue is being pitched (#82 Q1, what the Pitch List used to answer) and in which campaign.
  const [pitching, setPitching] = useState<PitchingFilter>("");
  // The email columns read every thread of the band once (#82 S7): admins only, like the rules.
  const { artistId, timeZone: zone } = useArtist();
  const threads = useCollection<EmailThread>("emailThreads", { where: [["artistId", "==", artistId]], skip: seg !== "pitches" }).rows as ThreadLike[] | undefined; // Firestore hands back Timestamps
  const rows = useMemo(() => {
    if (seg === "venues") return listed.filter((r) => pitchingMatch(r, pitching, live) && (!venueType.length || venueType.includes(r.venueType ?? "")));
    if (seg !== "pitches") return listed;
    const kept = listed.filter((r) =>
      (!category || CATEGORY_KINDS[category].includes(r.kind)) && (!place.length || r.places.some((p) => placeKeys(p).some((k) => place.includes(k)))) && (!typeFilter.length || typeFilter.includes(r.venueType ?? ""))
      && hasMatch(website, !!r.website) && hasMatch(reachable, r.hasContact));
    if (campSort === "name") return sortCampaignRows(kept, "name");
    const today = todayStr(zone);
    return sortCampaignRows(kept, campSort, (r) => r.pitch && threads ? emailCells(r.pitch, threads, r.kind === "edition" ? r.festival!.id : r.id, today, zone).initial?.date : undefined);
  }, [listed, seg, category, place, typeFilter, venueType, pitching, live, website, reachable, campSort, threads, zone]);
  const filtering = !!((status && status !== (camp?.status === "closed" ? "all" : "")) || category || place.length || typeFilter.length || website || reachable);
  const promoterSites = useMemo(() => new Map(b.promoters.map((p) => [p.id, p.website])), [b.promoters]);
  const scoped = useMemo(() => scope ? b.pitches.filter(scope) : [], [b.pitches, scope]);
  // The Next 10 tab is there once the campaign has a festival pitch, whatever its status.
  const hasFestivals = useMemo(() => scoped.some((p) => p.target.kind === "edition"), [scoped]);
  const showNext = !!campaign && tab === "next10" && (b.loading || hasFestivals);
  // Write emails (#82 S9): the active pitches with no email yet (To Pitch or Future Pitch), and those whose follow-up is due.
  const queues = useMemo(() => {
    const initial: QueueItem[] = [], followUp: QueueItem[] = [];
    if (!threads) return { initial, followUp };
    const today = todayStr(zone);
    for (const p of scoped) {
      if (!isActive(p.status)) continue;
      const place = p.target.kind === "edition" ? b.allEditions.find((e) => e.id === p.target.id)?.festivalId ?? p.target.id : p.target.id;
      const c = emailCells(p, threads, place, today, zone);
      if (!c.initial && (p.status === "toPitch" || p.status === "idea")) initial.push({ pitchId: p.id });
      else if (c.followUp?.kind === "due") followUp.push({ pitchId: p.id, ...(c.followUp.threadId ? { threadId: c.followUp.threadId } : {}) });
    }
    return { initial, followUp };
  }, [scoped, threads, b.allEditions, zone]);

  // Festivals tab: the server searches, sorts and pages it (festivals.page); the rows are drawn from the live data in that order.
  const [sort, setSortState] = useState<FestivalSort>(() => {
    const s = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("sort");
    return (FESTIVAL_SORTS as readonly string[]).includes(s ?? "") ? (s as FestivalSort) : "name";
  });
  const setSort = (s: FestivalSort) => {
    setSortState(s);
    const carried = new URLSearchParams(window.location.search).get("campaign");
    const qs = new URLSearchParams({ ...(q.trim() ? { q } : {}), ...(s !== "name" ? { sort: s } : {}), ...(carried ? { campaign: carried } : {}) }).toString();
    // Straight into the address bar (it's this page's state, not a navigation): a reload right after the tap keeps the sort.
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  };
  const version = useMemo(() => JSON.stringify([b.festivals.map((f) => [f.id, f.rev]), b.editions.map((e) => [e.id, e.rev])]), [b.festivals, b.editions]);
  // The edition year filter is the user's own and remembered (userPrefs); the list waits for it so it doesn't load every year first.
  const fy = useFestivalYear();
  const years = useMemo(() => editionYears(b.editions, fy.year), [b.editions, fy.year]);
  const page = useFestivalPage({ q: q.trim(), sort, year: fy.year, enabled: seg === "festivals" && fy.loaded, version });
  const festivalRowsShown = useMemo(() => {
    if (seg !== "festivals" || !page.rows) return [];
    const all = new Map(listRows(b, "festivals", ours, null).map((r) => [`${r.kind}:${r.id}`, r]));
    return page.rows.flatMap((ref) => all.get(`${ref.kind}:${ref.id}`) ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seg, page.rows, b.festivals, b.editions, b.contacts, b.pitches, ours]);
  const shownRows = seg === "festivals" ? festivalRowsShown : rows;
  const listLoading = b.loading || (seg === "festivals" && !page.rows);
  const [target, setTarget] = useState<PitchTarget | null>(null);
  const [renaming, setRenaming] = useState(0); // ⋮ › Rename opens the title's editor
  const carry = campaign && campaign !== ONGOING ? `?campaign=${encodeURIComponent(campaign)}` : "";
  // A flag asks which campaign first (once per page, #82 S6), then opens the pitch form.
  const fc = useFlagCampaign();
  const flag = async (t: PitchTarget) => { if (await fc.ask()) setTarget(t); };
  // Pitch List selection (admins; local, not saved): the pitch ids ticked for "Add to a tour" / "Make a tour".
  const [picked, setPicked] = useState<string[]>([]);
  const [tourOpen, setTourOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [note, setNote] = useState("");
  const chosen = b.pitches.filter((p) => picked.includes(p.id));
  const togglePick = (id: string) => setPicked((x) => x.includes(id) ? x.filter((y) => y !== id) : [...x, id]);

  // A new venue whose name and town are already in the directory: say so, don't quietly open the old one and drop what was typed.
  const [dupe, setDupe] = useState<{ id: string; name: string; typed: string; draft?: string } | null>(null);
  const { uid } = useProfile();
  const sameText = (a: unknown, c: unknown) => String(a ?? "").trim().toLowerCase() === String(c ?? "").trim().toLowerCase();
  const venueTwin = (data: Record<string, unknown>) => b.venues.find((v) => sameText(v.name, data.name) && sameText(v.address.city, (data.address as { city?: string } | undefined)?.city) && !b.venueNotes.get(v.id)?.deletedAt);
  // The same check as Save's, run as soon as the name and town are typed (after a pause), so the notice doesn't wait for Save.
  const dupeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const watchDupe = (v: Values, draftId?: string) => {
    clearTimeout(dupeTimer.current);
    dupeTimer.current = setTimeout(() => {
      const data = venueForm.build(v);
      const hit = String(data.name ?? "").trim() && venueTwin(data);
      setDupe((cur) => hit ? { id: hit.id, name: hit.name, typed: String(data.type ?? ""), draft: draftId } : cur && cur.id && !hit ? null : cur);
    }, 500);
  };
  useEffect(() => () => clearTimeout(dupeTimer.current), []);
  async function create(kind: Exclude<Add, null>, data: Record<string, unknown>, meta: SubmitMeta) {
    const cmd = { venue: "venues.create", promoter: "promoters.create", festival: "festivals.create", act: "acts.create" }[kind];
    if (kind === "venue") {
      const hit = venueTwin(data);
      if (hit) { setDupe({ id: hit.id, name: hit.name, typed: String(data.type ?? ""), draft: meta.clearDraft }); return false; }
    }
    const r = await call<{ id: string; merged?: boolean }>(cmd, data, meta);
    if (r) router.push(hrefFor(kind, r.id));
    return !!r;
  }
  const phone = usePhone();
  const toggle = campaign && !phone ? <CampaignViewToggle view={cv.view} onChange={cv.set} /> : null;
  const forms = { venue: venueForm, promoter: promoterForm, festival: festivalForm, act: actForm };
  /** The few fields each needs to start: the venue's name and town, a promoter's name and kind, a festival's name and town, an act's name. */
  const NEW_FIELDS = { venue: ["name", "city", "state", "type"], promoter: ["name", "kind"], festival: ["name", "city", "state"], act: ["name"] } as const;

  const addActions = (
    <Menu label="New booking record" testid="booking-add" triggerClass="btn acc" trigger={<span className="px-1 font-semibold">+ New ▾</span>}
      items={(["venue", "promoter", "festival", "act"] as const).map((k) => ({
        key: k, testid: `add-${k}`, label: `New ${k === "festival" ? "festival or series" : k}`,
        onSelect: () => setAdd(k),
      }))} />
  );
  const form = add && (
    <NewRecordDrawer key={add} title={`New ${add}`} testid={`new-${add}`} draft={{ path: draftPath.newIn({ venue: "venues", promoter: "promoters", festival: "festivals", act: "acts" }[add]), title: (v) => `New ${add}${v.name ? ` · ${v.name}` : ""}` }} fields={NEW_FIELDS[add].map((k) => forms[add].fields.find((f) => f.key === k)!)} initial={forms[add].blank} build={forms[add].build}
      onSubmit={(d, meta) => create(add, d, meta)} onClose={() => { setAdd(null); setDupe(null); }} onValues={add === "venue" ? watchDupe : undefined}
      note={<>
        {add === "venue" && dupe && (() => {
          const there = b.venues.find((v) => v.id === dupe.id);
          const ours = venueTypeLabel(types, there?.type ?? ""), typed = venueTypeLabel(types, dupe.typed);
          return (
            <div className="grid gap-2 rounded-control border p-3" style={{ borderColor: "var(--border)" }} role="status" data-testid="new-venue-exists">
              <p className="m-0 text-sm"><b>{dupe.name}</b> in {there?.address.city} is already in Roadie{ours ? <> as a {ours}</> : null}. {typed && ours && typed !== ours ? <>The type you picked ({typed}) isn&apos;t applied: the room is shared with other bands. </> : null}Open it to see what&apos;s there.</p>
              <div className="flex flex-wrap gap-2">
                <Link href={hrefFor("venue", dupe.id)} className="btn acc" data-testid="new-venue-open-existing"
                  onClick={(e) => { // the half-typed new venue is moot: drop its draft so it isn't left in Unfinished
                    if (!dupe.draft) return;
                    e.preventDefault();
                    const to = hrefFor("venue", dupe.id);
                    const ch = new DraftChannel(uid, dupe.draft); ch.adopt(); // it is on the server already
                    void ch.clear().finally(() => router.push(to));
                  }}>Open {dupe.name}</Link>
                <button type="button" className="btn ghost" onClick={() => setDupe(null)} data-testid="new-venue-keep-editing">Keep editing</button>
              </div>
            </div>
          );
        })()}
        {add === "venue" && <p className="s m-0" data-testid="new-venue-shared-note">Other bands will see this venue&apos;s name, address and details.</p>}
        <p className="s m-0">The rest (contacts, notes) goes on its page.</p>
      </>} />
  );
  // The toolbar's left end: each list's filters (the right end, Group / Columns / Grid-List, comes with the list itself).
  const pitchFilters = (
    <>
          <NativeSelect value={status} onChange={(e) => setStatus(e.target.value as Status | "" | "all")} aria-label="Filter pitches by status" data-testid="pitch-status-filter">
            <option value="">All active</option>
            <option value="all">All statuses</option>
            {STATUSES.map((st) => <option key={st} value={st}>{STATUS_LABEL[st]}</option>)}
          </NativeSelect>
          <NativeSelect value={category} onChange={(e) => setCategory(e.target.value as Category | "")} aria-label="Filter pitches by category" data-testid="pitch-category-filter">
            <option value="">All categories</option>
            {CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </NativeSelect>
          <CheckFilter label="Filter pitches by city or state" all="All places" noun="places" testid="pitch-place-filter" value={place} onChange={setPlace}
            groups={[{ label: "States", options: places.states.map((st) => ({ key: `state:${st}`, label: st })) }, { label: "Cities", options: places.cities }]} />
          {category !== "festival" && (
            <CheckFilter label="Filter pitches by venue type" all="All venue types" noun="venue types" testid="pitch-type-filter" value={venueType} onChange={setVenueType}
              groups={[{ options: types.map((t) => ({ key: t.id, label: t.label })) }]} />
          )}
          <NativeSelect value={website} onChange={(e) => setWebsite(e.target.value as HasFilter)} aria-label="Filter pitches by website" data-testid="pitch-website-filter">
            <option value="">Website: any</option>
            <option value="has">Has a website</option>
            <option value="missing">No website</option>
          </NativeSelect>
          <NativeSelect value={reachable} onChange={(e) => setReachable(e.target.value as HasFilter)} aria-label="Filter pitches by contact info" data-testid="pitch-contact-filter">
            <option value="">Contact info: any</option>
            <option value="has">Has contact info</option>
            <option value="missing">No contact info</option>
          </NativeSelect>
          <span className="s font-semibold whitespace-nowrap">Sort by</span>
          <NativeSelect value={campSort} onChange={(e) => setCampSort(e.target.value as CampaignSort)} aria-label="Sort pitches" data-testid="pitch-sort">
            {CAMPAIGN_SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </NativeSelect>
    </>
  );
  const placeFilters = seg === "venues" || seg === "festivals" ? (
    <>
          {seg === "venues" && <>
          <NativeSelect value={pitching} onChange={(e) => setPitching(e.target.value as PitchingFilter)} aria-label="Filter venues by pitch or campaign" data-testid="venue-pitching-filter">
            <option value="">All venues</option>
            <option value="pitched">Being pitched</option>
            <option value="unpitched">Not being pitched</option>
            <optgroup label="Being pitched in">
              <option value={ONGOING}>{ROUTES.bookingPitches.title}</option>
              {[...live.values()].filter((c) => c.status === "active").sort((a, c) => a.name.localeCompare(c.name)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </optgroup>
          </NativeSelect>
          <CheckFilter label="Filter venues by venue type" all="All venue types" noun="venue types" testid="venue-type-filter" value={venueType} onChange={setVenueType}
            groups={[{ options: types.map((t) => ({ key: t.id, label: t.label })) }]} />
          </>}
          {seg === "festivals" && <>
          <NativeSelect value={fy.year ?? ""} onChange={(e) => fy.set(e.target.value ? Number(e.target.value) : null)} aria-label="Filter festivals by edition year" data-testid="festival-year-filter">
            <option value="">All years</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </NativeSelect>
          </>}
          <FlagCampaignSelect />
    </>
  ) : undefined;

  // No data at all: only the welcome card (and the open "new X" form), none of the usual search, tabs and lists.
  const nothingYet = !b.loading && [b.venues, b.promoters, b.festivals, b.editions, b.contacts, b.pitches].every((x) => x.length === 0);
  if (nothingYet) {
    return (
      <WelcomeEmpty section="booking" title="Welcome to Booking!"
        body="This is home base for every venue, festival, promoter and contact you might play with. Build a pitch list of the places you'd love to play, then send pitches from your own email templates."
        actions={<button className="btn acc" data-testid="add-venue" onClick={() => setAdd("venue")}>+ New venue</button>}>
        <ErrorBox error={error} />
        {form}
      </WelcomeEmpty>
    );
  }

  return (
    <div className="grid gap-6">
      {campaign && campaign !== ONGOING && !b.loading && !camp && <EmptyState compact testid="campaign-not-found" title="That campaign isn't here any more." action={<Link href={ROUTES.bookingCampaigns.path}>All campaigns</Link>} />}
      <PageHeader
        parents={parentsOf(campaign ? [{ label: "Booking", href: "/booking" }, campaignsCrumb] : fromCampaign ? [campaignsCrumb, fromCampaign] : [{ label: "Booking", href: "/booking" }])}
        title={camp ? <CampaignName key={renaming} c={camp} start={renaming > 0} /> : campaign ? ROUTES.bookingPitches.title : TITLE[seg]}
        label={camp ? camp.name : undefined}
        status={camp?.status === "closed" ? <StatusBadge status="closed" testid="campaign-closed" /> : undefined}
        center={!campaign}
        menu={campaign ? { element: <Menu label="Campaign actions" testid="campaign-more" items={[
          // Where to add pitches to this campaign from (carries ?campaign=): in the overflow, so the header keeps one primary and one outline button.
          ...(!camp || camp.status === "active" ? [
            { key: "venues", testid: "add-from-venues", label: "Add pitches from Venues", onSelect: () => router.push(`${ROUTES.bookingVenues.path}${carry}`) },
            { key: "festivals", testid: "add-from-festivals", label: "Add pitches from Festivals & series", onSelect: () => router.push(`${ROUTES.bookingFestivals.path}${carry}`) },
            { key: "calendars", testid: "add-from-calendars", label: "Add pitches from Venue calendars", onSelect: () => router.push(`${ROUTES.bookingCalendars.path}${carry}`) },
          ] : []),
          ...(!camp ? [] : [
          { key: "rename", testid: "campaign-rename", label: "Rename", onSelect: () => setRenaming((n) => n + 1) },
          { key: "columns", testid: "campaign-columns", label: "Columns", onSelect: () => setColumnsOpen(true) },
          camp.status === "active"
            ? { key: "close", testid: "campaign-close", label: "Close campaign", danger: true, onSelect: () => void undo.run("campaigns.close", { id: camp.id }, { done: `${camp.name} closed. Its active pitches show under Ongoing` }) }
            : { key: "reopen", testid: "campaign-reopen", label: "Reopen", onSelect: () => void call("campaigns.reopen", { id: camp.id }) },
          ]),
        ]} /> } : undefined}
        primary={<>
        <SearchBox narrow={!!campaign} value={q} onChange={changeQ} placeholder={campaign ? "Search this list…" : "Search booking…"} label="Search booking" testid="booking-search" clearTestid="search-clear" />
        {campaign && <Menu label="Email" testid="campaign-email" triggerClass="btn" trigger={<span className="px-1 font-semibold">Email ▾</span>} items={[
          { key: "initial", testid: "write-emails", label: queues.initial.length ? `Write ${queues.initial.length} ${queues.initial.length === 1 ? "email" : "emails"}` : "Write emails",
            disabled: !queues.initial.length, hint: "Every pitch that needs one has its first email", onSelect: () => router.push(queueHref(queues.initial, 0, base)!) },
          { key: "followUp", testid: "write-follow-ups", label: queues.followUp.length ? `Write ${queues.followUp.length} ${queues.followUp.length === 1 ? "follow-up" : "follow-ups"}` : "Write follow-ups",
            disabled: !queues.followUp.length, hint: "No follow-up is due", onSelect: () => router.push(queueHref(queues.followUp, 0, base)!) },
          // Pitches emailed outside Roadie (by hand, from Gmail): find what was sent and link it.
          { key: "find", testid: "find-sent-emails", label: "Find sent emails", onSelect: () => router.push(`${ROUTES.emailFind.path}?campaign=${encodeURIComponent(campaign)}`) },
        ]} />}
        {addActions}
      </>} />
      <ErrorBox error={error ?? undo.error} />
      {form}

      {campaign && hasFestivals && !q.trim() && <TabBar<"pitches" | "next10"> testid="campaign-tab" label="Campaign" value={showNext ? "next10" : "pitches"} onChange={setTab} options={[["pitches", "Pitches"], ["next10", "Next 10"]]} />}
      {q.trim() ? <SearchBuckets q={q} ours={ours} onFlag={(t) => void flag(t)} onLeave={() => setQ("")} /> : seg === "calendars" ? <VenueCalendars /> : seg === "acts" ? <ActsTab />
        : showNext ? <NextFestivalsTab b={b} campaign={campaign} pitches={scoped} />
        : seg === "pitches" && !cv.loaded ? <TableLoading />
        : sheetView && campaign ? <CampaignSheet b={b} campaign={campaign} camp={camp} live={live} threads={threads} weKnow={weKnow} columnsOpen={columnsOpen} onColumns={setColumnsOpen} view={toggle} /> : <>
      <div className="grid min-w-0 gap-3" data-testid={seg === "pitches" ? "pitch-list" : "booking-list"}>
        {seg === "festivals" && <ErrorBox error={page.error} />}
        {seg === "pitches" && <ListToolbar left={pitchFilters} count={`${shownRows.length} ${shownRows.length === 1 ? "pitch" : "pitches"}`} view={toggle} />}
        {placeFilters && (listLoading || shownRows.length === 0) && <ListToolbar left={placeFilters} />}
        {listLoading && <TableLoading />}
        {!listLoading && shownRows.length === 0 && (seg === "pitches" && !q.trim() && !filtering
          ? <EmptyState testid="campaign-empty" title={camp ? "Nothing in this campaign yet." : "Nothing in Ongoing."}
              body={camp ? "Add pitches from Venues, Festivals & series or Venue calendars." : "Tap a flag on Venues, Festivals & series or Venue calendars to add something."} />
          : (seg === "venues" || seg === "festivals" || seg === "promoters") && !q.trim() && !filtering
            ? <EmptyState testid="booking-empty" title={`No ${seg} yet.`} action={<Button variant="primary" icon={<PlusIcon />} onClick={() => setAdd(seg === "venues" ? "venue" : seg === "festivals" ? "festival" : "promoter")}>New {seg === "venues" ? "venue" : seg === "festivals" ? "festival or series" : "promoter"}</Button>} />
            : <EmptyState compact testid="no-results" title="Nothing matches." />)}
        {seg === "pitches" && chosen.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-control bg-[var(--strong)] px-3 py-2 text-[var(--on-strong)]" data-testid="selection-bar">
            <b className="mr-auto" data-testid="selection-count">{chosen.length} {chosen.length === 1 ? "pitch" : "pitches"} selected</b>
            <button type="button" className="btn acc" onClick={() => setMoveOpen(true)} data-testid="selection-move-campaign">Move to a campaign</button>
            <button type="button" className="btn" onClick={() => setTourOpen(true)} data-testid="selection-add-to-tour">Add to a tour</button>
            <button type="button" className="btn" onClick={() => router.push(`/tours/new?pitchIds=${chosen.map((p) => p.id).join(",")}`)} data-testid="selection-make-tour">Make a tour</button>
          </div>
        )}
        {note && <p className="s" role="status" data-testid="selection-note">{note}</p>}
        {shownRows.length > 0 && <BookingTable seg={listSeg} rows={shownRows} toolbar={placeFilters} count={seg === "festivals" ? `${page.total} ${page.total === 1 ? "festival" : "festivals"}` : undefined} onFlag={(t) => void flag(t)} sort={sort} onSort={setSort} selected={seg === "pitches" ? picked : undefined} onSelect={togglePick} campaigns={live} group={seg === "pitches"} campaign={campaign} threads={threads} weKnow={weKnow} promoterSites={promoterSites} columns={campaignColumns(camp)} />}
        {shownRows.length > 0 && CAPTION[listSeg] && <p className="s" data-testid="table-caption">{CAPTION[listSeg]}</p>}
        {seg === "festivals" && page.hasMore && (
          <button type="button" className="btn ghost justify-self-center" disabled={page.loadingMore} onClick={() => void page.more()} data-testid="festivals-more">
            {page.loadingMore ? "Loading…" : `Load more (${page.total - (page.rows?.length ?? 0)} left)`}
          </button>
        )}
      </div>
      </>}
      <AddToTourDialog open={tourOpen} onClose={() => setTourOpen(false)} pitches={chosen}
        onDone={(m) => { setNote(m); setPicked([]); }} />
      <MoveToCampaignDialog open={moveOpen} onClose={() => setMoveOpen(false)} pitchIds={chosen.map((p) => p.id)} from={campaign}
        onDone={(m) => { setNote(m); setPicked([]); }} />
      <PitchModal target={target} onClose={() => setTarget(null)} />
      {camp && !sheetView && <CampaignColumnsDialog open={columnsOpen} onClose={() => setColumnsOpen(false)} campaign={camp} />}
    </div>
  );
}

/** The website's small icon, before a place's name on a campaign page; opens the site in a new tab. Nothing without a website. */
function SiteIcon({ website, name, testid }: { website?: string; name: string; testid: string }) {
  const src = faviconUrl(website), href = siteHref(website);
  if (!src || !href) return null;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="mr-2 inline-block align-[-3px]" title={`${name}'s website`} aria-label={`${name}'s website`} data-testid={testid}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a 16px favicon from another site; next/image would need its host configured */}
      <img src={src} alt="" width={16} height={16} loading="lazy" className="h-4 w-4 rounded-control" />
    </a>
  );
}

/** A campaign's name as its page title: click to rename (campaigns.rename). */
function CampaignName({ c, start }: { c: Campaign; /** Opened from ⋮ › Rename. */ start?: boolean }) {
  const { call, error } = useCommand();
  return <InlineValue testid="campaign-name" label="Campaign name" kind="text" value={c.name} canEdit enterSaves error={error} autoStart={start}
    validate={(v) => (v.trim() ? null : "A campaign needs a name")} onSave={async (v) => v.trim() === c.name || !!(await call("campaigns.rename", { id: c.id, name: v.trim() }))} />;
}

/** ?campaign= rides along when a page rebuilds its URL (#82 S6): it says which campaign new pitches from this page go in. */
const keepCampaign = () => {
  const c = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("campaign");
  return c ? `?campaign=${encodeURIComponent(c)}` : "";
};

/** Venues' pitch filter: "" all, "pitched" / "unpitched" (an active pitch or not), or ONGOING / a campaign id (its active pitch is there). */
type PitchingFilter = "" | "pitched" | "unpitched" | CampaignKey;
function pitchingMatch(r: ListRow, f: PitchingFilter, live: ReadonlyMap<string, Campaign>): boolean {
  if (!f) return true;
  if (f === "pitched") return !!r.pitch;
  if (f === "unpitched") return !r.pitch;
  return !!r.pitch && homeOf(r.pitch, live) === f;
}

/** Each section's page title: its name in the sub-nav. */
const TITLE: Record<Tab, string> = {
  pitches: ROUTES.bookingPitches.title, venues: ROUTES.bookingVenues.title, festivals: ROUTES.bookingFestivals.title,
  promoters: ROUTES.bookingPromoters.title, calendars: ROUTES.bookingCalendars.title, acts: ROUTES.bookingActs.title,
};

/** The muted line under each section's table (not the search buckets). */
const CAPTION: Partial<Record<Seg, string>> = {
  pitches: "Names and flags open the pitch. Yellow rows have gone quiet.",
  venues: "A venue with an active pitch opens the pitch; the venue page is one click under its name. Venues your band has something on come first.",
  festivals: "A year with an active pitch opens the pitch; the festival page is one click under its name.",
  promoters: "A promoter with an active pitch opens the pitch; the promoter page is one click under its name.",
};

type Category = "venue" | "festival" | "promoter";
const CATEGORIES: [Category, string][] = [["venue", "Venues"], ["festival", "Festivals"], ["promoter", "Promoters"]];
const CATEGORY_KINDS: Record<Category, ListRow["kind"][]> = { venue: ["venue"], festival: ["festival", "edition"], promoter: ["promoter"] };
const placeKeys = (p: Place) => [`state:${p.state}`, `city:${p.city}|${p.state}`];
/** The place filter's choices: the states, then the towns ("Denver, CO"), of the rows on the list. */
function placeOptions(rows: ListRow[]) {
  const states = new Set<string>(), cities = new Map<string, string>();
  for (const p of rows.flatMap((r) => r.places)) { states.add(p.state); cities.set(`city:${p.city}|${p.state}`, `${p.city}, ${p.state}`); }
  return {
    states: [...states].sort(),
    cities: [...cities].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label)),
  };
}

/** Festivals tab: the headers that sort, and what a tap does (a new column sorts soonest first; tapping it again flips it). */
const SORT_BY: Record<string, "name" | "deadline" | "date"> = { Festival: "name", Edition: "date", Deadline: "deadline" }; // the dates sit under the year
const nextSort = (cur: FestivalSort, by: "name" | "deadline" | "date"): FestivalSort =>
  by === "name" ? "name" : cur === by ? (`-${by}` as FestivalSort) : by;

const Dash = () => <span className="dash">—</span>;
const SearchIcon = () => (
  <Icon name="search" size={18} className="search-ic" />
);

const FlagIcon = ({ filled }: { filled: boolean }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M5 21V4" /><path d="M5 4h12l-2.5 4L17 12H5" />
  </svg>
);

type Group = Extract<Grouped<ListRow>, { type: "group" }>;

/** `q` marks the matched text in the name and email cells; without `onSort` the headers don't sort (search buckets). */
export function BookingTable({ seg, rows, onFlag, sort = "name", onSort, q = "", compact = false, selected, onSelect, campaigns, group = false, campaign, threads, weKnow, promoterSites, columns = [...DEFAULT_CAMPAIGN_COLUMNS], toolbar, count }: { seg: Seg; rows: ListRow[]; onFlag(t: PitchTarget): void; sort?: FestivalSort; onSort?(s: FestivalSort): void; q?: string; compact?: boolean; /** Pitch List: pitch ids ticked, and the toggle (admins). Without them there is no checkbox column. */ selected?: string[]; onSelect?(pitchId: string): void; /** The band's live campaigns: Venues and Festivals get a Campaign column (#82). */ campaigns?: ReadonlyMap<string, Campaign>; /** Campaign pages: venues nest under their promoter (#82 S5). */ group?: boolean; /** Campaign pages: the campaign a promoter's new pitch goes in. */ campaign?: CampaignKey; /** Campaign pages: the band's email threads, for the email columns (#82 S7). */ threads?: readonly ThreadLike[]; /** Venue ids with someone we know (#82 S10): their rows get the chip. */ weKnow?: Set<string>; /** Campaign pages: each promoter's website, for a group row's site icon. */ promoterSites?: ReadonlyMap<string, string | undefined>; /** Campaign pages: the columns after Name, in order (campaigns.setColumns). */ columns?: readonly CampaignColumn[]; /** The filters, in the toolbar above the grid. */ toolbar?: ReactNode; /** The toolbar's count, when the rows are only a page of them. */ count?: ReactNode }) {
  const hl = (text: string): ReactNode => {
    if (!q.trim()) return text;
    const h = highlight(text, q);
    return h.match ? <>{h.before}<mark>{h.match}</mark>{h.after}</> : text;
  };
  const router = useRouter();
  const artist = useArtist();
  const configs = artist.doc?.configurations ?? [];
  const fc = useFlagCampaign();
  const venueTypes = useVenueTypes();
  const { call: callMove, busy: moving } = useCommand();
  // In-place edits on a campaign page: status, lineup, next step; Write follow-up opens a modal (#82, Jeff 2026-11-12).
  const { call: edit, error: editError } = useCommand();
  const { call: callOpen, error: openError, busy: opening } = useCommand();
  // A campaign page asks Gmail once about the drafts its pitches keep (sent since with Schedule send?): email.checkDrafts logs those.
  const draftIds = seg === "pitches" ? rows.flatMap((r) => (r.pitch?.gmailDrafts?.length ? [r.pitch.id] : [])).slice(0, 100) : [];
  const draftsChecked = useRef(false);
  const { call: checkDrafts } = useCommand(); // quiet: a Gmail hiccup here isn't worth a red box on the page
  useEffect(() => {
    if (draftsChecked.current || !draftIds.length) return;
    draftsChecked.current = true;
    void checkDrafts("email.checkDrafts", { pitchIds: draftIds });
  }, [draftIds.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [followUp, setFollowUp] = useState<{ pitch: PitchRow; threadId?: string } | null>(null);
  const [bookingPitch, setBookingPitch] = useState<PitchRow | null>(null);
  const move = (pitchId: string, into: CampaignKey) => callMove("pitches.setCampaign", { ids: [pitchId], campaignId: into === ONGOING ? null : into });
  const flagged = seg !== "contacts";
  const wideName = seg === "venues" || seg === "festivals";
  // compact (search buckets) drops Phone, and on festivals Email and Pitch too.
  // Venues and Festivals (#82): one Campaign column, first, holds the campaign and the pitch's lineup and dates (was Pitch + Campaign).
  // Festivals put the city under the festival and the dates under the year.
  const campCol = !!campaigns && !compact && (seg === "venues" || seg === "festivals");
  const zone = useZone();
  const today = todayStr(zone);
  // Pitch List: a pitch that has gone quiet (goneQuiet: no contact for QUIET_DAYS, no next step due ahead) turns the row yellow.
  const quiet = (r: ListRow) => seg === "pitches" && !!r.pitch && goneQuiet(r.pitch, today, zone);
  const link = (r: Ref, testid?: string) => <Link href={hrefFor(r.kind, r.id)} className="nm" data-testid={testid}>{hl(r.name)}</Link>;
  // A row with an active pitch opens the pitch from its name; the place page is one click under it ("Venue page"). Without a pitch the name is the place page.
  const nameLink = (r: ListRow, ref: Ref, testid: string, label?: string) => r.pitch ? (<>
    <Link href={`/booking/pitches/${r.pitch.id}`} className="nm" data-testid={testid}>{hl(ref.name)}</Link>
    {label && <span className="sub"><Link href={hrefFor(r.to.kind, r.to.id)} data-testid={`page-link-${r.id}`}>{label}</Link></span>}
  </>) : link(ref, testid);
  const flag = (r: ListRow) => {
    if (!r.flag) return null;
    const on = !!r.pitch;
    return (
      <button type="button" className="flag-ic" data-testid={`flag-${r.id}`} data-flagged={on ? "1" : "0"} aria-pressed={on}
        aria-label={on ? `${r.name} is on the Pitch List` : `Add ${r.name} to the Pitch List`}
        onClick={() => r.pitch ? router.push(`/booking/pitches/${r.pitch.id}`)
          : onFlag({ kind: r.kind as PitchTarget["kind"], id: r.id, name: r.name, meta: [r.type, r.city].filter(Boolean).join(" · ") })}>
        <FlagIcon filled={on} />
      </button>
    );
  };
  const pitchCell = (r: ListRow) => {
    const p = r.pitch;
    return <div className="pw">{p && (() => { const t = pitchCellText(p, configs); return <><span className="pc">{t.config}</span>{" "}<span className="pd">{t.dates}</span></>; })()}</div>;
  };
  const status = (r: ListRow) => r.pitch && <> <PitchStatus status={r.pitch.status} /></>;
  // Where the row's pitch is: its campaign (linked), or Ongoing.
  const campaignCell = (r: ListRow) => {
    const k = r.pitch && campaigns ? homeOf(r.pitch, campaigns) : null;
    const into = fc.chosen;
    const t = r.pitch ? pitchCellText(r.pitch, configs) : null;
    // A bounded block: a long date list wraps here instead of stretching the column and pushing Name off to the right.
    return <div className="cw">{!k ? <Dash /> : k === ONGOING
      ? <Link href={ROUTES.bookingPitches.path}>{ROUTES.bookingPitches.title}</Link>
      : <Link href={`/booking/campaigns/${k}`}>{campaigns!.get(k)?.name}</Link>}
      {t && <span className="sub" data-testid={`pitch-cell-${r.id}`}>{t.config} · {t.dates}</span>}
      {/* The page's campaign is chosen and this pitch is elsewhere: one click moves it (#82 S6). */}
      {k && into && into !== k && <span className="sub"><button type="button" className="link cursor-pointer border-0 bg-transparent p-0 text-sm" disabled={moving}
        onClick={() => void move(r.pitch!.id, into)} data-testid={`move-to-${r.id}`}>Move to {fc.label(into)}</button></span>}</div>;
  };
  const email = (r: ListRow) => r.email ? <a className="em" href={`mailto:${r.email}`}>{hl(r.email)}</a> : <Dash />;
  const phone = (r: ListRow) => r.phone ? <a className="ph" href={`tel:${r.phone}`}>{fmtPhone(r.phone)}</a> : <Dash />;
  const nextStep = (r: ListRow) => {
    const p = r.pitch, n = p?.nextStep;
    if (!p || seg !== "pitches") return n ? <>{n.text}<span className="sub">by {fmtDate(n.due)}</span></> : <Dash />;
    // Click to edit, as on the pitch page (#82, Jeff 2026-11-12). A new step is due a week out until its date is changed; clearing the words clears it.
    return (
      <>
        <InlineValue testid={`next-text-${r.id}`} label="Next step" kind="text" value={n?.text ?? ""} canEdit enterSaves error={editError} emptyLabel="Add a next step"
          onSave={async (v) => { const t = v.trim(); if (t === (n?.text ?? "")) return true;
            return !!(await edit("pitches.update", { id: p.id, patch: { nextStep: t ? { text: t, due: n?.due ?? weekOut(zone) } : null } })); }} />
        {n && <span className="sub"><InlineValue testid={`next-due-${r.id}`} label="Next step date" kind="date" value={n.due} display={`by ${fmtDate(n.due)}`} canEdit error={editError}
          onSave={async (v) => !v || v === n.due || !!(await edit("pitches.update", { id: p.id, patch: { nextStep: { text: n.text, due: v } } }))} /></span>}
      </>
    );
  };
  const nameCell = (r: ListRow) => (
    <>
      {seg === "pitches" ? <><SiteIcon website={r.website} name={r.name} testid={`site-icon-${r.id}`} /><Link href={r.pitch ? `/booking/pitches/${r.pitch.id}` : hrefFor(r.to.kind, r.to.id)} className="nm" data-testid={`${r.kind}-full-${r.id}`}>{hl(r.name)}</Link>
        <span className="sub">{[r.type, r.city].filter(Boolean).join(" · ")}
          {r.pitch && <> · <InlineValue testid={`lineup-${r.id}`} label="Lineup" kind="select" value={r.pitch.pitchedAs ?? ""} canEdit error={editError}
            display={configs.find((c) => c.id === r.pitch!.pitchedAs)?.name ?? "Not sure yet"} options={[["", "Not sure yet"], ...configs.map((c) => [c.id, c.name] as const)]}
            onSave={async (v) => v === (r.pitch!.pitchedAs ?? "") || !!(await edit("pitches.update", { id: r.pitch!.id, patch: { pitchedAs: v || null } }))} /></>}</span></>
        : <>{nameLink(r, r.to, `${r.kind}-full-${r.id}`, "Venue page")}{status(r)}</>}
      {r.kind === "venue" && weKnow?.has(r.id) && <> <WeKnowChip id={r.id} /></>}
      {r.promoters.length > 0 && <span className="sub">promoted by {r.promoters.map((p, i) => <span key={p.id}>{i > 0 && ", "}<Link href={hrefFor("promoter", p.id)}>{p.name}</Link></span>)}</span>}
    </>
  );

  // Campaign pages (#82 S7): Initial email, Follow-up, Status (+ New reply), from the band's emailThreads and the pitch.
  const cellsOf = (r: ListRow) => r.pitch ? emailCells(r.pitch, threads ?? [], r.kind === "edition" ? r.festival!.id : r.id, today, zone) : null;
  /** The three email cells of a row: Initial email, Follow-up, Status. `same`: a venue whose group row shows the shared email. */
  const emailParts = (r: ListRow, same = false): [ReactNode, ReactNode, ReactNode] => {
    const p = r.pitch, c = cellsOf(r);
    const f = c?.followUp;
    const st = <>{p && <PitchStatusEdit testid={`status-edit-${r.id}`} pitch={p} onBooked={setBookingPitch} />}{c?.newReply && <> <StatusBadge status="newReply" tone="active" label="New reply" testid={`new-reply-${r.id}`} /></>}</>;
    // A venue under a promoter whose one email covers the whole group: the group row shows it once (#82 S8b).
    if (same) return [<span key="in" className="sub italic">Same email</span>, <span key="fu" className="sub italic">Same email</span>, st];
    const threadLink = (id: string, subject: string, testid: string) => <Link href={`/booking/email/${id}`} className="sub block max-w-[220px] truncate" data-testid={testid}>{subject || "(no subject)"}</Link>;
    // Saved as a Gmail draft and not sent yet (to send later with Schedule send): shown where that email will land.
    const d = p?.gmailDrafts?.[0];
    const pending = d && <a href={gmailDraftLink(d)} target="_blank" rel="noreferrer" className={d.scheduled ? "chip a" : "chip"} title={`${d.subject} · open it in Gmail`} data-testid={`gmail-draft-${r.id}`}>{d.scheduled ? "Scheduled in Gmail" : "Draft in Gmail"}</a>;
    return [
      c?.initial
        ? <><b>{fmtDate(c.initial.date)}</b>{threadLink(c.initial.threadId, c.initial.subject, `initial-thread-${r.id}`)}</>
        : pending ? pending
        : p && (p.status === "toPitch" || p.status === "idea") ? <Link href={`/booking/email/new?pitch=${p.id}`} className="font-semibold" data-testid={`write-initial-${r.id}`}>Write it</Link>
        : p && isActive(p.status) ? <span className="sub" title="Sent before Roadie, or from Gmail without linking it">Not in Roadie</span> : <Dash />,
      c?.initial && pending ? pending : !f ? <Dash />
        : f.kind === "sent" ? <><b>{fmtDate(f.date)}</b>{f.newThread && <> <span className="chip" title="Sent as a new email, not a reply in the first thread">new thread</span></>}{f.more > 0 && <span className="s"> +{f.more}</span>}{threadLink(f.threadId, f.subject, `follow-up-thread-${r.id}`)}</>
        : f.kind === "replied" ? <span className="sub">Not needed: replied {fmtDate(f.date)}</span>
        : <><StatusBadge status="followUp" tone="maybe" label={f.due ? `Due ${fmtDate(p!.nextStep!.due!)}` : `${f.days} days quiet`} testid={`follow-up-due-${r.id}`} />
          <button type="button" className="link sub cursor-pointer border-0 bg-transparent p-0 text-left font-semibold" onClick={() => setFollowUp({ pitch: p!, threadId: f.threadId })} data-testid={`write-follow-up-${r.id}`}>Write follow-up</button></>,
      st,
    ];
  };
  /** An edition's date with (est.) or (target) when it isn't confirmed. */
  const sureDate = (d?: { date: string; sure: string }) => d ? <>{fmtDate(d.date)}{d.sure === "estimated" && <span className="s" title="Estimated"> (est.)</span>}</> : <Dash />;
  const festDates = (r: ListRow) => r.startDate ? `${fmtDate(r.startDate)}${r.endDate && r.endDate !== r.startDate ? `–${fmtDate(r.endDate)}` : ""}` : <Dash />;

  /** The one thread every venue in a group shares as its initial email, if they all do (#82 S8b). */
  const sharedThread = (g: Group): ListRow | null => {
    if (g.children.length < 2) return null;
    const firsts = g.children.map((c) => cellsOf(c)?.initial?.threadId);
    return firsts[0] && firsts.every((x) => x === firsts[0]) ? g.children[0] : null;
  };
  // A promoter group (#82 S5): ticks every pitch in it, rolls up their statuses; the promoter's own pitch, if any, fills the row.
  /** A promoter group's own pitch: pitches.flag returns the open one, or starts an empty one in this campaign. */
  const openPromoterPitch = async (promoterId: string) => {
    const r = await callOpen<{ id: string }>("pitches.flag", { kind: "promoter", id: promoterId, ...campaignArg(campaign) });
    if (r) router.push(`/booking/pitches/${r.id}`);
  };
  const groupSelect = (g: Group) => {
    const own = g.own;
    const ids = [...(own?.pitch ? [own.pitch.id] : []), ...g.children.flatMap((c) => (c.pitch ? [c.pitch.id] : []))];
    const allOn = !!selected && ids.length > 0 && ids.every((x) => selected.includes(x));
    return <input type="checkbox" className="h-[18px] w-[18px]" checked={allOn} aria-label={`Select every ${g.promoter.name} pitch`}
      onChange={() => ids.forEach((x) => { if (allOn || !selected!.includes(x)) onSelect?.(x); })} data-testid={`group-select-${g.promoter.id}`} />;
  };
  const groupName = (g: Group) => {
    const own = g.own;
    const cities = [...new Set(g.children.map((c) => c.city).filter(Boolean))].join(", ");
    return (<>
      <span className="flex flex-wrap items-center gap-2">
        {/* The promoter's name opens its pitch; without one it starts it here, empty, in this campaign (Jeff, 2026-11-22). */}
        <SiteIcon website={own?.website ?? promoterSites?.get(g.promoter.id)} name={g.promoter.name} testid={`site-icon-${g.promoter.id}`} />
        {own?.pitch ? <Link href={`/booking/pitches/${own.pitch.id}`} className="nm" data-testid={`group-name-${g.promoter.id}`}>{hl(g.promoter.name)}</Link>
          : <button type="button" className="nm text-left" disabled={opening} data-testid={`group-name-${g.promoter.id}`} onClick={() => void openPromoterPitch(g.promoter.id)}>{hl(g.promoter.name)}</button>}
      </span>
      <span className="sub">{g.children.length} {g.children.length === 1 ? "venue" : "venues"}{cities ? ` · ${cities}` : ""}{own ? " · and the promoter's own pitch" : ""}</span>
    </>);
  };
  /** A campaign page's group row, in the column `k`: the shared email, the promoter's own, or the roll-up. */
  const groupCamp = (g: Group, k: CampaignColumn) => {
    const own = g.own, shared = sharedThread(g);
    const em = shared ? emailParts(shared) : own ? emailParts(own) : null;
    const childIds = g.children.flatMap((c) => (c.pitch && isActive(c.pitch.status) ? [c.pitch.id] : []));
    const lead = own?.pitch?.id ?? childIds[0];
    const oneEmail = lead && `/booking/email/new?target=promoter:${g.promoter.id}&pitch=${lead}&pitches=${childIds.filter((x) => x !== lead).join(",")}`;
    const all = [...(own?.pitch ? [own.pitch] : []), ...g.children.flatMap((c) => (c.pitch ? [c.pitch] : []))];
    if (k === "initial") return em ? em[0] : oneEmail && childIds.length > 1 ? <Link href={oneEmail} className="font-semibold" data-testid={`group-write-${g.promoter.id}`}>Write one email</Link> : null;
    if (k === "followUp") return em ? em[1] : null;
    // The group's roll-up sits in Status like any row's status, as plain text (Jeff, 2026-11-12).
    if (k === "status") return statusCounts(all).map(({ status: st, n }) => `${n} ${STATUS_LABEL[st]}`).join(", ");
    if (k === "nextStep") return own ? nextStep(own) : <Dash />;
    return null;
  };

  type Item = { t: "row"; r: ListRow; child?: boolean; same?: boolean } | { t: "group"; g: Group };
  const items: Item[] = group
    ? groupByPromoter(rows).flatMap((g): Item[] => g.type === "row" ? [{ t: "row", r: g.row }]
      : [{ t: "group", g }, ...g.children.map((r): Item => ({ t: "row", r, child: true, same: sharedThread(g) !== null }))])
    : rows.map((r) => ({ t: "row", r }));
  const rowOf = (it: Item) => it.t === "row" ? it.r : null;
  type C = DataColumn<Item>;
  /** A column whose cell is the same for a row and nothing for a group row. */
  const plain = (key: string, header: string, cell: (r: ListRow) => ReactNode, o: Partial<C> = {}): C =>
    ({ key, header, cell: (it) => { const r = rowOf(it); return r ? cell(r) : null; }, ...o });

  const camp = (k: CampaignColumn): C => {
    const idx = k === "initial" ? 0 : k === "followUp" ? 1 : 2;
    const mail = (it: Item) => it.t === "group" ? groupCamp(it.g, k) : emailParts(it.r, it.same)[idx];
    const base = { key: k, header: columnLabel(k) };
    if (k === "initial" || k === "followUp" || k === "status") return { ...base, className: "nw", priority: k === "status" ? "status" : 2, cell: mail,
      cellTestid: (it) => it.t === "group" ? (k === "status" ? `group-roll-${it.g.promoter.id}` : it.g.own || sharedThread(it.g) ? `${k === "initial" ? "initial-email" : "follow-up"}-${(sharedThread(it.g) ?? it.g.own)!.id}` : undefined)
        : `${k === "initial" ? "initial-email" : k === "followUp" ? "follow-up" : "status"}-${it.r.id}` };
    if (k === "nextStep") return { ...base, className: "ns", priority: 1, cell: (it) => it.t === "group" ? groupCamp(it.g, k) : nextStep(it.r),
      cellTestid: (it) => it.t === "group" ? (it.g.own ? `next-step-${it.g.own.id}` : undefined) : `next-step-${it.r.id}` };
    if (k === "appOpens") return plain(k, base.header, (r) => sureDate(r.appOpens), { className: "nw", priority: "detail", cellTestid: (it) => it.t === "row" ? `app-opens-${it.r.id}` : undefined });
    if (k === "applyBy") return plain(k, base.header, (r) => sureDate(r.deadline), { className: "nw", priority: "detail", cellTestid: (it) => it.t === "row" ? `apply-by-${it.r.id}` : undefined });
    if (k === "dates") return plain(k, base.header, festDates, { className: "nw", priority: "detail", cellTestid: (it) => it.t === "row" ? `fest-dates-${it.r.id}` : undefined });
    if (k === "email") return plain(k, base.header, email, { priority: "detail" });
    return plain(k, base.header, phone, { className: "nw", priority: "detail" });
  };

  const lead: C[] = [
    ...(selected ? [{ key: "select", header: "", label: "Select", className: "flag", hideInCard: true,
      cell: (it: Item) => it.t === "group" ? groupSelect(it.g)
        : it.r.pitch ? <input type="checkbox" className="h-[18px] w-[18px]" checked={selected.includes(it.r.pitch.id)} onChange={() => onSelect?.(it.r.pitch!.id)} aria-label={`Select ${it.r.name}`} data-testid={`pitch-select-${it.r.pitch.id}`} /> : null } satisfies C] : []),
    ...(flagged ? [{ key: "flag", header: "", label: "Pitch List flag", className: "flag", hideInCard: true,
      cell: (it: Item) => it.t === "group" ? (it.g.own ? flag(it.g.own) : null) : flag(it.r) } satisfies C] : []),
  ];
  const body: C[] = seg === "venues" ? [
      ...(campCol ? [plain("campaign", "Campaign", campaignCell, { thClass: "nw", priority: 1, cellTestid: (it) => it.t === "row" ? `campaign-cell-${it.r.id}` : undefined })] : []),
      plain("name", "Name", nameCell, { className: "name", priority: "title" }),
      plain("city", "City", (r) => r.city || <Dash />, { className: "nw", priority: campCol ? "detail" : 1 }),
      plain("email", "Email", email, { priority: 2 }),
      ...(compact ? [] : [plain("phone", "Phone", phone, { className: "nw", priority: "detail" })]),
      ...(campCol ? [] : [plain("pitch", "Pitch", pitchCell, { className: "pitch", priority: "detail", cellTestid: (it) => it.t === "row" ? `pitch-cell-${it.r.id}` : undefined })]),
    ]
    : seg === "festivals" ? [
      ...(campCol ? [plain("campaign", "Campaign", campaignCell, { thClass: "nw", priority: 1, cellTestid: (it) => it.t === "row" ? `campaign-cell-${it.r.id}` : undefined })] : []),
      plain("festival", "Festival", (r) => <>{link(r.festival!, r.kind === "festival" ? `festival-full-${r.id}` : `festival-name-${r.id}`)}{r.city && <span className="sub" data-testid={`festival-city-${r.id}`}>{r.city}</span>}</>, { className: "name", priority: "title" }),
      plain("edition", "Edition", (r) => <>{r.edition ? <>{nameLink(r, r.edition, `edition-full-${r.id}`)}{status(r)}</> : <Link href={`/booking/festivals/${r.id}?addEdition=1`} className="nm" data-testid={`add-edition-${r.id}`}>+ New year</Link>}
        {r.startDate && <span className="sub" data-testid={`dates-${r.id}`}>{fmtDate(r.startDate)}{r.endDate && r.endDate !== r.startDate ? `–${fmtDate(r.endDate)}` : ""}</span>}</>, { className: "nw", priority: 1 }),
      plain("deadline", "Deadline", (r) => sureDate(r.deadline), { className: "nw", priority: 2, cellTestid: (it) => it.t === "row" ? `deadline-${it.r.id}` : undefined }),
      ...(compact ? [] : [plain("email", "Email", email, { priority: "detail" }), plain("phone", "Phone", phone, { className: "nw", priority: "detail" })]),
      ...(compact || campCol ? [] : [plain("pitch", "Pitch", pitchCell, { className: "pitch", priority: "detail", cellTestid: (it: Item) => it.t === "row" ? `pitch-cell-${it.r.id}` : undefined })]),
    ]
    : seg === "promoters" ? [
      plain("promoter", "Promoter", (r) => <>{nameLink(r, r.to, `promoter-full-${r.id}`, "Promoter page")}{status(r)}</>, { priority: "title", thClass: "" }),
      plain("name", "Name", (r) => r.person ?? <Dash />, { priority: 1 }),
      plain("city", "City", (r) => r.city || <Dash />, { className: "nw", priority: 2 }),
      plain("email", "Email", email, { priority: "detail" }),
      ...(compact ? [] : [plain("phone", "Phone", phone, { className: "nw", priority: "detail" })]),
      plain("pitch", "Pitch", pitchCell, { className: "pitch", priority: "detail", cellTestid: (it) => it.t === "row" ? `pitch-cell-${it.r.id}` : undefined }),
    ]
    : seg === "contacts" ? [
      plain("name", "Name", (r) => link(r.to, `contact-full-${r.id}`), { priority: "title" }),
      plain("org", "Organization", (r) => r.organization ? link(r.organization) : <Dash />, { priority: 1 }),
      plain("city", "City", (r) => r.city || <Dash />, { className: "nw", priority: 2 }),
      plain("email", "Email", email, { priority: "detail" }),
      plain("phone", "Phone", phone, { className: "nw", priority: "detail" }),
    ]
    : [ // a campaign page (#82 S7): Name, then its own columns (Jeff, 2026-11-28)
      { key: "name", header: "Name", priority: "title", className: "name",
        cell: (it) => it.t === "group" ? groupName(it.g) : nameCell(it.r), cellClass: (it) => (it.t === "row" && it.child ? "child" : undefined) },
      ...columns.map(camp),
    ];
  // Header classes as the old table had them: Name wide, Next step and Last contact their own widths.
  const cols: C[] = [...lead, ...body.map((c, i) => ({ ...c, thClass: c.thClass ?? (c.key === "pitch" ? "pitch" : c.key === "ns" ? "ns" : c.className?.includes("name") ? "name" : wideName && i === (campCol ? 1 : 0) ? "name" : c.className) }))];
  const sorter = (c: C, h: string): C => {
    const by = seg === "festivals" && onSort ? SORT_BY[h] : undefined;
    if (!by) return c;
    const on = sort.replace("-", "") === by;
    return { ...c, sort: { dir: on ? (sort.startsWith("-") ? "desc" : "asc") : null, onSort: () => onSort?.(nextSort(sort, by)), testid: `sort-${by}` } };
  };
  const table: C[] = cols.map((c) => sorter(c, typeof c.header === "string" ? c.header : ""));
  const itemKey = (it: Item) => it.t === "group" ? `group:${it.g.promoter.id}` : `${it.r.kind}:${it.r.id}`;

  const tableLabel = { pitches: "Pitches", venues: "Venues", festivals: "Festivals and series", promoters: "Promoters", contacts: "Contacts" }[seg];
  // A contact's name is this band's own record: click to edit it in the grid, as on the contact's page. Shared facts (a venue's, festival's or promoter's) stay read-only here.
  const listCols: ListColumn<Item>[] = (table as ListColumn<Item>[]).map((c) => seg === "contacts" && c.key === "name" ? {
    ...c, text: (it) => (it.t === "row" ? it.r.name : ""),
    edit: { kind: "text", clearable: false, can: (it) => it.t === "row", value: (it) => (it.t === "row" ? it.r.name : ""), save: (it, v) => (it.t === "row" && v.trim() && v.trim() !== it.r.name ? { cmd: "contacts.update", input: { id: it.r.id, patch: { name: v.trim() } } } : null) },
  } : c);
  const rowTid = (it: Item) => it.t === "group" ? `group-${it.g.promoter.id}` : `row-${it.r.kind}-${it.r.id}`;
  const rowQuiet = (it: Item) => (it.t === "group" ? it.g.own && quiet(it.g.own) : quiet(it.r)) ? "1" : undefined;
  // The way each tab's rows group in the grid: by town, by the campaign a place's pitch is in, by type.
  const placeGroups: ListGroup<Item>[] = [
    { key: "city", label: "City", of: (it) => { const c = it.t === "row" ? it.r.city : ""; return { key: c || "none", label: c || "No city", sort: c || "\uffff" }; } },
    ...(campaigns && seg !== "promoters" && seg !== "contacts" ? [{ key: "campaign", label: "Campaign", of: (it: Item) => {
      const k = it.t === "row" && it.r.pitch ? homeOf(it.r.pitch, campaigns) : null;
      const name = !k ? "Not pitched" : k === ONGOING ? ROUTES.bookingPitches.title : campaigns.get(k)?.name ?? "Campaign";
      return { key: k ?? "none", label: name, sort: !k ? "\uffff" : name };
    } }] : []),
    ...(seg === "venues" ? [{ key: "type", label: "Type", of: (it: Item) => { const t = it.t === "row" ? it.r.venueType : undefined; return { key: t || "none", label: t ? venueTypeLabel(venueTypes, t) : "No type", sort: t || "\uffff" }; } }] : []),
    ...(seg === "festivals" ? [{ key: "deadline", label: "Deadline month", of: (it: Item) => { const d = it.t === "row" ? it.r.deadline?.date : undefined; return { key: d?.slice(0, 7) ?? "none", label: d ? monthLabel(d) : "No deadline", sort: d?.slice(0, 7) ?? "9" }; } }] : []),
  ];
  return (<>
    <ErrorBox error={openError} />
    {seg === "pitches"
      ? <DataTable label={tableLabel} className="camp" rows={items} columns={table} rowKey={itemKey} rowTestid={rowTid} rowClass={(it) => it.t === "group" ? "grp" : undefined}
          rowAttrs={(it) => ({ "data-quiet": rowQuiet(it), "data-child": it.t === "row" && it.child ? "1" : undefined })} />
      : <ListView<Item> pageKey={`booking-${seg}`} noun={seg} groups={placeGroups} toolbar={toolbar} count={count} label={tableLabel} className={wideName ? "wn" : undefined} rows={items} columns={listCols} rowKey={itemKey}
          rowName={(it) => (it.t === "row" ? it.r.name : it.g.promoter.name)} rowTestid={rowTid} rowAttrs={(it) => ({ "data-quiet": rowQuiet(it) })} />}
    {seg === "pitches" && <BookedItDialog pitch={bookingPitch} onClose={() => setBookingPitch(null)} />}
    {seg === "pitches" && <FollowUpDialog pitch={followUp?.pitch ?? null} threadId={followUp?.threadId} onClose={() => setFollowUp(null)} />}
  </>);
}
