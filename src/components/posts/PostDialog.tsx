"use client";
import { useEffect, useState } from "react";
import Link, { useZone } from "@/lib/artist";
import { Dialog, ErrorBox, useCommand, TextInput } from "@/components/ui";
import { runCommand } from "@/lib/commands";
import { celebratePost } from "@/components/Celebrate";
import { dateInZone, dateTimeInZone, fmtInstant } from "@/lib/timezone";
import { addDays } from "@/lib/pickShow";
import type { MetaStatus } from "@/components/posts/MetaCard";
import type { PostMedia, TiktokPost } from "@/schema/posts";
import { isVideo, videoProblem } from "@/lib/photos";
import { andList, cantTake, PLATFORM_LABEL, PLATFORMS, type Platform } from "@/lib/platforms";
import { InstagramHow, TiktokHow, TIKTOK_START, tiktokReady, type Mode, type TiktokDraft } from "@/components/posts/HowItGoes";
import { WhereItWent, type Outcome } from "@/components/posts/WhereItWent";

interface Published { status: "posted" | "failed"; permalink?: string | null; error?: string; driveTidy?: { error: string }; results?: Outcome[] }
interface Scheduled { status: "scheduled"; scheduledAt: string }

/** Where Later starts: the post's scheduled time, else tomorrow at 6pm (band time). */
const startAt = (zone: string, scheduledAt?: string) => {
  if (scheduledAt) { const [date, time] = dateTimeInZone(zone, new Date(scheduledAt)).split(" "); return { date, time }; }
  return { date: addDays(dateInZone(zone), 1), time: "18:00" };
};

/**
 * Post it (the canvas's *Post it* board): the Instagram account it goes to (as one photo, a Reel or a carousel), a warning
 * when a photo has no alt text, a video outside Instagram's limits, what happens in Drive, and an explicit Post now (posts.publish). Off, with the connect or sign-in message, while Instagram isn't
 * connected or needs a new sign-in. Then *After posting*: the Instagram link and the folder's new name. `before` runs first
 * (the editor flushes its autosave). A successful post gets the confetti. *Later* schedules it instead (posts.schedule): a date
 * and time in the band's time zone, and it posts by itself then; a scheduled post opens on Later, at its time.
 * With Facebook, YouTube or TikTok connected too, *Post to* is a tick for each account: all that can take the post, unless the post
 * already says. Ones it's already on are shown as done and left alone. Instagram and TikTok each go directly or to a person to
 * finish in the app (HowItGoes); the choice is kept on the post just before it goes out.
 */
