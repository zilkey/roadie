"use client";
import { campaignCrumb, campaignsCrumb, parentsOf } from "@/components/booking/BookingNav";
import type { Campaign } from "@/schema";
import { PitchCampaignPicker } from "@/components/booking/MoveToCampaign";
import { draftPath } from "@/schema/drafts";
import Link, { useArtist, useMaybeArtist, useArtistRouter as useRouter, useZone } from "@/lib/artist";
import { useEffect, useRef, useState } from "react";
import { Button, ErrorBox, PageHeader, PickChip, Segmented, Select, useCommand, useUndo, NativeSelect, TextArea, TextInput } from "@/components/ui";
import { useAutosave } from "@/lib/autosave";
import { useDraft } from "@/lib/drafts";
import { newMutationId } from "@/lib/commands";
import { Menu } from "@/components/Menu";
import { SaveStatus } from "@/components/SaveStatus";
import { DraftNote } from "@/components/drafts/UnfinishedCard";
import { useCollection, useDoc, type Row } from "@/lib/firestore-hooks";
import { ConfigurationPicker, PitchStatus, hrefFor, useNotFound, type PitchRow } from "@/components/booking/common";
import { STATUSES, STATUS_LABEL, canBookIt, cityState, isActive, sortedDates, type Status } from "@/lib/booking";
import { PitchTourCard } from "@/components/tours/PitchTourCard";
import { EmailCard } from "@/components/booking/EmailCard";
import { PlaceContactsCard } from "@/components/booking/PlaceContactsCard";
import { BookedItDialog } from "@/components/booking/BookedItForm";
import { MemberDates, PitchDates } from "@/components/shows/PitchAvailability";
import { fmtLong, showName } from "@/lib/shows";
import { emailThreadId, roleIn, type Activity, type Edition, type EmailThread, type Comment, type Festival, type Musician, type Show, type User, type Venue } from "@/schema";
import { date, dateRange } from "@/lib/format";

type Stamp = { toMillis(): number };
const ms = (t?: unknown) => (t as Stamp | undefined)?.toMillis?.() ?? 0;
const when = (t: unknown, zone: string) => (ms(t) ? date(ms(t), { zone }) : "");

/**
 * A pitch's own content: status, lineup, contacts, email, dates, tour, activity. On its own it has its own header (festival years and
 * promoters); `embedded` drops that header for the venue page's Pitch tab (#82, Jeff 2026-11-12), whose one header carries the
 * name, status, Booked it and More, and which owns the Booked it form's open state (`booking`, `setBooking`).
 */
