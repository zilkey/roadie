"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link, { useArtist } from "@/lib/artist";
import { useCollection } from "@/lib/firestore-hooks";
import { ErrorBox, useCommand } from "@/components/ui";
import { useBooking } from "@/components/booking/common";
import { AUTO_CHECK_MS, agoText } from "@/lib/email-text";
import { hasNewReply, type EmailThread } from "@/schema";
import { gmailDraftLink } from "@/lib/email-compose";

type Stamp = { toMillis(): number };
const ms = (t?: unknown) => (t as Stamp | undefined)?.toMillis?.() ?? 0;
/** When Roadie last read the thread from Gmail. */
const checkedAt = (t: EmailThread) => ms(t.syncedAt) || ms((t as unknown as { updatedAt?: unknown }).updatedAt);
const short = (iso: string, zone: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: zone });

/**
 * The Email card on a pitch: the Gmail threads of the pitch's place (venue, promoter or festival), newest first. Threads
 * belong to the place, so they stay when the pitch closes; one taken off this pitch (a bounce) is left out. New email opens the
 * compose page for this pitch. Emails saved as Gmail drafts and not sent yet are listed above the threads, each with Open in Gmail
 * (Schedule send is there); opening the pitch asks Gmail about them once (email.checkDrafts), so one Gmail sent shows as sent.
 *
 * An act's page shows the same card with no pitch (acts have none): every thread with the act's team, Search Gmail and New email
 * for the act itself. Drafts are kept on pitches, so it lists none.
 */
