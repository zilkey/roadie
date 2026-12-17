"use client";
import { useArtist, useArtistRouter as useRouter, useHref, useZone } from "@/lib/artist";
import Link from "@/lib/artist";
import { useParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { usePhone } from "@/components/ui/DataTable";
import { ButtonLink, ErrorBox, PlusIcon, TabBar, useCommand, useTabParam, useUndo } from "@/components/ui";
import { typedTitle } from "@/lib/recordDrafts";
import { useDraftParts, useJustCreated } from "@/components/drafts/RecordDraft";
import { useNewTourPitches } from "@/components/tours/NewTourPitches";
import { useProfile } from "@/lib/auth";
import { Menu } from "@/components/Menu";
import { SaveStatus } from "@/components/SaveStatus";
import { InlineValue } from "@/components/InlineValue";
import { DetailPage } from "@/components/booking/DetailCards";
import { useAutosave } from "@/lib/autosave";
import { useCollection, useDoc } from "@/lib/firestore-hooks";
import { fmtTourDates } from "@/lib/tours";
import { todayStr } from "@/lib/booking";
import { TourStatusPill, actName, townOf, type TourRow } from "@/components/tours/common";
import { TourInfo, type TourForm } from "@/components/tours/TourInfo";
import { TourAsk } from "@/components/tours/TourAsk";
import { TourMoney } from "@/components/tours/TourMoney";
import { TourPlan } from "@/components/tours/TourPlan";
import { TourSheet } from "@/components/tours/TourSheet";
import type { Musician, Project, Tour, TourEntry } from "@/schema";

type Tab = "plan" | "sheet" | "info" | "money";

export default function TourPage() { return <Suspense><Page /></Suspense>; }

function Page() {
  const { id } = useParams<{ id: string }>();
  const tour = useDoc<Tour>("tours", id);
  if (tour.loading) return null;
  if (!tour.doc) return <div className="card" data-testid="not-found">That tour isn&apos;t here any more. <Link href="/tours" className="font-semibold">Back to Tours</Link></div>;
  return <TourView tour={tour.doc as TourRow} />;
}

const formOf = (t: Tour): TourForm => ({
  name: t.name, status: t.status, startDate: t.startDate ?? "", endDate: t.endDate ?? "", leavingFrom: t.leavingFrom ?? null, billedAs: t.billedAs ?? "",
  projectId: t.projectId, personnel: t.personnel ?? [], notes: t.notes ?? "",
});

/**
 * A tour: back link, the title (click to edit for admins), status pill and meta line; Saved, Ask who's free and More ▾ on the
 * title line. Tabs Plan · Sheet · Info · Money (?tab=); Plan is the default and Money is admins only, even by URL. Everything
 * autosaves through tours.update (with an Undo toast). Members read the same page.
 */
function TourView({ tour }: { tour: TourRow }) {
  const admin = useProfile().role === "admin";
  const phone = usePhone();
  const artist = useArtist().doc;
  const router = useRouter();
  const draft = !!tour.draft;
  const fresh = useJustCreated();
  const [picked, setTab] = useTabParam<Tab>(["plan", "sheet", "info", "money"]);
  const tab: Tab = draft ? "info" : picked === "money" && !admin ? "plan" : picked;
  const full = useHref();
  const undo = useUndo();
  const { call, error } = useCommand();
  const musicians = useCollection<Musician>("musicians").rows ?? [];
  const projects = useCollection<Project>("projects").rows ?? [];
  // Members: + Add an expense, pinned to today's drive, else stay, else show.
  const entries = useCollection<TourEntry>(`tours/${tour.id}/entries`, { skip: admin, where: [["visibility", "==", "band"]] }).rows ?? [];
  const zone = useZone();
  const today = todayStr(zone);
  const todays = (["drive", "stay", "show"] as const).map((k) => entries.find((e) => e.kind === k && e.date === today)).find(Boolean);

  const pitches = useNewTourPitches(tour);
  const [form, setForm] = useState<TourForm>(() => formOf(tour));
  const as = useAutosave({ command: "tours.update", id: tour.id, rev: tour.rev, title: tour.name, onUseTheirs: () => setForm(formOf(tour)) });
  // Follow the record when it changes under us (Undo, someone else), unless we have edits on the way.
  const serverKey = JSON.stringify(formOf(tour));
  useEffect(() => { if (!as.isBusy()) setForm(JSON.parse(serverKey)); }, [serverKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (patch: Record<string, unknown>) => {
    setForm((f) => ({ ...f, ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v ?? (k === "leavingFrom" ? null : "")])) }));
    as.patch(patch);
    await as.flush();
    return true;
  };

  // Cancel and Archive both take the tour off the list; its shows, pitches and money stay, they just come off the tour. Undo brings it back.
  const remove = async (done: string) => { if (await undo.run("tours.remove", { id: tour.id }, { done, key: `remove:${tour.id}` })) router.push("/tours"); };
  const d = useDraftParts("tours", tour as never, { onAdded: () => void pitches.addAll() });
  const act = actName(artist, form.billedAs);
  const meta = [form.startDate || form.endDate ? fmtTourDates(form.startDate || undefined, form.endDate || undefined) : "", form.leavingFrom ? `from ${townOf(form.leavingFrom)}` : "", act ?? ""].filter(Boolean).join(" · ");

  const tabLabel: Record<Tab, string> = { plan: "Plan", sheet: "Sheet", info: "Info", money: "Money" };
  const memberTools = (
    <>
      {form.startDate && form.startDate <= today && today <= (form.endDate || form.startDate) && <ButtonLink href={`/tours/${tour.id}/day/${today}`} testid="tour-todays-sheet">Today&apos;s sheet</ButtonLink>}
      <ButtonLink variant="primary" icon={<PlusIcon />} href={`/money/expense?tourId=${tour.id}${todays ? `&tourEntryId=${todays.id}` : ""}`} testid="tour-add-expense">New expense</ButtonLink>
    </>
  );
  return (
    <DetailPage testid="tour-page" parents={[{ label: "Tours", href: "/tours" }]} label={form.name || "Tour"}
      title={admin
        ? <InlineValue testid="tour-title" label="Name" kind="text" value={typedTitle("tours", form.name)} placeholder="Untitled tour" emptyLabel="Untitled tour" canEdit autoStart={fresh && draft} validate={(v) => (v ? null : "A tour needs a name")} onSave={(v) => save({ name: v })} />
        : form.name}
      status={d.badge ?? <TourStatusPill status={form.status} />}
      tab={tab === "plan" ? undefined : { label: tabLabel[tab], href: full(`/tours/${tour.id}?tab=${tab}`) }}
      meta={draft ? d.note : meta ? <span data-testid="tour-meta">{meta}</span> : undefined}
      primary={!admin ? memberTools : <>
        <SaveStatus {...as.statusProps} />
        {!draft && !phone && <TourAsk tour={tour} musicians={musicians} />}
        {d.primary}
      </>}
      menu={!admin ? undefined : draft
        ? { label: "Draft actions", testid: "tour-actions", listTestid: "tour-menu", items: d.discardItem }
        : { element: (
          <Menu label="More actions" testid="tour" items={[
            { key: "cancel", label: "Cancel tour", danger: true, disabled: undo.busy, onSelect: () => remove(`Canceled ${tour.name}. Its shows, pitches and money stay; they just come off the tour`) },
            { key: "archive", label: "Archive", danger: true, disabled: undo.busy, onSelect: () => remove(`Archived ${tour.name}. Its shows, pitches and money stay; they just come off the tour`) },
          ]} />
        ) }}>
      <ErrorBox error={d.error ?? undo.error} />
      {/* On a phone "Ask who's free" is alone on its own row under the header, not squeezed beside the title. */}
      {admin && !draft && phone && <div className="[&>button]:w-full"><TourAsk tour={tour} musicians={musicians} /></div>}
      {draft && pitches.card}
      {!draft && <TabBar<Tab> testid="tour-tab" label="Tour" value={tab} onChange={setTab}
        options={[["plan", "Plan"], ["sheet", "Sheet"], ["info", "Info"], ...(admin ? [["money", "Money"] as [Tab, string]] : [])]} />}
      <ErrorBox error={error} />

      {!draft && tab === "plan" && <TourPlan tour={tour} admin={admin} extend={save} />}
      {!draft && tab === "sheet" && <TourSheet tour={tour} admin={admin} />}
      {tab === "info" && <TourInfo draft={draft} form={form} admin={admin} musicians={musicians} projects={projects} save={save} />}
      {!draft && tab === "money" && admin && <TourMoney tour={tour} />}
    </DetailPage>
  );
}
