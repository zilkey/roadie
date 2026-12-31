"use client";
import { parentsOf, sectionCrumb } from "@/components/booking/BookingNav";
import { draftPath } from "@/schema/drafts";
import Link, { useArtist, useArtistRouter as useRouter } from "@/lib/artist";
import { useParams } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AdminOnly } from "@/components/Guard";
import { Dialog, ErrorBox, useCommand, useUndo } from "@/components/ui";
import { Menu } from "@/components/Menu";
import { useCollection, useDoc } from "@/lib/firestore-hooks";
import { useDraft, useHasDraft } from "@/lib/drafts";
import { newMutationId } from "@/lib/commands";
import { DraftNote } from "@/components/drafts/UnfinishedCard";
import {
  EntityForm, Flagged, FormFields, editionForm, festivalForm, hrefFor, useBooking, useNotFound, type Field, type Values,
} from "@/components/booking/common";
import { CardGroup, DetailCard, DetailPage, KV, PitchedPill, SHARED_WARN, useSingleEdit } from "@/components/booking/DetailCards";
import { FestivalPitchCard, usePlaceThreads } from "@/components/booking/PitchSummaryCard";
import { ContactsGrid } from "@/components/booking/ContactsGrid";
import { AddContactDialog, DialogClose, DialogFoot } from "@/components/booking/AddContactDialog";
import { RowX } from "@/components/booking/PickDialog";
import { InlineValue, PlusButton } from "@/components/InlineValue";
import { cityState, fmtDate, isActive } from "@/lib/booking";
import { withBandNote } from "@/lib/bandNotes";
import type { Festival, Show } from "@/schema";
import { useCanEditShared, usePlatformAdmin } from "@/lib/sharedEdit";

export default function Page() { return <AdminOnly><FestivalPage /></AdminOnly>; }

const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2000, i).toLocaleString("en-US", { month: "long" }));
const monthOptions: [string, string][] = [["", "Not sure"], ...MONTHS.map((m, i): [string, string] => [String(i + 1), m])];
const byKey = (k: string) => festivalForm.fields.find((x) => x.key === k)!;
const aboutFields: Field[] = [
  byKey("name"), byKey("website"), byKey("genres"),
  byKey("city"), byKey("state"),
  { key: "typicalMonth", label: "Usually", type: "select", half: true, options: monthOptions },
];

function FestivalPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { artistId } = useArtist();
  const { doc: shared, loading } = useDoc<Festival>("festivals", id);
  const b = useBooking();
  const threads = usePlaceThreads("festival", id);
  const showRows = useCollection<Show>("shows", { where: [["artistId", "==", artistId]] });
  const { call, error } = useCommand();
  const undo = useUndo();
  const edit = useSingleEdit<"about">();
  const [addingContact, setAddingContact] = useState(false);
  const edPath = draftPath.newUnder("festivals", id, "editions");
  const hasEdDraft = useHasDraft(edPath);
  const [addingEd, setAddingEd] = useState(false);
  const askedEd = useRef(false); // the page-load draft or ?addEdition=1 opens the dialog once; after that a kept draft waits for the plus
  useEffect(() => { if (addingEd) askedEd.current = true; }, [addingEd]);
  useEffect(() => {
    if (askedEd.current) return;
    const asked = new URLSearchParams(window.location.search).get("addEdition") === "1"; // the Festivals tab's "Add edition"
    if (asked || hasEdDraft) { askedEd.current = true; setAddingEd(true); }
  }, [hasEdDraft]);
  const editions = useMemo(() => b.allEditions.filter((e) => e.festivalId === id).sort((a, c) => c.year - a.year), [b.allEditions, id]);
  const editionIds = useMemo(() => new Set(editions.map((e) => e.id)), [editions]);
  const mine = useMemo(() => b.pitches.filter((p) => p.artistId === artistId && p.target.kind === "edition" && editionIds.has(p.target.id)), [b.pitches, artistId, editionIds]);
  const canEditShared = useCanEditShared(shared);
  const platformAdmin = usePlatformAdmin();
  const nf = useNotFound(loading, shared, "festival");
  if (nf || !shared) return nf;

  const note = b.bandNotes.festivals.get(id);
  const f = withBandNote("festivals", shared, note);

  const archived = b.archived.festival(id);
  // Archiving leaves this band's lists and calendar (other bands keep the festival); the toast's Undo brings it back.
  const archive = async () => { if (await undo.run("festivals.remove", { id }, { done: `${f.name} archived. It left your lists and calendar; other bands keep it` })) router.replace("/booking"); };
  const removeShared = async () => { if (await undo.run("festivals.removeShared", { id }, { done: `${f.name} and its years deleted for every band` })) router.replace("/booking"); };
  const active = mine.find((p) => isActive(p.status));
  const myShows = (showRows.rows ?? []).filter((s) => s.editionId && editionIds.has(s.editionId)).sort((a, c) => c.date.localeCompare(a.date));
  const thisYear = new Date().getFullYear();
  const upcoming = editions.find((e) => e.year >= thisYear && !b.archived.edition(e)); // editions are newest first: the newest year that is this year or later
  const pitchCardFlag = !active ? upcoming : undefined; // the edition whose Flagged trigger the Pitch card shows (so Years omits its own)
  const meta = [f.type === "series" ? "Series" : "Festival", cityState(f.address), f.typicalMonth ? `usually ${MONTHS[f.typicalMonth - 1]}` : null].filter(Boolean).join(" · ");

  const contacts = <ContactsGrid kind="festivals" parentId={id} contactIds={f.contactIds ?? []} contacts={b.contacts} />;

  return (
    <DetailPage testid="festival-page" parents={parentsOf([sectionCrumb("festival")])} title={f.name}
      status={active ? <PitchedPill /> : undefined} meta={meta}
      menu={!archived || platformAdmin ? { element: <Menu label="More actions" testid="festival" items={[
        ...(!archived ? [{ key: "archive", label: f.type === "series" ? "Archive series" : "Archive festival", danger: true, onSelect: archive }] : []),
        // Deleting reaches every band: Roadie's platform admins only.
        ...(platformAdmin ? [{ key: "remove-shared", label: "Delete for every band", danger: true, onSelect: removeShared }] : []),
      ]} /> } : undefined}>
      <ErrorBox error={error ?? undo.error} />
      {archived && (
        <div className="card hi" data-testid="festival-archived">
          <span>You archived this {f.type === "series" ? "series" : "festival"} for your band. Other bands still see it.</span>
          <div><button className="btn ghost sm" data-testid="festival-unarchive" onClick={() => call("festivals.restore", { id })}>Bring it back to our lists</button></div>
        </div>
      )}
      <FestivalPitchCard editions={editions} mine={mine} upcoming={pitchCardFlag} threads={threads} />
      <CardGroup kind="shared">
        <DetailCard title="About the festival" editKey="about" edit={edit} locked={!canEditShared} warn={SHARED_WARN} testid="festival-about" editTestid="edit-toggle"
          editChildren={
            <div>
              <EntityForm testid="festival-edit" fields={aboutFields} initial={festivalForm.initial(f)} build={festivalForm.build}
                autosave={{ command: "festivals.update", id, rev: f.rev, title: f.name }} />
            </div>
          }>
          <KV rows={[
            ["Website", f.website ? <a className="underline" href={/^https?:\/\//.test(f.website) ? f.website : `https://${f.website}`} target="_blank" rel="noreferrer">{f.website}</a> : ""],
            ["Genres", f.genres ?? ""],
            ["Where", cityState(f.address)],
            ["Usually", f.typicalMonth ? MONTHS[f.typicalMonth - 1] : ""],
          ]} />
        </DetailCard>

        <DetailCard title="Years" testid="festival-years" headerExtra={<PlusButton label="New year" testid="add-edition" onClick={() => setAddingEd(true)} />}>
          {editions.length === 0 ? <div className="empty">No dates yet.</div> : (
            <div>
              {editions.map((e) => {
                const dates = [
                  e.startDate && `${fmtDate(e.startDate)}${e.endDate ? `–${fmtDate(e.endDate)}` : ""}`,
                  e.appOpens && `applications open ${fmtDate(e.appOpens.date)}`,
                  e.appDeadline && `close ${fmtDate(e.appDeadline.date)}${e.appOpens?.sure === "estimated" || e.appDeadline.sure === "estimated" ? " (estimated)" : ""}`,
                ].filter(Boolean).join(" · ");
                return (
                  <div key={e.id} className="d-row" data-testid={`edition-${e.id}`}>
                    <Flagged kind="edition" id={e.id} pitches={b.pitches.filter((p) => p.artistId === artistId)}>{(flag, flagForm) => (<>
                      <div className="grid min-w-0 gap-0.5">
                        <Link href={hrefFor("edition", e.id)} className="font-semibold">{e.label}</Link>
                        {dates && <span className="d-muted text-sm">{dates}</span>}
                        {!archived && b.archived.edition(e) && <span className="d-muted text-sm" data-testid={`year-archived-${e.id}`}>Archived. <Link href={hrefFor("edition", e.id)} className="underline">Open it to bring it back</Link></span>}
                      </div>
                      {pitchCardFlag?.id !== e.id && flag}
                      {!b.archived.edition(e) && <RowX label={`Archive ${e.label}`} testid={`year-remove-${e.id}`}
                        onClick={() => { void undo.run("editions.remove", { id: e.id }, { done: `${e.label} archived. It left your lists and calendar; other bands keep it` }); }} />}
                      {pitchCardFlag?.id !== e.id && <div className="w-full empty:hidden">{flagForm}</div>}
                    </>)}</Flagged>
                  </div>
                );
              })}
            </div>
          )}
        </DetailCard>

        <AddEditionDialog festival={f} path={edPath} open={addingEd} onClose={() => setAddingEd(false)} />

        <DetailCard wide title="Contacts" testid="festival-contacts" headerExtra={<PlusButton label="Add a contact" testid="contact-add" onClick={() => setAddingContact(true)} />}>{contacts}</DetailCard>
        <AddContactDialog kind="festivals" parentId={id} parentName={f.name} open={addingContact} onClose={() => setAddingContact(false)} onWantOpen={() => setAddingContact(true)} />

      </CardGroup>

      <CardGroup kind="private">
        <DetailCard private title="Our notes" testid="festival-notes-card">
          <InlineValue testid="festival-notes" label="Notes" kind="textarea" value={f.notes ?? ""} canEdit error={error}
            onSave={async (next) => !!(await call("festivals.update", { id, patch: { notes: next || null } }))} />
        </DetailCard>

        <DetailCard private title="Our shows here" testid="festival-history">
          {myShows.length === 0 ? <div className="empty">No shows yet.</div> : (
            <div>
              {myShows.map((s) => (
                <div key={s.id} className="d-row" data-testid={`festival-show-${s.id}`}>
                  <Link href={`/shows/${s.id}`} className="font-semibold">{s.editionName ?? s.venue?.name ?? s.place?.city ?? "Show"}</Link>
                  <span className="d-muted text-sm">{s.date}</span>
                </div>
              ))}
            </div>
          )}
        </DetailCard>
      </CardGroup>
    </DetailPage>
  );
}

/**
 * The Years card's plus: today's new-year fields, kept as a draft (device + server) until "Add year" creates the edition.
 * × and Escape close and keep the draft; Cancel throws it away.
 */
function AddEditionDialog({ festival, path, open, onClose }: { festival: Festival; path: string; open: boolean; onClose(): void }) {
  const { call, error, busy, setError } = useCommand();
  const formId = useId();
  const close = () => { setError(null); onClose(); };
  return (
    <Dialog open={open} onClose={close} title="New year" testid="year-add-dialog">
      <DialogClose onClose={close} testid="year-add-close" />
      <span className="s -mt-2">To {festival.name}</span>
      <NewEditionForm path={path} formId={formId} busy={busy} festivalName={festival.name} onCancel={close}
        onCreate={async (data, meta) => { const r = await call("editions.create", { ...data, festivalId: festival.id }, meta); if (r) close(); return !!r; }} />
      <ErrorBox error={error} />
    </Dialog>
  );
}

function NewEditionForm({ path, formId, busy, festivalName, onCreate, onCancel }: {
  path: string; formId: string; busy: boolean; festivalName: string; onCancel(): void;
  onCreate(data: Record<string, unknown>, meta: { clientMutationId: string; clearDraft: string }): Promise<boolean>;
}) {
  const d = useDraft<Values>(path, editionForm.blank, { title: (v) => `New year · ${festivalName} ${v.label ?? ""}`.trim() });
  const mutationId = useRef(newMutationId());
  const [sending, setSending] = useState(false);
  if (!d.ready) return null;
  async function submit(ev: React.FormEvent) {
    ev.preventDefault(); setSending(true);
    try {
      await d.settle();
      if (await onCreate(editionForm.build(d.value), { clientMutationId: mutationId.current, clearDraft: d.draftId })) {
        await d.clear({ reset: true }); mutationId.current = newMutationId();
      }
    } finally { setSending(false); }
  }
  return (
    <>
      <form id={formId} onSubmit={submit} className="grid gap-2" data-testid="new-edition">
        <FormFields fields={editionForm.fields} v={d.value} set={(k, val) => d.setValue((x) => ({ ...x, [k]: val }))} testid="new-edition" />
        <span className="s">Half-finished? It&apos;s kept as a draft until you press Create year.</span>
        <DraftNote restoredAt={d.restoredAt} status={d.status} onStartOver={() => void d.clear({ reset: true })} />
      </form>
      <DialogFoot cancelTestid="new-edition-cancel" onCancel={onCancel}>
        <button type="submit" form={formId} className="btn acc" disabled={busy || sending} data-testid="new-edition-submit">Create year</button>
      </DialogFoot>
    </>
  );
}
