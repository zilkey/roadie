"use client";
import { campaignCrumb, parentsOf, placeTrail } from "@/components/booking/BookingNav";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link, { useArtist, useArtistRouter as useRouter } from "@/lib/artist";
import { AdminOnly } from "@/components/Guard";
import { toast, UNDO_MS } from "@/components/Toasts";
import { ButtonLink, EmptyState, ErrorBox, PageHeader, PickChip, Select, useCommand, TextInput } from "@/components/ui";
import { hrefFor, useBooking } from "@/components/booking/common";
import { RichTextEditor } from "@/components/email/RichTextEditor";
import { SignatureBlock, useSignature } from "@/components/email/SignatureBlock";
import { useProfile } from "@/lib/auth";
import { useCollection, useDoc, type Row } from "@/lib/firestore-hooks";
import { useDraft } from "@/lib/drafts";
import { newMutationId } from "@/lib/commands";
import { DraftNote } from "@/components/drafts/UnfinishedCard";
import { draftPath } from "@/schema/drafts";
import { decodeQueue, queueHref } from "@/lib/emailQueue";
import { ROUTES } from "@/lib/routes";
import { PersonalTouches } from "@/components/booking/PersonalTouches";
import { PromoterShowTouches } from "@/components/booking/PromoterShowTouches";

const escapeHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
import { buildTemplateContext, fillTemplate, isActive, templateLabels, unfilledFields } from "@/lib/booking";
import { fillTemplateHtml, htmlToText, textToHtml } from "@/lib/email-html";
import { fieldsInWords, nameFromAddress, parseTarget } from "@/lib/email-compose";
import { ROLE_LABEL, rolesOf, roleFirst, type ContactRole } from "@/lib/venues";
import { statsTemplateFields } from "@/lib/stats";
import { email as emailSchema, type ActDoc, type ActNote, type Contact, type EmailTemplate, type EmailThread, type StatSnapshot } from "@/schema";
import { Icon } from "@/components/ui/icons";

export default function Page() {
  return <AdminOnly><Suspense fallback={null}><Compose /></Suspense></AdminOnly>;
}

/** With `thread=` the thread's doc is read first, so the form starts from it. */
function Compose() {
  const params = useSearchParams();
  const thread = params.get("thread");
  // Keyed by the query, so each email of a Write emails queue (#82 S9) starts as its own form with its own draft.
  const key = params.toString();
  return thread ? <WithThread key={key} id={thread} /> : <ComposeForm key={key} thread={null} />;
}
function WithThread({ id }: { id: string }) {
  const { doc, loading } = useDoc<EmailThread>("emailThreads", id);
  if (loading) return null;
  if (!doc) return <div className="empty" data-testid="compose-missing">That thread isn&apos;t on Roadie any more.</div>;
  return <ComposeForm thread={doc} />;
}

type Kind = "venue" | "promoter" | "festival" | "edition" | "act";
type Form = { to: string[] | null; cc: string[]; ccOpen: boolean; subject: string | null; html: string; tpl: string };
const BLANK: Form = { to: null, cc: [], ccOpen: false, subject: null, html: "", tpl: "" };
const PLURAL = { venue: "venues", promoter: "promoters", festival: "festivals", act: "acts" } as const;

