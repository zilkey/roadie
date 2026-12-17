"use client";
import Link, { useArtistRouter as useRouter, useHref } from "@/lib/artist";
import { Suspense } from "react";
import { useParams } from "next/navigation";
import { ErrorBox, PageHeader, TabBar, useTabParam, useUndo } from "@/components/ui";
import { useDraftParts, useJustCreated } from "@/components/drafts/RecordDraft";
import { useNotFound } from "@/components/booking/common";
import { useProfile } from "@/lib/auth";
import { useDoc } from "@/lib/firestore-hooks";
import { fmtLongYear, showName } from "@/lib/shows";
import type { ShowRow } from "@/components/shows/common";
import { AfterShowEntry, useAfterShow } from "@/components/shows/page/AfterShowEntry";
import { StatusPill } from "@/components/shows/page/StatusPill";
import { WhereWhenCard } from "@/components/shows/page/WhereWhenCard";
import { WhosPlayingCard } from "@/components/shows/page/WhosPlayingCard";
import { SoundCard } from "@/components/shows/page/SoundCard";
import { StagePlotCard } from "@/components/shows/page/StagePlotCard";
import { SetlistTab } from "@/components/shows/page/SetlistTab";
import { CustomFieldsCard } from "@/components/shows/page/CustomFieldsCard";
import { FanPageCard } from "@/components/shows/page/FanPageCard";
import { PromotionCard } from "@/components/shows/page/PromotionCard";
import { PostersCard } from "@/components/shows/page/PostersCard";
import { ChecklistSidebar } from "@/components/shows/checklists/ChecklistSidebar";
import { bandsintownItemOf, useBandsintownAutoCheck } from "@/components/shows/checklists/BandsintownLink";
import { SongTodosCard } from "@/components/shows/page/SongTodosCard";
import { Comments } from "@/components/shows/page/Comments";
import { MoneyInCard, MoneyOutCard } from "@/components/money/MoneyCards";
import { QuickEntryCard } from "@/components/money/QuickEntryCard";
import { ExpensesCard } from "@/components/shows/page/ExpensesCard";
import { ProjectCard } from "@/components/shows/page/ProjectCard";
import { NetCard } from "@/components/shows/page/NetCard";
import { AdminOnlyNote } from "@/components/shows/page/kit";
import { BookedBanner, useBookedCelebration } from "@/components/Celebrate";
import { ShowFansBanner } from "@/components/fans/ShowFansBanner";
import type { Show } from "@/schema";

type Tab = "details" | "setlist" | "promotion" | "money";
const TABS: Tab[] = ["details", "setlist", "promotion", "money"];
const TAB_LABEL: Record<Tab, string> = { details: "Show details", setlist: "Setlist", promotion: "Promotion", money: "Money" };

export default function ShowPage() { return <Suspense><Page /></Suspense>; }

function Page() {
  const { id } = useParams<{ id: string }>();
  const { doc: show, loading } = useDoc<Show>("shows", id);
  const nf = useNotFound(loading, show, "show");
  if (nf || !show) return nf;
  return show.draft ? <DraftShowView show={show} /> : <ShowView show={show} />;
}

/**
 * A show that is still a draft ("New show" made it at once): Where & when opens ready to fill in, then who's playing and sound.
 * "Add show" (header, top right) makes it real: until then it is on no list, calendar, total or pitch, and has no Bandsintown
 * item. It says what is missing. Nothing adds it by itself; Discard draft (⋯) deletes it, with Undo. Money, setlist and the
 * checklists come once it is added.
 */
function DraftShowView({ show }: { show: ShowRow }) {
  const fresh = useJustCreated();
  const d = useDraftParts("shows", show as never);
  const venue = show.venue?.name ?? show.editionName ?? show.place?.city;
  return (
    <div className="show-page" data-testid="show-page" data-show-id={show.id} data-draft="1">
      <PageHeader title={venue ? `${venue} · ${fmtLongYear(show.date)}` : "New show"} label={venue ? `${venue} · ${fmtLongYear(show.date)}` : "New show"} status={d.badge}
        parents={[{ label: "Shows", href: "/shows" }]} primary={<>{d.secondary}{d.primary}</>}
        meta={d.note}
        menu={{ label: "Draft actions", testid: "show-menu", listTestid: "show-menu-list", items: d.discardItem }} />
      <ErrorBox error={d.error} />
      <div className="show-cols">
        <div className="show-main">
          <WhereWhenCard show={show} admin focusFirst={fresh} />
          <WhosPlayingCard show={show} admin />
          <SoundCard show={show} admin />
        </div>
      </div>
    </div>
  );
}