export function PitchBody({ id, embedded = false, booking: extBooking, setBooking: extSetBooking }: { id: string; embedded?: boolean; booking?: boolean; setBooking?(on: boolean): void }) {
  const router = useRouter();
  const { doc: p, loading } = useDoc<PitchRow>("pitches", id);
  // Its campaign's page (#82), or Ongoing: where the crumbs and Back go.
  const { doc: campaign } = useDoc<Campaign>("campaigns", p?.campaignId ?? "", { skip: !p?.campaignId });
  // Where the show would be ("Longmont, CO"), for the Ask who's free message: the venue's town, or the festival's. A promoter has none.
  const { doc: venue } = useDoc<Venue>("venues", p?.target.id ?? "", { skip: p?.target.kind !== "venue" });
  const { doc: edition } = useDoc<Edition>("editions", p?.target.id ?? "", { skip: p?.target.kind !== "edition" });
  const { doc: festival } = useDoc<Festival>("festivals", edition?.festivalId ?? "", { skip: !edition?.festivalId });
  const town = cityState(venue?.address ?? festival?.address);
  const home = campaignCrumb(campaign, isActive(p?.status ?? "toPitch"));
  const users = useCollection<User>("users").rows ?? [];
  const musicians = useCollection<Musician>("musicians").rows ?? [];
  const current = useArtist();
  const artist = current.doc ?? undefined;
  const { call, error, busy } = useCommand();
  const undo = useUndo();
  const [ownBooking, setOwnBooking] = useState(false);
  const booking = extBooking ?? ownBooking;
  const setBooking = extSetBooking ?? setOwnBooking;
  const [step, setStep] = useState<{ text: string; due: string } | null>(null);
  const nf = useNotFound(loading, p, "pitch");
  const as = useAutosave({ command: "pitches.update", id, rev: p?.rev, onUseTheirs: () => setStep(null) });
  // Follow the live pitch (someone else's edit, an Undo) once nothing of ours is waiting to be saved.
  const liveStep = JSON.stringify(p?.nextStep ?? null);
  useEffect(() => { if (!as.isBusy()) setStep(null); }, [liveStep]); // eslint-disable-line react-hooks/exhaustive-deps
  // Taps build on the local list, so a second tap before the first save lands doesn't drop it.
  const [crew, setCrew] = useState<string[] | null>(null);
  const livePeople = JSON.stringify(p?.personnel ?? []);
  useEffect(() => { if (!as.isBusy()) setCrew(null); }, [livePeople]); // eslint-disable-line react-hooks/exhaustive-deps
  // Dates being edited: taps build on the local list, so a second tap before the first save lands doesn't drop it.
  const [dateRows, setDateRows] = useState<string[] | null>(null);
  const liveDates = JSON.stringify(p?.dates ?? []);
  useEffect(() => { if (!as.isBusy()) setDateRows(null); }, [liveDates]); // eslint-disable-line react-hooks/exhaustive-deps
  const pitchName = p?.target.name ?? "pitch";
  const commentDraft = useDraft(draftPath.newUnder("pitches", id, "comments"), { text: "" }, { title: (v) => `Comment on ${pitchName}: ${v.text.slice(0, 40)}` });
  const callDraft = useDraft(draftPath.newUnder("pitches", id, "calls"), { text: "" }, { title: (v) => `Call log for ${pitchName}: ${v.text.slice(0, 40)}` });
  const commentId = useRef(newMutationId());
  const callId = useRef(newMutationId());
  const [mode, setMode] = useState<"comment" | "call">("comment");
  const shows = useCollection<Show>("shows").rows ?? [];
  const activity = useCollection<Activity>(`pitches/${id}/activity`).rows ?? [];
  const comments = useCollection<Comment>(`pitches/${id}/comments`).rows ?? [];
  // Timeline rows link to the thread page when Roadie has the thread ("read it").
  const linked = new Set((useCollection<EmailThread>("emailThreads", { where: [["artistId", "==", current.artistId]] }).rows ?? []).map((x) => x.id));
  if (nf || !p) return nf;

  const patch = (x: Record<string, unknown>) => as.patch(x, { now: true });
  const name = (uid?: string) => users.find((u) => u.id === uid)?.name ?? "Someone";
  const flow: Status[] = ["idea", "toPitch", "pitched", "talking", "booked"];
  const stepVal = step ?? { text: p.nextStep?.text ?? "", due: p.nextStep?.due ?? "" };
  const people = crew ?? p.personnel;
  const timeline = [
    ...activity.map((a) => ({ id: a.id, at: ms(a.createdAt), who: name(a.createdBy), kind: a.type as string, a })),
    ...comments.map((c) => ({ id: c.id, at: ms(c.createdAt), who: name(c.authorId), kind: "comment", a: c as unknown as Row<Activity> & { body?: string } })),
  ].sort((x, y) => y.at - x.at);
  const targetHref = p.target.kind === "edition" ? hrefFor("edition", p.target.id) : hrefFor(p.target.kind, p.target.id);
  const config = artist?.configurations.find((c) => c.id === p.pitchedAs);

  // Both parts or neither: a half-filled step is held back (and shown as "Not saved") until it is complete.
  function editStep(next: { text: string; due: string }) {
    setStep(next);
    if (next.text.trim() && next.due) as.patch({ nextStep: { text: next.text, due: next.due } });
    else if (!next.text.trim() && !next.due) as.patch({ nextStep: null });
    else as.hold("a next step needs words and a date");
  }
  function editDates(dates: string[]) {
    setDateRows(dates);
    as.patch({ dates });
  }
  async function post() {
    await commentDraft.settle();
    const r = await call("pitches.comment", { id, body: commentDraft.value.text }, { clientMutationId: commentId.current, clearDraft: commentDraft.draftId });
    if (r) { await commentDraft.clear({ reset: true }); commentId.current = newMutationId(); }
  }
  async function logCall() {
    await callDraft.settle();
    const r = await call("pitches.log", { id, type: "call", text: callDraft.value.text }, { clientMutationId: callId.current, clearDraft: callDraft.draftId });
    if (r) { await callDraft.clear({ reset: true }); callId.current = newMutationId(); }
  }

  async function abandon() {
    await undo.run("pitches.move", { id, status: "dropped" }, { done: "Pitch abandoned. It moved to Past pitches" });
  }

  const live = mode === "comment" ? commentDraft : callDraft;
  const submit = mode === "comment" ? post : logCall;

  return (
    <div className="show-page dgrid" data-testid={embedded ? "pitch-body" : "pitch-page"} data-pitch-id={id}>
      {!embedded && <PageHeader title={p.target.name} parents={parentsOf([campaignsCrumb, home])} status={<PitchStatus status={p.status} />}
        meta={<>{p.lastContactAt ? `Last contact ${when(p.lastContactAt, current.timeZone)}` : "No contact yet"}
          <Link href={targetHref} className="s block font-semibold underline" data-testid="target-link">{p.target.kind === "venue" ? "Venue" : p.target.kind === "promoter" ? "Promoter" : "Festival"} page</Link></>}
        primary={canBookIt(p) ? <Button variant="primary" onClick={() => setBooking(true)} disabled={busy} testid="booked-it">Booked it</Button> : undefined}
        menu={{ element: <Menu label="More actions" testid="pitch" items={[
          ...(p.status === "booked" && !canBookIt(p) ? [{ key: "again", label: "Book another date", testid: "book-another", onSelect: () => setBooking(true) }] : []),
          { key: "remove", label: "Remove from Pitch List", danger: true,
            onSelect: async () => { if (await undo.run("pitches.remove", { id }, { done: "Taken off the Pitch List" })) router.replace(home.href!); } }]} /> }} />}
      <ErrorBox error={error ?? undo.error} />
      <BookedItDialog pitch={booking ? p : null} onClose={() => setBooking(false)} />

      <section className="card" data-testid="pitch-status-card">
        <div className="card-head"><h2>Status</h2><SaveStatus {...as.statusProps} /></div>
        <div className="sf-tight"><dl className="sf-box flush">
          <div className="sf-row">
            <dt className="lbl">Where it&apos;s at</dt>
            <dd><Select<Status> testid="status" value={p.status} onChange={(s) => { if (s === "booked") setBooking(true); else void call("pitches.move", { id, status: s }); }} label="Where it's at"
              options={[...flow, ...STATUSES.filter((s) => !flow.includes(s))].map((s) => [s, STATUS_LABEL[s]] as [Status, string])} /></dd>
          </div>
          <PitchCampaignPicker pitchId={id} campaignId={p.campaignId} />
          <div className="sf-row" data-testid="next-step">
            <dt className="lbl">Next step</dt>
            <dd className="inline">
                <TextInput measure="m" placeholder="e.g. Pitch by" aria-label="Next step" value={stepVal.text} onChange={(e) => editStep({ ...stepVal, text: e.target.value })} onBlur={() => void as.flush()} data-testid="next-text" />
                <TextInput type="date" aria-label="Next step date" value={stepVal.due} onChange={(e) => editStep({ ...stepVal, due: e.target.value })} onBlur={() => void as.flush()} data-testid="next-due" />
                {p.nextStep && <button type="button" className="btn sm ghost" onClick={() => { setStep({ text: "", due: "" }); patch({ nextStep: null }); }}>Clear</button>}
            </dd>
          </div>
          <PitchTourCard pitchId={id} tourId={p.tourId} />
        </dl></div>
      </section>

      <section className="card">
        <div className="card-head"><h2>Lineup</h2></div>
        <div className="sf-tight"><dl className="sf-box flush">
          <ConfigurationPicker row value={p.pitchedAs ?? ""} testid="pitched-as" onChange={(v) => patch({ pitchedAs: v || null })} />
          <div className="sf-row">
            <dt className="lbl">Who&apos;s on it</dt>
            <dd>
              <div className="flex flex-wrap gap-2" data-testid="personnel">
                {musicians.filter((m) => m.active || people.includes(m.id)).sort((a, c) => a.name.localeCompare(c.name)).map((m) => {
                  const on = people.includes(m.id);
                  return (
                    <PickChip key={m.id} on={on} testid={`person-${m.name}`}
                      onToggle={() => { const next = on ? people.filter((x) => x !== m.id) : [...people, m.id]; setCrew(next); patch({ personnel: next }); }}>{m.name}</PickChip>
                  );
                })}
              </div>
              {config && <span className="s">Filled in from {config.name}. Tap to change.</span>}
            </dd>
          </div>
          <div className="sf-row">
            <dt className="lbl">Who&apos;s handling it</dt>
            <dd>
              <NativeSelect value={p.assigneeId ?? ""} aria-label="Who's handling it" data-testid="assignee" onChange={(e) => patch({ assigneeId: e.target.value || null })}>
                <option value="">No one</option>
                {users.filter((u) => roleIn(u, current.artistId) === "admin").map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </NativeSelect>
            </dd>
          </div>
        </dl></div>
      </section>

      <PlaceContactsCard target={p.target} />

      <section className="card" data-span="all" data-testid="pitch-dates-card">
        <div className="card-head">
          <h2>Dates &amp; shows</h2>
        </div>
        {p.showIds.length > 0 && (
          <div className="grid gap-2" data-testid="pitch-shows">
            {p.showIds.map((sid) => shows.find((x) => x.id === sid)).filter((x): x is NonNullable<typeof x> => !!x).map((x) => (
              <Link key={x.id} href={`/shows/${x.id}`} className="card" data-testid={`pitch-show-${x.id}`}><b>{fmtLong(x.date)} · {showName(x)}</b><span className="s">{x.status}</span></Link>
            ))}
          </div>
        )}
        {edition?.startDate && !(dateRows ?? p.dates ?? []).length && <span className="s" data-testid="festival-runs">The festival runs {dateRange(edition.startDate, edition.endDate)}. Booked it offers those days.</span>}
        <PitchDates pitchId={id} dates={dateRows ?? sortedDates(p.dates)} onDatesChange={editDates} onBlur={() => void as.flush()}
          personnel={people} place={p.target.name} town={town} musicians={musicians} />
      </section>

      <EmailCard target={p.target} pitchId={id} />

      <section className="card" data-testid="pitch-activity-card">
        <div className="card-head"><h2>Activity</h2></div>
        <div className="grid gap-3" data-testid="timeline">
          {timeline.length === 0 && <div className="empty"><span>Nothing yet.</span></div>}
          {timeline.map((t) => <TimelineRow key={t.kind + t.id} t={t} threadHref={t.a.gmail?.threadId && linked.has(emailThreadId(current.artistId, t.a.gmail.threadId)) ? `/booking/email/${emailThreadId(current.artistId, t.a.gmail.threadId)}` : undefined} />)}
        </div>
        {commentDraft.ready && callDraft.ready && (
          <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <Segmented<"comment" | "call"> label="Post type" value={mode} onChange={setMode}
              options={[{ value: "comment", label: "Comment", testid: "composer-comment" }, { value: "call", label: "Call", testid: "composer-call" }]} />
            <TextArea className="max-h-[60vh] min-h-[5.5rem] [field-sizing:content]" rows={3} aria-label={mode === "comment" ? "Comment" : "Call notes"}
              placeholder={mode === "comment" ? "Write a comment…" : "Log a call (what was said)…"}
              value={live.value.text} onChange={(e) => live.setValue({ text: e.target.value })}
              data-testid={mode === "comment" ? "comment-input" : "call-input"} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <DraftNote restoredAt={live.restoredAt} status={live.status} onStartOver={() => void live.clear({ reset: true })} />
              <button className="btn acc ml-auto" disabled={busy || !live.value.text.trim()} data-testid={mode === "comment" ? "comment-send" : "call-send"}>{mode === "comment" ? "Post" : "Log call"}</button>
            </div>
          </form>
        )}
      </section>
      {!embedded && p.status !== "dropped" && <div className="flex justify-start"><button type="button" className="btn danger" onClick={abandon} disabled={busy} data-testid="pitch-abandon">Abandon pitch</button></div>}
    </div>
  );
}

function TimelineRow({ t, threadHref }: { t: { at: number; who: string; kind: string; a: Row<Activity> & { body?: string } }; threadHref?: string }) {
  const a = t.a;
  const zone = useZone();
  const day = t.at ? date(t.at, { zone }) : "";
  let body: React.ReactNode;
  switch (t.kind) {
    case "status": body = a.fromStatus && a.toStatus ? <>Moved to <b>{STATUS_LABEL[a.toStatus]}</b>{a.text ? ` · ${a.text}` : ""}</> : <>{a.text ?? "Status set"}</>; break;
    case "emailSent": body = <><b>{t.who} sent</b> {a.gmail?.subject} <span className="s">to {a.gmail?.to}</span></>; break;
    case "emailReply": body = <><b>Reply</b> <span className="s">on {a.gmail?.subject}</span><Said text={a.text} /></>; break;
    case "call": body = <><b>{t.who}</b> logged a call:<Said text={a.text} /></>; break;
    case "email": body = <><b>{t.who}</b> logged an email:<Said text={a.text} /></>; break;
    case "visit": body = <><b>{t.who}</b> logged a visit:<Said text={a.text} /></>; break;
    case "comment": body = <><b>{t.who}:</b><Said text={a.body} /></>; break;
    default: body = <><b>{t.who}:</b><Said text={a.text} /></>;
  }
  const read = threadHref && (t.kind === "emailSent" || t.kind === "emailReply");
  return <div className="grid gap-0.5 border-t pt-3 first:border-t-0 first:pt-0" style={{ borderColor: "var(--border)" }} data-testid={`tl-${t.kind}`}><span className="text-sm">{body}</span><span className="s">{day}{read && <> · <Link href={threadHref} className="font-semibold underline" data-testid={`tl-read-${t.kind}`}>read it</Link></>}</span></div>;
}

/**
 * What someone wrote, exactly as typed or pasted (its own lines, blank lines and spacing kept, long links wrapped: Ingrid pastes the text she
 * sent through a venue's booking form). A long one shows its first line; "Show all" opens it.
 */
function Said({ text }: { text?: string }) {
  const [open, setOpen] = useState(false);
  const long = !!text && (text.includes("\n") || text.length > 140);
  return (
    <span className="block">
      <span className={`block [overflow-wrap:anywhere] ${open || !long ? "whitespace-pre-wrap" : "line-clamp-1"}`} data-testid="tl-text">{text}</span>
      {long && <button type="button" className="btn quiet sm" aria-expanded={open} data-testid="tl-more" onClick={() => setOpen(!open)}>{open ? "Show less" : "Show all"}</button>}
    </span>
  );
}