export function EmailCard({ target, pitchId }: { target: { kind: "venue" | "promoter" | "edition" | "act"; id: string }; pitchId?: string }) {
  const { artistId, timeZone: zone } = useArtist();
  const b = useBooking();
  const { call, error, busy } = useCommand();
  const [result, setResult] = useState<string | null>(null);

  // A thread belongs to the place: an edition's threads are on its festival.
  const place = useMemo(() => {
    if (target.kind !== "edition") return { kind: target.kind, id: target.id };
    const e = b.editions.find((x) => x.id === target.id);
    return e ? { kind: "festival" as const, id: e.festivalId } : null;
  }, [target.kind, target.id, b.editions]);
  const { rows } = useCollection<EmailThread>("emailThreads", { where: [["artistId", "==", artistId], ["target.id", "==", place?.id ?? ""]], skip: !place });
  const threads = useMemo(() => (rows ?? []).filter((t) => t.target.kind === place?.kind && !(pitchId && t.removedPitchIds?.includes(pitchId))).sort((x, y) => y.lastDate.localeCompare(x.lastDate)), [rows, place?.kind, pitchId]);

  const newest = threads.reduce((m, t) => Math.max(m, checkedAt(t)), 0);
  const word = place?.kind === "festival" ? "festival" : place?.kind === "promoter" ? "promoter" : place?.kind === "act" ? "act" : "venue";

  async function check(quiet = false) {
    if (!place) return;
    const r = await call<{ added: number }>("email.sync", { target: { kind: place.kind, id: place.id } });
    if (r && !quiet) setResult(r.added ? `${r.added} new repl${r.added === 1 ? "y" : "ies"}` : "No new replies");
  }

  const drafts = (pitchId ? b.pitches.find((p) => p.id === pitchId)?.gmailDrafts : undefined) ?? [];
  // On opening the pitch: any Gmail drafts kept on it, sent since? Once, no polling.
  const draftsChecked = useRef(false);
  const { call: checkDrafts } = useCommand(); // quiet, like the reply check
  useEffect(() => {
    if (draftsChecked.current || !drafts.length || !pitchId) return;
    draftsChecked.current = true;
    void checkDrafts("email.checkDrafts", { pitchIds: [pitchId] });
  }, [drafts.length, pitchId]); // eslint-disable-line react-hooks/exhaustive-deps

  // On opening the pitch: read the threads again if they were last read a while ago. Once, no polling.
  const auto = useRef(false);
  useEffect(() => {
    if (auto.current || rows === null || !place || !threads.length) return;
    auto.current = true;
    if (Date.now() - newest > AUTO_CHECK_MS) void check(true);
  }, [rows, place, threads.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const nameOf = (addr: string) => b.contacts.find((c) => c.emails.includes(addr))?.name ?? addr;

  return (
    <section className="card" data-testid={pitchId ? "pitch-email-card" : "email-card"}>
      <div className="card-head">
        <h2>Email · {threads.length} thread{threads.length === 1 ? "" : "s"}</h2>
        <div className="flex items-center gap-2">
          <Link href={`/booking/email/search?target=${target.kind}:${target.id}${pitchId ? `&pitch=${pitchId}` : ""}`} className="btn sm" data-testid="search-gmail">Search Gmail</Link>
          <Link href={`/booking/email/new?target=${target.kind}:${target.id}${pitchId ? `&pitch=${pitchId}` : ""}`} className="btn acc" data-testid="email-new">New email</Link>
        </div>
      </div>
      <ErrorBox error={error} />
      {drafts.length > 0 && (
        <div className="grid gap-1" data-testid="email-drafts">
          {drafts.map((d) => (
            <div key={d.draftId || d.messageId} className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed p-3" style={{ borderColor: "var(--line)" }} data-testid={`email-draft-${d.draftId || d.messageId}`}>
              <span className={d.scheduled ? "chip a" : "chip"} data-testid={`email-draft-state-${d.draftId || d.messageId}`}>{d.scheduled ? "Scheduled in Gmail" : "Draft in Gmail"}</span>
              <span className="grid min-w-0 flex-1"><b className="truncate">{d.subject || "(no subject)"}</b><span className="s truncate">To {d.to}</span></span>
              <a href={gmailDraftLink(d)} target="_blank" rel="noreferrer" className="btn sm" data-testid={`email-draft-open-${d.draftId || d.messageId}`}>Open in Gmail</a>
            </div>
          ))}
        </div>
      )}
      {rows !== null && threads.length === 0 && drafts.length === 0 && <div className="empty" data-testid="email-empty"><span>No threads yet. Send one from here, or link one from Gmail.</span></div>}
      {threads.length > 0 && (
        <div className="grid gap-1" data-testid="email-threads">
          {threads.map((t) => {
            const who = t.participants[0] ?? t.lastFrom;
            const isNew = hasNewReply(t);
            return (
              <Link key={t.id} href={`/booking/email/${t.id}`} className="flex items-start gap-3 rounded-xl border p-3" style={{ borderColor: "var(--line)" }} data-testid={`thread-${t.id}`}>
                <span className="avatar" aria-hidden>{nameOf(who).charAt(0).toUpperCase()}</span>
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <b className="truncate">{t.subject || "(no subject)"}</b>
                    <span className="chip m" data-testid={`thread-count-${t.id}`}>{t.messageCount}</span>
                    {isNew && <span className="chip a" data-testid={`thread-new-${t.id}`}>New reply</span>}
                  </span>
                  <span className="s truncate">{t.participants.map(nameOf).join(", ")}</span>
                  <span className="line-clamp-2 text-sm">{t.snippet}</span>
                </span>
                <span className="s shrink-0">{short(t.lastDate, zone)}</span>
              </Link>
            );
          })}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="s">{pitchId ? `Threads belong to the ${word}, so they stay when this pitch closes.` : `Every thread with this ${word}'s team is kept here.`} New replies show up on their own.</span>
        <span className="flex items-center gap-2 s">
          <span data-testid="checked">Checked {newest ? agoText(newest) : "never"}</span> ·
          <button type="button" className="btn sm ghost" onClick={() => void check()} disabled={busy || !place} data-testid="check-replies">Check now</button>
          {result && <span data-testid="replies-result">{result}</span>}
        </span>
      </div>
    </section>
  );
}