function ComposeForm({ thread }: { thread: Row<EmailThread> | null }) {
  const params = useSearchParams();
  const router = useRouter();
  const { doc: artist, artistId } = useArtist();
  const profile = useProfile();
  const b = useBooking();
  const { call, error, busy } = useCommand();
  const signature = useSignature();
  const snaps = useCollection<StatSnapshot>("statSnapshots").rows ?? [];
  const allTemplates = useCollection<EmailTemplate>("emailTemplates").rows ?? [];

  // Where this email goes: ?target=venue:<id>, else the pitch's target, else the thread's place.
  const pitchId = params.get("pitch") ?? thread?.pitchId ?? "";
  const pitch = b.pitches.find((p) => p.id === pitchId);
  const campaign = pitch ? campaignCrumb(b.campaigns.find((c) => c.id === pitch.campaignId), isActive(pitch.status)) : undefined;
  // ?pitches=a,b: more pitches this one email covers (#82 S8: one email to a promoter about several venues). Each gets the same log.
  const morePitches = (params.get("pitches") ?? "").split(",").filter((x) => x && x !== pitchId && /^[\w-]+$/.test(x));
  const covered = b.pitches.filter((p) => morePitches.includes(p.id));
  // Write emails (#82 S9): the queue from a campaign page, this email's place in it, and where it started.
  const queue = decodeQueue(params.get("queue"));
  const at = Math.max(0, Number(params.get("at")) || 0);
  const queueBack = params.get("back")?.startsWith("/booking/") ? params.get("back")! : ROUTES.bookingPitches.path;
  const nextInQueue = () => router.push(queueHref(queue, at + 1, queueBack) ?? queueBack);
  const target = parseTarget(params.get("target")) ?? (thread ? { kind: thread.target.kind, id: thread.target.id } : pitch ? { kind: pitch.target.kind as Kind, id: pitch.target.id } : null);
  // An act is shared across bands; its contacts are this band's own (actNotes), read here only for an act target.
  const actId = target?.kind === "act" ? target.id : "";
  const { doc: act, loading: actLoading } = useDoc<ActDoc>("acts", actId, { skip: !actId });
  const actNotes = useCollection<ActNote>("actNotes", { where: [["artistId", "==", artistId], ["actId", "==", actId]], skip: !actId });
  const actContactIds = actNotes.rows?.[0]?.contactIds;
  const place = useMemo(() => {
    if (!target) return null;
    if (target.kind === "act") return act && !act.deletedAt ? { kind: "act" as const, id: act.id, name: act.name, contactIds: actContactIds ?? [], booking: [] as string[], v: null } : null;
    if (target.kind === "venue") {
      const v = b.venues.find((x) => x.id === target.id);
      return v ? { kind: "venue" as const, id: v.id, name: v.name, contactIds: v.contactIds, booking: v.bookingContactIds, v } : null;
    }
    if (target.kind === "promoter") {
      const p = b.promoters.find((x) => x.id === target.id);
      return p ? { kind: "promoter" as const, id: p.id, name: p.name, contactIds: p.contactIds, booking: [] as string[], v: null } : null;
    }
    const festivalId = target.kind === "edition" ? b.allEditions.find((e) => e.id === target.id)?.festivalId : target.id;
    const f = b.allFestivals.find((x) => x.id === festivalId);
    return f ? { kind: "festival" as const, id: f.id, name: f.name, contactIds: f.contactIds, booking: [] as string[], v: null } : null;
  }, [target?.kind, target?.id, b.venues, b.promoters, b.allFestivals, b.allEditions, act, actContactIds]); // eslint-disable-line react-hooks/exhaustive-deps

  const draft = useDraft(pitchId ? draftPath.newUnder("pitches", pitchId, "emails") : draftPath.newIn("emails"), BLANK,
    { title: (v) => `Email to ${place?.name ?? "a place"}${v.subject ? ` · ${v.subject}` : ""}` });
  const f = draft.value;
  const set = (p: Partial<Form>) => draft.setValue({ ...draft.value, ...p });

  // The venue pitches one email to a promoter covers (#82 S8): their rooms' contacts are offered too, after the promoter's own.
  const coveredVenues = useMemo(() => place?.kind !== "promoter" ? [] : [...(pitch ? [pitch] : []), ...covered]
    .filter((p) => p.target.kind === "venue").map((p) => b.venues.find((v) => v.id === p.target.id)).filter((v) => !!v),
  [place?.kind, pitch, covered, b.venues]); // eslint-disable-line react-hooks/exhaustive-deps
  const people = useMemo(() => {
    if (!place) return [] as Row<Contact>[];
    const find = (ids: readonly string[]) => ids.map((id) => b.contacts.find((c) => c.id === id)).filter((c): c is Row<Contact> => !!c && c.emails.length > 0);
    const mine = find(place.contactIds);
    if (place.kind === "venue") return roleFirst(mine, place.booking);
    // One address once: Z2's rooms all list bookingasst@z2ent.com (Jeff, 2026-11-22: "doesn't have the promoter contacts filled in").
    const seen = new Set(mine.flatMap((c) => c.emails[0]));
    const rooms = coveredVenues.flatMap((v) => roleFirst(find(v.contactIds), v.bookingContactIds))
      .filter((c) => !seen.has(c.emails[0]) && (seen.add(c.emails[0]), true));
    return [...mine, ...rooms];
  }, [place, b.contacts, coveredVenues]);
  const venueOf = (c: Row<Contact>) => place?.contactIds.includes(c.id) ? undefined : coveredVenues.find((v) => v.contactIds.includes(c.id))?.name;

  // The To row. Until the person changes it, it is the ?to= contact, else (new email) the first booking contact, else (a reply) whoever wrote last.
  const wanted = params.get("to");
  const defaultTo = useMemo(() => {
    const pick = people.find((c) => c.id === wanted) ?? (thread ? undefined : people[0]);
    if (pick) return [pick.emails[0]];
    if (thread) return thread.lastDirection === "received" ? [thread.lastFrom] : thread.participants.slice(0, 1);
    return [];
  }, [people, wanted, thread]);
  const to = f.to ?? defaultTo;
  const cc = f.cc;
  const subject = f.subject ?? (thread ? (/^re:/i.test(thread.subject) ? thread.subject : `Re: ${thread.subject}`) : "");

  const contactOf = (addr: string) => b.contacts.find((c) => c.emails.includes(addr));
  const labelOf = (addr: string) => contactOf(addr)?.name ?? addr;

  // Templates
  const kind: Kind = target?.kind ?? "venue";
  // An act only gets the generic templates (none of the templates' target kinds is "act").
  const templates = allTemplates.filter((t) => !t.targetKinds.length || (t.targetKinds as string[]).includes(kind) || (kind === "festival" && t.targetKinds.includes("edition")));
  const templateNames = templateLabels(templates);
  const chosen = templates.find((t) => t.id === f.tpl);
  const applied = useRef<{ subject: string; html: string } | null>(null);
  const dirty = (subject.trim() !== "" || htmlToText(f.html).trim() !== "") && (!applied.current || applied.current.subject !== subject || applied.current.html !== f.html);

  function context() {
    const contact = people.find((c) => c.emails.some((e) => to.includes(e))) ?? contactOf(to[0] ?? "") ?? people[0];
    const edition = target?.kind === "edition" ? b.allEditions.find((e) => e.id === target.id) : undefined;
    return buildTemplateContext({
      target: { kind: target?.kind ?? "venue", name: place?.name ?? "", city: place?.v?.address.city, festivalName: edition?.festivalName },
      contact, artist: artist ?? undefined, configurationName: artist?.configurations.find((c) => c.id === pitch?.pitchedAs)?.name,
      user: profile, stats: statsTemplateFields(snaps),
    });
  }
  function pick(id: string) {
    const t = templates.find((x) => x.id === id);
    if (!t) { set({ tpl: "" }); return; }
    // Replaces what's written, with an Undo toast that puts the words back (a local draft, so not a history run).
    const before = dirty ? { tpl: f.tpl, subject: f.subject, html: f.html } : null;
    const ctx = context();
    // A follow-up in the queue replies in its thread: the template fills the message, the subject stays "Re: …".
    const next = { subject: thread ? subject : fillTemplate(t.subject, ctx), html: t.html ? fillTemplateHtml(t.html, ctx) : textToHtml(fillTemplate(t.body, ctx)) };
    applied.current = next;
    set({ tpl: id, ...next });
    if (before) toast({ key: "email-template-swap", text: "Template applied. Your words were replaced", ms: UNDO_MS, onUndo: () => { applied.current = null; set(before); } });
  }

  // Recipients
  const [typed, setTyped] = useState({ to: "", cc: "" });
  const [typedError, setTypedError] = useState<{ field: "to" | "cc"; msg: string } | null>(null);
  function addTyped(field: "to" | "cc") {
    const raw = typed[field].trim().replace(/,$/, "").trim().toLowerCase();
    if (!raw) return;
    if (!emailSchema.safeParse(raw).success) { setTypedError({ field, msg: `"${raw}" doesn't look like an email address.` }); return; }
    // A duplicate stays in the box with a note, so it doesn't just vanish; the note clears once it's edited or the other copy is removed.
    if (to.includes(raw) || cc.includes(raw)) { setTypedError({ field, msg: `${raw} is already added${cc.includes(raw) && field === "to" ? " (in Cc)" : to.includes(raw) && field === "cc" ? " (in To)" : ""}.` }); return; }
    setTypedError(null);
    setTyped((t) => ({ ...t, [field]: "" }));
    set(field === "to" ? { to: [...to, raw] } : { cc: [...cc, raw] });
  }
  const removeAddr = (field: "to" | "cc", addr: string) => {
    setTypedError(null);
    set(field === "to" ? { to: to.filter((x) => x !== addr) } : { cc: cc.filter((x) => x !== addr) });
  };
  const addressInput = (field: "to" | "cc") => (
    <TextInput className="min-w-[12rem] flex-1 !border-0 !shadow-none" placeholder={field === "to" ? "Type a name or address…" : "Add a Cc…"} aria-label={field === "to" ? "Add a recipient" : "Add a Cc"}
      value={typed[field]} data-testid={`${field}-input`}
      onChange={(e) => { setTyped({ ...typed, [field]: e.target.value }); setTypedError(null); }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTyped(field); } }}
      onBlur={() => addTyped(field)} />
  );
  const chips = (field: "to" | "cc") => (field === "to" ? to : cc).map((a) => (
    <span key={a} className="chip w lg" data-testid={`${field}-chip-${a}`}>
      {contactOf(a) ? <>{labelOf(a)}<span className="ml-1 font-normal text-[var(--muted)]">&lt;{a}&gt;</span></> : a}
      <button type="button" aria-label={`Remove ${labelOf(a)}`} onClick={() => removeAddr(field, a)} data-testid={`${field}-remove-${a}`}><Icon name="close" size={16} /></button>
    </span>
  ));

  const togglePerson = (c: Row<Contact>) => {
    const on = c.emails.some((e) => to.includes(e));
    set({ to: on ? to.filter((e) => !c.emails.includes(e)) : [...to, c.emails[0]] });
  };

  // Unknown address prompt
  const [skipped, setSkipped] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState<"booking" | "dayOf" | "both">("booking");
  const unknown = place ? [...to, ...cc].find((a) => !contactOf(a) && !skipped.includes(a)) : undefined;
  useEffect(() => { setAdding(false); setNewName(unknown ? nameFromAddress(unknown) : ""); }, [unknown]);
  async function addContact() {
    if (!unknown || !place || !newName.trim()) return;
    const r = await call<{ id: string }>("contacts.create", { name: newName.trim(), emails: [unknown], attachTo: { kind: PLURAL[place.kind], id: place.id } });
    if (!r) return;
    if (place.kind === "venue") {
      const roles: ContactRole[] = newRole === "both" ? ["booking", "dayOf"] : [newRole];
      if (!(await call("contacts.setRoles", { contactId: r.id, venueId: place.id, roles }))) return;
    }
    setAdding(false);
  }

  // Message
  const sigHtml = signature.signatureHtml;
  const html = f.html + (sigHtml ? `<br>${sigHtml}` : "");
  const text = htmlToText(f.html).trim();
  const missing = unfilledFields(`${subject}\n${htmlToText(f.html)}`);
  const canMark = pitch?.status === "idea" || pitch?.status === "toPitch";
  const [markPitched, setMarkPitched] = useState(true);
  /** Saved as a Gmail draft: its link in Gmail ("" when Gmail gave none), where Schedule send is (Jeff, 2026-11-22). */
  const [drafted, setDrafted] = useState<string | null>(null);
  const sendId = useRef(newMutationId());

  const back = thread ? `/booking/email/${thread.id}` : pitchId ? `/booking/pitches/${pitchId}` : place ? hrefFor(place.kind, place.id) : "/booking";
  const backLabel = thread ? "Thread" : pitchId ? "Pitch" : place ? place.name : "Booking";
  const query = `target=${target ? `${target.kind}:${target.id}` : ""}${pitchId ? `&pitch=${pitchId}` : ""}`;

  const payload = () => ({
    target: target!, ...(pitchId ? { pitchId } : {}), ...(morePitches.length ? { pitchIds: morePitches } : {}), ...(thread ? { threadId: thread.threadId } : {}),
    to, ...(cc.length ? { cc } : {}), subject: subject.trim(), body: htmlToText(html).trim(), html,
  });
  const ready = draft.ready && !!target && !!place;
  const canSend = ready && !busy && to.length > 0 && !!subject.trim() && !!text && missing.length === 0;

  async function send() {
    await draft.settle();
    const r = await call<{ id: string }>("email.send", { ...payload(), ...(canMark ? { markPitched } : {}) }, { clientMutationId: sendId.current, clearDraft: draft.draftId });
    if (r?.id) { await draft.clear(); if (queue.length) nextInQueue(); else router.replace(`/booking/email/${r.id}`); } // replace: back from the thread skips this spent form
  }
  async function saveDraft() {
    setDrafted(null);
    const r = await call<{ gmailUrl?: string }>("email.draft", { ...payload(), ...(canMark ? { markPitched } : {}) });
    if (r) { setDrafted(r.gmailUrl ?? ""); await draft.clear(); }
  }
  async function cancel() {
    await draft.clear();
    router.push(back);
  }

  if (!target || (target.kind === "act" ? !actLoading && !place : b.venues.length + b.promoters.length + b.allFestivals.length > 0 && !place)) {
    return <EmptyState testid="compose-missing" title="Who is this email to?" body="Open a venue, promoter, festival or act and write from there." action={<ButtonLink href="/booking">Back to Booking</ButtonLink>} />;
  }
  const word = place?.kind === "festival" ? "festival" : place?.kind === "promoter" ? "promoter" : place?.kind === "act" ? "act" : "venue";
  const words = chosen ? fieldsInWords(chosen.subject, chosen.body) : "";

  return (
    <div className="show-page" data-testid="compose-page">
      <PageHeader title={thread ? "Reply" : "New email"} parents={parentsOf([...(place ? placeTrail(place.kind, place.id, place.name, pitchId ?? undefined, campaign) : []), ...(thread ? [{ label: "Email", href: `/booking/email/${thread.id}` }] : [])])}
        meta={thread ? <>Reply on {thread.subject} · from {artist?.bookingMail?.email ?? profile.email}</> : <>Starts a thread on {place?.name ?? "…"} · from {artist?.bookingMail?.email ?? profile.email}</>}
        primary={place?.kind === "act" ? undefined : <ButtonLink href={`/booking/email/search?${query}`} variant="secondary" testid="reply-instead">Reply to one they sent instead</ButtonLink>} />
      {queue.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-control bg-[var(--strong)] px-3 py-2 text-[var(--on-strong)]" data-testid="email-queue">
          <b className="mr-auto" data-testid="email-queue-step">{thread ? "Follow-up" : "Email"} {at + 1} of {queue.length}{place ? ` · ${place.name}` : ""}</b>
          <button type="button" className="btn" onClick={nextInQueue} data-testid="email-queue-skip">{at + 1 < queue.length ? "Skip" : "Skip, done"}</button>
          <Link href={queueBack} className="btn" data-testid="email-queue-stop">Stop</Link>
        </div>
      )}
      <ErrorBox error={error} />

      <section className="card">
        {people.length > 0 && (
          <div className="grid gap-2" data-testid="compose-contacts">
            <span className="lbl">Contacts here</span>
            <div className="flex flex-wrap gap-2">
              {people.map((c) => (
                <PickChip key={c.id} on={c.emails.some((e) => to.includes(e))} onToggle={() => togglePerson(c)} testid={`contact-pick-${c.name}`}>
                  {c.name}
                  <span className="font-normal opacity-75" data-testid={`contact-pick-email-${c.name}`}>{c.emails[0]}</span>
                  {venueOf(c) && <span className="chip" data-testid={`contact-pick-venue-${c.name}`}>{venueOf(c)}</span>}
                  {place?.v && rolesOf(place.v, c.id).map((r) => <span key={r} className="chip a" data-testid={`contact-pick-role-${r}`}>{ROLE_LABEL[r]}</span>)}
                </PickChip>
              ))}
            </div>
          </div>
        )}

        <div className="grid gap-2">
          <span className="lbl">To</span>
          <div className="input flex flex-wrap items-center gap-2" data-testid="to-row">
            {chips("to")}
            {addressInput("to")}
            {!f.ccOpen && <button type="button" className="btn sm ghost" onClick={() => set({ ccOpen: true })} data-testid="cc-toggle">Cc</button>}
          </div>
          {typedError?.field === "to" && <span className="s" role="alert" data-testid="to-error">{typedError.msg}</span>}
        </div>
        {f.ccOpen && (
          <div className="grid gap-2">
            <span className="lbl">Cc</span>
            <div className="input flex flex-wrap items-center gap-2" data-testid="cc-row">{chips("cc")}{addressInput("cc")}</div>
            {typedError?.field === "cc" && <span className="s" role="alert" data-testid="cc-error">{typedError.msg}</span>}
          </div>
        )}

        {unknown && (
          <div className="d-warn" role="group" aria-label="Add this person as a contact" data-testid="add-contact-prompt">
            <div className="grid min-w-0 flex-1 gap-2">
              <span><b>{unknown}</b> isn&apos;t a contact yet. Add this person as a contact on {place?.name}?</span>
              {adding ? (
                <div className="grid gap-2" data-testid="add-contact-form">
                  <label className="grid gap-1"><span className="lbl">Name</span>
                    <TextInput value={newName} onChange={(e) => setNewName(e.target.value)} data-testid="add-contact-name" /></label>
                  {place?.kind === "venue" && (
                    <label className="grid gap-1"><span className="lbl">Role</span>
                      <Select<"booking" | "dayOf" | "both"> testid="add-contact-role" label="Role" value={newRole} onChange={setNewRole}
                        options={[["booking", "Booking"], ["dayOf", "Day-of"], ["both", "Booking and day-of"]]} /></label>
                  )}
                  <label className="grid gap-1"><span className="lbl">Email</span>
                    <TextInput value={unknown} readOnly data-testid="add-contact-email" /></label>
                  <div className="flex gap-2">
                    <button type="button" className="btn acc" disabled={busy || !newName.trim()} onClick={() => void addContact()} data-testid="add-contact-save">Add</button>
                    <button type="button" className="btn ghost" onClick={() => setAdding(false)} data-testid="add-contact-cancel">Cancel</button>
                  </div>
                </div>
              ) : (
                <div className="flex gap-2">
                  <button type="button" className="btn acc sm" onClick={() => setAdding(true)} data-testid="add-contact-open">Add as contact</button>
                  <button type="button" className="btn ghost sm" onClick={() => setSkipped([...skipped, unknown])} data-testid="add-contact-skip">Not now</button>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="grid gap-2">
          <span className="lbl">From</span>
          <span className="text-sm" data-testid="email-from">{profile.name} <span className="s">&lt;{profile.email}&gt;</span></span>
        </div>

        <label className="grid gap-2">
          <span className="lbl">Subject</span>
          <TextInput value={subject} onChange={(e) => set({ subject: e.target.value })} data-testid="email-subject" disabled={!draft.ready} />
        </label>

        {(!thread || queue.length > 0) && (
          <div className="grid gap-2">
            <span className="lbl">Start from a template</span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Select testid="template" label="Start from a template" value={f.tpl} placeholder="No template" onChange={pick} options={templates.map((t) => [t.id, templateNames.get(t.id) ?? t.name] as [string, string])} />
              {words && <span className="s" data-testid="template-fills">Fills in {words}</span>}
            </div>
            {templates.length === 0 && <span className="s">No templates yet. <Link href="/booking/templates" className="underline">Add one</Link>.</span>}
          </div>
        )}

        <div className="grid gap-2">
          <span className="lbl">Message</span>
          {draft.ready
            ? <RichTextEditor value={f.html} onChange={(h) => set({ html: h })} placeholder="Write your message…" testid="email-body" />
            : <div className="input" aria-busy>Loading…</div>}
          <SignatureBlock signature={signature} />
        </div>
        {missing.length > 0 && <div className="note s" data-testid="email-missing">Still to fill in: {missing.map((m) => `{{${m}}}`).join(", ")}</div>}

        {place?.kind === "promoter" && <PromoterShowTouches pitchIds={[...(pitch ? [pitch.id] : []), ...covered.map((p) => p.id)]} onInsert={(h) => set({ html: `${f.html}${h}` })} />}
        {place?.kind === "venue" && pitch && <PersonalTouches venueId={place.id} venueName={place.name} pitchId={pitch.id} onInsert={(t) => set({ html: `${f.html}<p>${escapeHtml(t)}</p>` })} />}
        {covered.length > 0 && <div className="note s" data-testid="email-covers">This email covers {[...(pitch ? [pitch] : []), ...covered].map((p) => p.target.name).join(", ")}: it is logged on each of their pitches.</div>}
        <div className="note s" data-testid="email-note">
          {artist?.bookingMail ? <>Sends from the booking mailbox ({artist.bookingMail.email}), so it shows in Sent there too.</> : <>Sends from your Gmail, so it shows in Sent there too. To send every admin&apos;s booking email from one address, its owner turns it on in <Link href="/admin/google" className="underline" data-testid="booking-mail-settings">Settings › Google</Link> (Use my Gmail).</>} {thread ? "The reply stays on the thread." : `The thread lands on this ${word}${pitchId ? " and on the pitch" : ""}`}, and replies come back here.
        </div>

        {drafted !== null && (
          <div className="d-warn" role="status" data-testid="email-drafted">
            <div className="grid min-w-0 flex-1 gap-1">
              <b>Draft saved in Gmail.</b>
              <span className="s">To send it later, open it in Gmail and use Schedule send. {pitchId ? "Roadie logs it on the pitch once Gmail sends it, with the time it went." : ""}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {drafted && <a href={drafted} target="_blank" rel="noreferrer" className="btn acc" data-testid="email-drafted-open">Open in Gmail</a>}
              <button type="button" className="btn ghost" onClick={() => (queue.length ? nextInQueue() : router.push(back))} data-testid="email-drafted-done">{queue.length ? "Next" : "Done"}</button>
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid gap-1">
            {canMark && (
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={markPitched} onChange={(e) => setMarkPitched(e.target.checked)} data-testid="mark-pitched" />Move pitch to Pitched</label>
            )}
            <DraftNote restoredAt={draft.restoredAt} status={draft.status} onStartOver={() => void draft.clear({ reset: true })} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn ghost" onClick={() => void cancel()} data-testid="email-cancel">Cancel</button>
            <button type="button" className="btn ghost" disabled={!canSend} onClick={() => void saveDraft()} data-testid="email-draft" title="Save it in Gmail's Drafts, to send from there or schedule with Schedule send">Save draft in Gmail</button>
            <button type="button" className="btn acc" disabled={!canSend} onClick={() => void send()} data-testid="email-send">Send</button>
          </div>
        </div>
      </section>
    </div>
  );
}
