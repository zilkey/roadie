"use client";
import { campaignsCrumb, parentsOf, sectionCrumb } from "@/components/booking/BookingNav";
import Link, { useArtist, useArtistRouter as useRouter } from "@/lib/artist";
import { usePlacePitch, placeMenu } from "@/components/booking/PlacePitchTab";
import { useMemo } from "react";
import { AdminOnly } from "@/components/Guard";
import { ErrorBox, useCommand, useUndo } from "@/components/ui";
import { Menu } from "@/components/Menu";
import { useCollection, useDoc } from "@/lib/firestore-hooks";
import { EntityForm, editionForm, hrefFor, useBooking, useNotFound, type Field } from "@/components/booking/common";
import { CardGroup, DetailCard, DetailPage, KV, PitchedPill, SHARED_WARN, useSingleEdit } from "@/components/booking/DetailCards";
import { PitchSummaryCard, usePlaceThreads } from "@/components/booking/PitchSummaryCard";
import { PlaceContactsCard } from "@/components/booking/PlaceContactsCard";
import { InlineValue } from "@/components/InlineValue";
import { fmtDate, isActive } from "@/lib/booking";
import { showName } from "@/lib/shows";
import { longDateYear } from "@/lib/format";
import { withBandNote } from "@/lib/bandNotes";
import type { Edition, Show } from "@/schema";
import { useCanEditShared, usePlatformAdmin } from "@/lib/sharedEdit";

/** A edition's one page (#82): Pitch | Festival details. Its own route opens Festival details; its pitch's route opens Pitch. */
export function EditionWorkspace(props: { placeId: string; pitchId?: string; defaultTab: "pitch" | "details" }) { return <AdminOnly><EditionPage {...props} /></AdminOnly>; }

const aboutFields: Field[] = editionForm.fields.filter((x) => x.key !== "payNotes" && x.key !== "notes");
const SURE: Record<string, string> = { estimated: "estimated", target: "our target" };