/**
 * The reference record page for the UI kit. PageHeader: the breadcrumbs (the path actually taken: Shows, Calendar, a tour...),
 * "[venue] · [date]" (a festival edition's show: "[edition] [date]") with the status pill, and for admins the ⋯ menu.
 * Tabs Show details / Setlist / Promotion / Money, kept in ?tab=; the tab is part of this page's crumb, so a song opened
 * from the setlist reads Shows › the show › Setlist › the song. The checklists are a 360px column on the right from lg up
 * (on every tab, the setlist's too: they are the show's to-dos), and stack under the tab's cards, above Comments, below that.
 * Comments stay in the main column. Archive show (in the ⋯ menu) happens straight away, with Undo in a toast. There is no page-level Edit:
 * values edit where they sit, and only real forms flip.
 */
function ShowView({ show }: { show: ShowRow }) {
  const p = useProfile();
  const admin = p.role === "admin";
  const router = useRouter();
  const full = useHref();
  const [tab, setTab] = useTabParam(TABS, "tab", { finances: "money" });
  const undo = useUndo();
  const after = useAfterShow(show);
  // Just booked from a pitch (Booked it): confetti, stage lights, the headline below and an Undo toast; Undo goes back to the pitch.
  useBookedCelebration(show.id, (pitchId) => router.replace(pitchId ? `/booking/pitches/${pitchId}` : "/shows"));
  const bit = bandsintownItemOf(show.checklists ?? []);
  useBandsintownAutoCheck(show.id, !!bit && !bit.item.done, admin);
  const title = show.editionName ? `${show.editionName} ${fmtLongYear(show.date)}` : `${showName(show)} · ${fmtLongYear(show.date)}`;
  async function archive() {
    const done = show.calendarEventId ? `Archived ${showName(show)}, and took it off the band calendar` : `Archived ${showName(show)}`;
    if (await undo.run("shows.remove", { id: show.id }, { done, key: `archive:${show.id}` })) router.replace("/shows");
  }

  return (
    <div className="show-page" data-testid="show-page" data-show-id={show.id}>
      <PageHeader title={title} status={<StatusPill show={show} admin={admin} />}
        parents={[{ label: "Shows", href: "/shows" }]}
        tab={tab === "details" ? undefined : { label: TAB_LABEL[tab], href: full(`/shows/${show.id}?tab=${tab}`) }}
        menu={admin ? { label: "Show actions", testid: "show-menu", listTestid: "show-menu-list", items: (<>
          {after.past && <Link href={`/shows/${show.id}/after`} role="menuitem" className="menu-item" data-testid="show-after">How&apos;d it go?</Link>}
          <button type="button" role="menuitem" className="menu-item danger" disabled={undo.busy} onClick={() => void archive()} data-testid="show-archive">Archive show</button>
        </>) } : undefined} />
      <ErrorBox error={undo.error} />
      <BookedBanner />

      <TabBar<Tab> testid="show-tab" label="Show" value={tab} onChange={setTab} options={TABS.map((t) => [t, TAB_LABEL[t]])} />

      <div className={`show-cols${tab === "details" ? " split" : ""}`}>
        <div className="show-main">
            {tab === "details" && admin && <AfterShowEntry show={show} />}
            {tab === "details" && <WhereWhenCard show={show} admin={admin} />}
            {tab === "setlist" && <SetlistTab show={show} admin={admin} />}
            {tab === "promotion" && <>
              <PostersCard show={show} admin={admin} />
              <PromotionCard show={show} admin={admin} />
              {admin && <FanPageCard show={show} />}
            </>}
            {tab === "money" && <>
              {admin && <AdminOnlyNote />}
              {admin && <ProjectCard show={show} />}
              {admin && <MoneyInCard context={{ kind: "show", showId: show.id, projectId: show.projectId }} />}
              {admin && <QuickEntryCard show={show} />}
              {admin && <MoneyOutCard context={{ kind: "show", showId: show.id, projectId: show.projectId }} splitEvenly />}
              {!admin && <ExpensesCard show={show} admin={admin} />}
            </>}
        </div>

        <aside className="show-side" aria-label="Checklists">
          {tab === "money" && admin && <div className="mb-3"><NetCard show={show} /></div>}
          <ChecklistSidebar host={{ kind: "show", id: show.id, artistId: show.artistId, checklists: show.checklists }} admin={admin} />
          <SongTodosCard showId={show.id} artistId={show.artistId} admin={admin} />
        </aside>

        {tab === "details" && (
          <div className="show-rest">
            <WhosPlayingCard show={show} admin={admin} />
            <SoundCard show={show} admin={admin} />
            <StagePlotCard show={show} admin={admin} />
            {admin && <CustomFieldsCard show={show} />}
          </div>
        )}

        <div className="show-main show-after">
          <ShowFansBanner showId={show.id} />
          <div className="mt-3"><Comments show={show} admin={admin} /></div>
        </div>
      </div>
    </div>
  );
}