export function PostDialog({ open, onClose, post, before, accounts, people }: {
  open: boolean; onClose(): void; before(): Promise<void>;
  post: { id: string; title?: string; media: PostMedia[]; scheduledAt?: string; caption?: string; targets?: Platform[]; on?: Platform[]; modes?: { instagram?: Mode; tiktok?: Mode }; tiktokPost?: TiktokPost; finisher?: string };
  people: { finishers: { uid: string; name: string }[]; me?: string };
  accounts: { platform: Platform; name: string }[];
}) {
  const zone = useZone();
  const [status, setStatus] = useState<MetaStatus | null>(null);
  const [done, setDone] = useState<(Published & { folder: string }) | null>(null);
  const [scheduled, setScheduled] = useState<string | null>(null);
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState(() => startAt(zone, post.scheduledAt));
  const [picked, setPicked] = useState<Platform[] | null>(null);
  const [ig, setIg] = useState<Mode>("direct");
  const [tt, setTt] = useState<Mode>("notify");
  const [ttPost, setTtPost] = useState<TiktokDraft>(TIKTOK_START);
  const [commercial, setCommercial] = useState(false);
  const [who, setWho] = useState<string | undefined>(undefined);
  const { call, error, busy, setError } = useCommand();
  // As the post says when the dialog opens; the person's picks after that.
  const { modes, tiktokPost, finisher } = post;
  useEffect(() => {
    if (!open) return;
    setIg(modes?.instagram ?? "direct"); setTt(modes?.tiktok ?? "notify"); setTtPost(tiktokPost ?? TIKTOK_START); setCommercial(!!(tiktokPost?.ownBrand || tiktokPost?.paidPartnership)); setWho(finisher);
    // Only on opening: the post's own updates while it's open don't undo a pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (!open) return;
    setDone(null); setScheduled(null); setError(null); setStatus(null); setPicked(null);
    setLater(!!post.scheduledAt); setWhen(startAt(zone, post.scheduledAt));
    runCommand<MetaStatus>("meta.status", {}).then(setStatus, (e: Error) => setError(e.message));
    // Only on opening: the post's new scheduledAt can arrive after posts.schedule answers, and must not clear "Scheduled".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const n = post.media.length;
  const title = post.title ?? "Post";
  const photos = post.media.filter((m) => !isVideo(m.mimeType)), videos = n - photos.length;
  const p = photos.length, noAlt = photos.filter((m) => !m.alt).length;
  const problems = post.media.map((m) => (isVideo(m.mimeType) ? videoProblem(m, n > 1) : null)).filter((x): x is string => !!x);
  const what = n === 1 ? (videos ? "A Reel" : "One photo")
    : !videos ? `A carousel of ${n} photos`
    : `A carousel of ${n}: ${p ? `${p} ${p === 1 ? "photo" : "photos"}, ` : ""}${videos} ${videos === 1 ? "video" : "videos"}`;
  const connected = status?.connection;
  const igWorks = !!connected && !(status?.check && !status.check.working);
  // Just Instagram (or nothing) connected: one sentence says it all. Otherwise a tick for each account.
  const many = accounts.some((a) => a.platform !== "instagram");
  const on = post.on ?? [];
  const why = (p: Platform) => (p === "instagram" ? problems[0] ?? null : cantTake(p, post.media)) ?? (p === "instagram" && status && !igWorks ? "Needs signing in again in Settings › Integrations" : null);
  const can = accounts.map((a) => a.platform).filter((p) => !on.includes(p) && !why(p));
  const targets: Platform[] = many ? can.filter((p) => (picked ?? post.targets ?? can).includes(p)) : ["instagram"];
  const toggle = (p: Platform) => setPicked(targets.includes(p) ? targets.filter((x) => x !== p) : [...targets, p]);
  const uid = [who, people.me, people.finishers[0]?.uid].find((u) => u && people.finishers.some((f) => f.uid === u));
  const toTiktok = targets.includes("tiktok"), toInstagram = targets.includes("instagram") && !on.includes("instagram");
  const working = (many ? !!status && targets.length > 0 : igWorks) && !(toTiktok && tt === "direct" && !tiktokReady(ttPost, commercial)) && !(toInstagram && ig === "notify" && !uid);
  const reel = n === 1 && videos === 1;
  const igHow = <InstagramHow mode={ig} onMode={setIg} finisher={uid} onFinisher={setWho} finishers={people.finishers} reel={reel} disabled={busy} />;
  const blocked = many ? false : problems.length > 0;
  const sendTo = many ? { targets: PLATFORMS.filter((p) => targets.includes(p) || on.includes(p)) } : {};

  /** How it goes to Instagram and TikTok, kept on the post (only when it says something else now). */
  async function keep(): Promise<boolean> {
    await before();
    const patch = {
      ...(ig !== (modes?.instagram ?? "direct") || tt !== (modes?.tiktok ?? "notify") ? { modes: { instagram: ig, tiktok: tt } } : {}),
      ...(toInstagram && ig === "notify" && uid !== finisher ? { finisher: uid } : {}),
      ...(toTiktok && tt === "direct" ? { tiktokPost: ttPost } : {}),
    };
    return !Object.keys(patch).length || !!(await call("posts.updateDraft", { id: post.id, patch }));
  }

  async function go() {
    if (!(await keep())) return;
    const r = await call<Published>("posts.publish", { id: post.id, ...sendTo });
    if (r?.status === "failed") {
      const went = (r.results ?? []).filter((x) => x.state === "posted").map((x) => PLATFORM_LABEL[x.platform]);
      setError(`${went.length ? `It's on ${andList(went)}. ` : ""}Didn't post${went.length ? " everywhere" : ""}: ${r.error ?? "Instagram didn't say why."}`);
      return;
    }
    if (r) { setDone({ ...r, folder: `${dateInZone(zone)} - ${title}` }); celebratePost(title); }
  }

  async function schedule() {
    if (!(await keep())) return;
    const r = await call<Scheduled>("posts.schedule", { id: post.id, at: `${when.date} ${when.time}`, ...sendTo });
    if (r) setScheduled(r.scheduledAt);
  }

  return (
    <Dialog open={open} onClose={onClose} title={done ? "Posted" : scheduled ? "Scheduled" : "Post it"} testid="post-dialog">
      {scheduled ? (
        <div className="grid gap-3" data-testid="post-scheduled">
          <p className="m-0">It posts to {andList(targets.map((p) => PLATFORM_LABEL[p]))} by itself on <b data-testid="post-scheduled-at">{fmtInstant(scheduled, zone, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</b>. You can keep editing it until then.</p>
          <p className="s m-0">If it can&apos;t post then, you&apos;ll get an email and it shows as Didn&apos;t post on Posts.</p>
          <div className="flex justify-end"><Link href="/posts" className="btn" data-testid="post-scheduled-close">Back to Posts</Link></div>
        </div>
      ) : done ? (
        <div className="grid gap-3" data-testid="post-done">
          {done.results ? <WhereItWent results={done.results} caption={post.caption ?? ""} video={videos > 0} /> : done.permalink
            ? <p className="m-0"><a href={done.permalink} target="_blank" rel="noreferrer" className="underline" data-testid="post-done-permalink">View on Instagram ›</a></p>
            : <p className="m-0">It&apos;s on Instagram.</p>}
          {done.driveTidy
            ? <p className="err m-0" data-testid="post-done-tidy">Drive wasn&apos;t tidied: {done.driveTidy.error}. Use Finish tidying Drive on Posts.</p>
            : <p className="m-0" data-testid="post-done-folder">In Drive, its folder is now <b>Posts/{done.folder}</b>.</p>}
          <div className="flex justify-end"><Link href="/posts" className="btn" data-testid="post-done-close">Back to Posts</Link></div>
        </div>
      ) : (
        <div className="grid gap-3">
          {many ? (
            <fieldset className="m-0 grid gap-2 border-0 p-0" data-testid="post-to">
              <legend className="mb-1 p-0 font-semibold">Post to</legend>
              {accounts.map((a) => {
                const gone = on.includes(a.platform), not = gone ? null : why(a.platform);
                return (
                  <div key={a.platform} className="grid gap-1.5">
                  <label className="flex items-start gap-2">
                    <input type="checkbox" className="mt-1 h-4 w-4" checked={gone || targets.includes(a.platform)} disabled={busy || gone || !!not} onChange={() => toggle(a.platform)} data-testid={`post-to-${a.platform}`} />
                    <span><b>{PLATFORM_LABEL[a.platform]}</b> · {a.name}
                      {(gone || not) && <span className="s block" data-testid={`post-to-${a.platform}-note`}>{gone ? "Already there" : not}</span>}</span>
                  </label>
                  {!gone && targets.includes(a.platform) && (a.platform === "instagram" || a.platform === "tiktok") && (
                    <div className="pl-6">{a.platform === "instagram" ? igHow
                      : <TiktokHow mode={tt} onMode={setTt} value={ttPost} onChange={setTtPost} commercial={commercial} onCommercial={setCommercial} video={videos > 0} disabled={busy} />}</div>
                  )}
                  </div>
                );
              })}
            </fieldset>
          ) : !status ? (!error && <p className="s m-0">Checking Instagram…</p>) : !connected ? (
            <p className="m-0" data-testid="post-not-connected">Instagram isn&apos;t connected. <Link href="/admin/mcp" className="underline">Connect it in Settings › Integrations</Link>.</p>
          ) : !igWorks ? (
            <p className="err m-0" data-testid="post-sign-in-again">Sign in again: {status.check && !status.check.working ? status.check.reason : ""} <Link href="/admin/mcp" className="underline">Connect again in Settings › Integrations</Link>.</p>
          ) : (
            <p className="m-0" data-testid="post-account">{what} goes to <b>@{connected.instagram.username}</b> {later ? "at the time below" : "now"}.</p>
          )}
          {!many && igWorks && igHow}
          <div className="flex gap-2" role="group" aria-label="When">
            <button type="button" className={`btn sm ${later ? "ghost" : ""}`} aria-pressed={!later} onClick={() => setLater(false)} data-testid="post-when-now">Now</button>
            <button type="button" className={`btn sm ${later ? "" : "ghost"}`} aria-pressed={later} onClick={() => setLater(true)} data-testid="post-when-later">Later</button>
          </div>
          {later && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid gap-1"><span className="s">Date</span>
                <TextInput type="date"  value={when.date} min={dateInZone(zone)} onChange={(e) => setWhen({ ...when, date: e.target.value })} data-testid="post-schedule-date" /></label>
              <label className="grid gap-1"><span className="s">Time</span>
                <TextInput type="time"  value={when.time} onChange={(e) => setWhen({ ...when, time: e.target.value })} data-testid="post-schedule-time" /></label>
            </div>
          )}
          {!many && problems.map((p) => <p key={p} className="err m-0" data-testid="post-video-problem">{p}</p>)}
          {videos > 0 && !later && <p className="s m-0" data-testid="post-video-note">{many ? "It takes" : "Instagram takes"} a little while to process a video; Posting… can take up to a minute.</p>}
          {noAlt > 0 && (
            <p className="s m-0" data-testid="post-no-alt">
              {noAlt === p ? (p === 1 ? "The photo has no alt text." : "None of the photos have alt text.") : `${noAlt} of the ${p} photos have no alt text.`}{" "}
              People using screen readers won&apos;t know what&apos;s in {noAlt === 1 ? "it" : "them"}.
            </p>
          )}
          <p className="s m-0" data-testid="post-drive-note">
            In Drive, <b>Posts/DRAFT - {title}</b> becomes <b>Posts/{later ? when.date || dateInZone(zone) : dateInZone(zone)} - {title}</b>{later ? " once it posts" : ""}. If {many ? "any of them" : "Instagram"} refuses it, nothing in Drive changes.
          </p>
          <ErrorBox error={error} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn ghost" onClick={onClose} disabled={busy} data-testid="post-cancel">Cancel</button>
            {later ? (
              <button type="button" className="btn" disabled={busy || !working || blocked || !when.date || !when.time} onClick={() => void schedule()} data-testid="post-schedule">
                {busy ? "Scheduling…" : post.scheduledAt ? "Change time" : "Schedule"}
              </button>
            ) : (
              <button type="button" className="btn" disabled={busy || !working || blocked} onClick={() => void go()} data-testid="post-now">
                {busy ? "Posting…" : "Post now"}
              </button>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}