function EditionPage({ placeId: id, pitchId, defaultTab }: { placeId: string; pitchId?: string; defaultTab: "pitch" | "details" }) {
  const place = usePlacePitch("edition", id, pitchId, defaultTab);
  const router = useRouter();
  const { artistId } = useArtist();
  const { doc: shared, loading } = useDoc<Edition>("editions", id);
  const b = useBooking();
  const threads = usePlaceThreads("festival", shared?.festivalId);
  const showRows = useCollection<Show>("shows", { where: [["artistId", "==", artistId], ["editionId", "==", id]] });
  const { call, error } = useCommand();
  const undo = useUndo();
  const edit = useSingleEdit<"about">();
  const mine = useMemo(() => b.pitches.filter((p) => p.artistId === artistId && p.target.kind === "edition" && p.target.id === id), [b.pitches, artistId, id]);
  const canEditShared = useCanEditShared(shared);
  const platformAdmin = usePlatformAdmin();
  const nf = useNotFound(loading, shared, "year");
  if (nf || !shared) return nf;

  const note = b.bandNotes.editions.get(id);
  const e = withBandNote("editions", shared, note);

  const name = `${e.festivalName} ${e.label}`;
  const archive = async () => { if (await undo.run("editions.remove", { id }, { done: `${name} archived. It left your lists and calendar; other bands keep it` })) router.replace(hrefFor("festival", e.festivalId)); };
  const removeShared = async () => { if (await undo.run("editions.removeShared", { id }, { done: `${name} deleted for every band` })) router.replace(hrefFor("festival", e.festivalId)); };
  const archived = b.archived.edition(shared);
  const active = mine.find((p) => isActive(p.status));
  const myShows = [...(showRows.rows ?? [])].sort((a, c) => c.date.localeCompare(a.date));
  const dated = (d: { date: string; sure: string } | undefined) => d && <>{fmtDate(d.date)}{SURE[d.sure] && <span className="d-muted"> ({SURE[d.sure]})</span>}</>;
  const autosave = { command: "editions.update", id, rev: e.rev, title: name };
  // A note saves itself; blank clears it.
  const saveNote = async (key: "payNotes" | "notes", next: string) => !!(await call("editions.update", { id, patch: { [key]: next || null } }));

  return (
    <DetailPage testid="edition-page" recordId={id} parents={parentsOf(place.crumb ? [campaignsCrumb, place.crumb] : [sectionCrumb("edition"), { label: e.festivalName, href: hrefFor("festival", e.festivalId) }])} title={name}
      status={place.pill} primary={place.bookedIt}
      meta={e.startDate ? `${fmtDate(e.startDate)}${e.endDate ? `–${fmtDate(e.endDate)}` : ""}` : "Dates not set"}
      menu={placeMenu("edition", [...place.moreItems, ...(!archived ? [{ key: "archive", label: "Archive this year", danger: true, onSelect: archive }] : []),
        // Deleting reaches every band: Roadie's platform admins only.
        ...(platformAdmin ? [{ key: "remove-shared", label: "Delete this year for every band", danger: true, onSelect: removeShared }] : [])])}>
      <ErrorBox error={error ?? place.error ?? undo.error} />
{archived && (
        <div className="card hi" data-testid="edition-archived">
          <span>You archived {b.archived.festival(e.festivalId) ? "this festival" : "this year"} for your band. Other bands still see it.</span>
          <div><button className="btn ghost sm" data-testid="edition-unarchive" onClick={() => call("editions.restore", { id })}>Bring it back to our lists</button></div>
        </div>
      )}
      {place.tabs("Festival details")}
      {place.body}
      {place.tab === "details" && <>
      <CardGroup kind="shared">
        <DetailCard title="About this year" editKey="about" edit={edit} locked={!canEditShared} warn={SHARED_WARN} testid="edition-facts" editTestid="edit-toggle"
          editChildren={<div><EntityForm testid="edition-edit" fields={aboutFields} initial={editionForm.initial(e)} build={editionForm.build} autosave={autosave} /></div>}>
          <KV rows={[
            ["Dates", e.startDate ? `${fmtDate(e.startDate)}${e.endDate ? `–${fmtDate(e.endDate)}` : ""}` : ""],
            ["Applications open", dated(e.appOpens)],
            ["Deadline", dated(e.appDeadline)],
            ["Decision by", e.notifyDate ? fmtDate(e.notifyDate) : ""],
            ["Apply link", e.applyUrl ? <a className="underline" href={e.applyUrl} target="_blank" rel="noreferrer">{e.applyUrl}</a> : ""],
          ]} />
        </DetailCard>

      </CardGroup>

      <CardGroup kind="private">
        <PlaceContactsCard target={{ kind: "edition", id }} detail />

        <DetailCard private title="Our notes" testid="edition-notes-card">
          <KV rows={[
            ["Pay", <InlineValue key="pay" testid="edition-pay" label="Pay" kind="text" value={e.payNotes ?? ""} canEdit
              error={error} onSave={(next) => saveNote("payNotes", next)} />],
            ["Notes", <InlineValue key="notes" testid="edition-notes" label="Notes" kind="textarea" value={e.notes ?? ""} canEdit
              error={error} onSave={(next) => saveNote("notes", next)} />],
          ]} />
        </DetailCard>

        <DetailCard wide private title="Our shows here" testid="edition-history">
          {myShows.length === 0 ? <div className="empty">No shows yet.</div> : (
            <div data-testid="edition-shows">
              {myShows.map((s) => (
                <div key={s.id} className="d-row" data-testid={`edition-show-${s.id}`}>
                  <Link href={`/shows/${s.id}`} className="font-semibold">{showName(s)}</Link>
                  <span className="d-muted text-sm">{longDateYear(s.date)}</span>
                </div>
              ))}
            </div>
          )}
        </DetailCard>
      </CardGroup>
      </>}
    </DetailPage>
  );
}
