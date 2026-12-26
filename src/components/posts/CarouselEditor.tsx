"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link, { useArtistRouter as useRouter, useZone } from "@/lib/artist";
import { fmtInstant } from "@/lib/timezone";
import { Button, ButtonLink, ConfirmDialog, ErrorBox, PageHeader, StatusBadge, useCommand, TextArea, TextInput } from "@/components/ui";
import { SaveStatus } from "@/components/SaveStatus";
import { toast } from "@/components/Toasts";
import { useAutosave } from "@/lib/autosave";
import { useDragReorder } from "@/lib/drag-reorder";
import { runCommand } from "@/lib/commands";
import { CAPTION_MAX, HASHTAG_MAX, fmtDuration, hashtagCount, isVideo, videoProblem } from "@/lib/photos";
import type { Post, PostMedia } from "@/schema/posts";
import { andList, cantTake, PLATFORM_LABEL, PLATFORMS, type Platform } from "@/lib/platforms";
import { FinishIt } from "@/components/posts/FinishIt";
import { WhereItWent, type Outcome } from "@/components/posts/WhereItWent";
import { PostDialog } from "@/components/posts/PostDialog";
import { PhotoViewer, ViewButton } from "@/components/posts/PhotoViewer";
import { Icon } from "@/components/ui/icons";

type Focus = { x: number; y: number };
interface PhotoState { thumb1080: string; missing: boolean; trashed: boolean }
const CENTER: Focus = { x: 0.5, y: 0.5 };
const label = (m: Pick<PostMedia, "name">) => (m.name ?? "This photo").replace(/\.[^.]+$/, "");
const clamp = (n: number) => Math.min(1, Math.max(0, n));

/**
 * The carousel editor (the canvas's *Edit the carousel* board). `post` is the live doc; posts.get adds each photo's 1080
 * preview and whether it's still in Drive. Caption, aspect, order, alt text and crop autosave through posts.updateDraft
 * (Firestore only, so each has its Undo toast); the pencil renames the draft and its folder (posts.rename); × and Remove take
 * a photo out (posts.removeFromDraft); Delete draft puts every photo back (posts.deleteDraft). Those three change Drive and
 * have no Undo. A posted post, or one being posted, is read-only. A video has no crop or alt text: it posts as it is, as a
 * Reel when it's alone, and the editor says when it's outside Instagram's limits.
 */
export function CarouselEditor({ post }: { post: Post & { id: string; rev?: number } }) {
  const router = useRouter();
  const zone = useZone();
  const id = post.id;
  const readOnly = post.status === "posted" || post.status === "publishing";
  const drive = useCommand();
  const [photos, setPhotos] = useState<Record<string, PhotoState>>({});
  const [local, setLocal] = useState<PostMedia[] | null>(null);
  const [aspect, setAspect] = useState<"4:5" | "1:1" | null>(null);
  const [at, setAt] = useState(0);
  const [captions, setCaptions] = useState<Post["captions"] | null>(null);
  const [accounts, setAccounts] = useState<{ platform: Platform; name: string }[]>([]);
  const [people, setPeople] = useState<{ finishers: { uid: string; name: string }[]; me?: string }>({ finishers: [] });
  useEffect(() => { runCommand<{ accounts: typeof accounts; finishers: { uid: string; name: string }[]; me: string }>("posts.accounts", {}).then((r) => { setAccounts(r.accounts); setPeople(r); }, () => undefined); }, []);
  const [naming, setNaming] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);

  const as = useAutosave({
    command: "posts.updateDraft", id, rev: post.rev, title: post.title ?? "Post",
    onRestore: (p) => {
      if (p.aspect === "4:5" || p.aspect === "1:1") setAspect(p.aspect);
      if (p.captions) setCaptions(p.captions as Post["captions"]);
    },
    onUseTheirs: () => { setLocal(null); setAspect(null); setCaptions(null); },
  });

  // What the live doc says, unless an edit of ours hasn't come back yet.
  const { isBusy, status } = as;
  useEffect(() => { if (!isBusy()) { setLocal(null); setAspect(null); setCaptions(null); } }, [post.rev, status, isBusy]);
  const media = local ?? post.media;
  const shape = aspect ?? post.aspect ?? "4:5";
  const ids = post.media.map((m) => m.driveFileId).join(",");

  const load = useCallback(() => {
    runCommand<{ photos: Record<string, PhotoState> }>("posts.get", { id }).then((r) => setPhotos(r.photos), () => undefined);
  }, [id]);
  useEffect(load, [load, ids]);
  useEffect(() => { if (at >= media.length) setAt(Math.max(0, media.length - 1)); }, [at, media.length]);

  /** The whole items map: autosave merges per top-level key, so a partial map would drop another photo's edit. */
  const items = (list: PostMedia[]) => Object.fromEntries(list.map((m) => [m.driveFileId, { ...(m.alt !== undefined ? { alt: m.alt } : { alt: "" }), ...(m.focus ? { focus: m.focus } : {}) }]));
  const edit = (list: PostMedia[], patch: Record<string, unknown>, now = false) => { setLocal(list); as.patch(patch, { now }); };
  const setItem = (i: number, change: Partial<PostMedia>, now = false) => {
    const next = media.map((m, j) => (j === i ? { ...m, ...change } : m));
    edit(next, { items: items(next) }, now);
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= media.length || from === to) return;
    const next = [...media];
    const [m] = next.splice(from, 1);
    next.splice(to, 0, m);
    edit(next, { order: next.map((x) => x.driveFileId) }, true);
    setAt(to);
  };
  const drag = useDragReorder(move);

  /** Drive changes wait for any pending autosave, so the edit and the move don't cross. */
  async function remove(m: PostMedia) {
    await as.flush();
    if (await drive.call("posts.removeFromDraft", { id, driveFileId: m.driveFileId })) setLocal(null);
  }
  async function rename(title: string) {
    setNaming(null);
    const t = title.trim();
    if (!t || t === post.title) return;
    await as.flush();
    await drive.call("posts.rename", { id, title: t });
  }
  async function tidy() {
    if (await drive.call("posts.tidy", { id })) toast({ key: `posts.tidy:${id}`, text: "Drive is tidied" });
  }
  const [deleting, setDeleting] = useState(false);
  async function deleteDraft() {
    setDeleting(false);
    await as.flush();
    const r = await drive.call<{ folderLeft: boolean; notMoved: string[]; message?: string }>("posts.deleteDraft", { id });
    if (!r) return;
    if (r.notMoved.length) { drive.setError(r.message ?? `Couldn't move ${r.notMoved.join(", ")} back`); return; }
    toast({ key: `posts.deleteDraft:${id}`, text: r.message ?? `Deleted ${post.title ?? "the draft"}; its photos are back in Socials` });
    router.push("/posts");
  }

  const caption = as.bind("caption", post.caption ?? "");
  const cur = media[at];
  // What the big viewer steps through: the post's photos and videos still in Drive, in order.
  const viewable = media.filter((m) => photos[m.driveFileId]?.thumb1080 && !photos[m.driveFileId].missing && !photos[m.driveFileId].trashed)
    .map((m) => ({ id: m.driveFileId, name: label(m), thumb: photos[m.driveFileId].thumb1080, video: isVideo(m.mimeType) }));
  const reel = media.length === 1 && isVideo(media[0].mimeType);
  const problems = Object.fromEntries(media.filter((m) => isVideo(m.mimeType)).map((m) => [m.driveFileId, videoProblem(m, media.length > 1)]));
  const tags = hashtagCount(caption.value);
  // The platforms besides Instagram: where this post is or could go, a caption of its own for each, and how it went.
  const caps = captions ?? post.captions ?? {};
  const others = accounts.map((a) => a.platform).filter((p): p is "facebook" | "youtube" | "tiktok" => p !== "instagram" && !cantTake(p, media));
  const captioned = others.filter((p) => !(p === "tiktok" && reel)); // TikTok takes no caption with a video
  const setCaption = (p: "facebook" | "youtube" | "tiktok", text: string | undefined) => { const next = { ...caps, [p]: text }; if (text === undefined) delete next[p]; setCaptions(next); as.patch({ captions: next }); };
  const on = PLATFORMS.filter((p) => (p === "instagram" ? !!post.instagram || post.instagramTry?.state === "posted" : post[p]?.state === "posted"));
  const went: Outcome[] = (post.targets ?? on).flatMap((platform): Outcome[] => {
    if (platform === "instagram" && post.instagram) return [{ platform, state: "posted", permalink: post.instagram.permalink }];
    const r = platform === "instagram" ? post.instagramTry : post[platform];
    return r ? [{ platform, state: r.state, permalink: r.permalink, error: r.error, ...(r.finish ? { finish: true as const } : {}) }] : [];
  });
  const elsewhere = went.some((w) => w.platform !== "instagram" || (w.state === "posted" && !post.instagram));
  const toFinish = (["instagram", "tiktok"] as const).filter((p) => (p === "instagram" ? post.instagramTry : post.tiktok)?.finish);

  return (
    <div className="grid gap-6 pb-12" data-testid="carousel-editor">
      <PageHeader label={post.title ?? "Untitled"} parents={[{ label: "Social media", href: "/posts" }]}
        title={naming !== null ? (
          <TextInput className="max-w-md font-extrabold" autoFocus maxLength={100} value={naming} aria-label="Post name"
            onChange={(e) => setNaming(e.target.value)} onBlur={() => void rename(naming)}
            onKeyDown={(e) => { if (e.key === "Enter") void rename(naming); if (e.key === "Escape") setNaming(null); }} data-testid="editor-title-input" />
        ) : (
          <>
            <span data-testid="editor-title">{post.title ?? "Untitled"}</span>
            {!readOnly && <button type="button" className="icon-btn ml-1 align-middle" aria-label="Rename" onClick={() => setNaming(post.title ?? "")} data-testid="editor-rename">
              <Icon name="edit" size={18} />
            </button>}
          </>
        )}
        status={<StatusBadge status={post.status === "failed" ? "declined" : post.status === "posted" ? "published" : post.status === "publishing" ? "scheduled" : post.status} testid="editor-status"
          label={post.status === "draft" ? "Draft" : post.status === "scheduled" ? "Scheduled" : post.status === "failed" ? "Didn't post" : post.status === "publishing" ? "Posting…" : "Posted"} />}
        primary={<>
          {!readOnly && <SaveStatus {...as.statusProps} />}
          <ButtonLink variant="primary" href="/posts" onClick={() => void as.flush()} testid="editor-done">Done</ButtonLink>
        </>} />
      <ConfirmDialog open={deleting} danger title={`Delete the draft ${post.title ?? ""}?`} confirmLabel="Delete draft" busy={drive.busy}
        body={<p>Everything in it goes back where it came from in Socials. The photos move in Drive, so Undo can&apos;t bring the draft back.</p>}
        onConfirm={() => void deleteDraft()} onCancel={() => setDeleting(false)} testid="editor-delete-confirm" />
      {post.status === "failed" && post.error && <p className="err m-0" data-testid="editor-failed">Didn&apos;t post: {post.error}</p>}
      {elsewhere && post.status !== "publishing" && <WhereItWent results={post.status === "failed" ? went : went.filter((w) => w.state === "posted")} caption={caps.tiktok ?? post.caption} video={reel} here />}
      {post.status !== "publishing" && toFinish.map((p) => <FinishIt key={p} id={id} platform={p} title={post.title ?? "Post"} caption={(p === "tiktok" ? caps.tiktok : undefined) ?? post.caption ?? ""} />)}
      {post.status === "failed" && on.length > 0 && (
        <p className="m-0" data-testid="editor-partly">
          It&apos;s on {andList(on.map((p) => PLATFORM_LABEL[p]))}. Post it again for the rest, or{" "}
          <button type="button" className="btn ghost sm" disabled={drive.busy} onClick={() => void drive.call("posts.skipFailed", { id })} data-testid="editor-skip">Leave out the rest</button>
        </p>
      )}
      {post.status === "scheduled" && post.scheduledAt && (
        <p className="m-0" data-testid="editor-scheduled">
          Posts by itself on <b>{fmtInstant(post.scheduledAt, zone, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</b>. Edits until then go out with it.{" "}
          <button type="button" className="btn ghost sm" disabled={drive.busy} onClick={() => void drive.call("posts.unschedule", { id })} data-testid="editor-unschedule">Unschedule</button>
        </p>
      )}
      {post.status === "posted" && !elsewhere && post.instagram?.permalink && (
        <p className="m-0"><a href={post.instagram.permalink} target="_blank" rel="noreferrer" className="underline" data-testid="editor-permalink">View on Instagram ›</a></p>
      )}
      {post.status === "posted" && post.driveTidy && (
        <p className="err m-0" data-testid="editor-tidy">
          Posted, but Drive wasn&apos;t tidied: {post.driveTidy.error}{" "}
          <button type="button" className="btn ghost sm" disabled={drive.busy} onClick={() => void tidy()} data-testid="editor-tidy-button">Finish tidying Drive</button>
        </p>
      )}
      <ErrorBox error={drive.error} />

      <div className="flex flex-wrap gap-6">
        <div className="grid min-w-0 flex-[0_1_22rem] content-start gap-3">
          {cur && (
            <div className="relative">
              {isVideo(cur.mimeType)
                ? <VideoFrame key={cur.driveFileId} src={photos[cur.driveFileId]?.thumb1080} shape={reel ? "9:16" : shape} durationMs={cur.durationMs} />
                : <CropFrame key={cur.driveFileId} src={photos[cur.driveFileId]?.thumb1080} shape={shape} focus={cur.focus ?? CENTER} readOnly={readOnly}
                  onMove={(f) => setLocal(media.map((m, j) => (j === at ? { ...m, focus: f } : m)))} onDone={(f) => setItem(at, { focus: f }, true)} />}
              {viewable.some((v) => v.id === cur.driveFileId) && (
                <ViewButton label={`See ${label(cur)} bigger`} onClick={() => setViewing(viewable.findIndex((v) => v.id === cur.driveFileId))}
                  className="absolute right-2 top-2" testid="editor-view" />
              )}
            </div>
          )}
          <PhotoViewer items={viewable} at={viewing} onAt={setViewing} />
          {reel ? (
            <p className="s m-0" data-testid="editor-reel">Posts as a Reel, as it is: a 9:16 video fills the screen.</p>
          ) : <div className="flex items-center gap-2" role="group" aria-label="Shape">
            {(["4:5", "1:1"] as const).map((a) => (
              <button key={a} type="button" className={`btn sm ${shape === a ? "" : "ghost"}`} aria-pressed={shape === a} disabled={readOnly}
                onClick={() => { setAspect(a); as.patch({ aspect: a }, { now: true }); }} data-testid={`editor-aspect-${a === "4:5" ? "45" : "11"}`}>
                {a === "4:5" ? "4:5" : "Square"}
              </button>
            ))}
            {!readOnly && <span className="s">{cur && isVideo(cur.mimeType) ? "Videos aren't cropped: Instagram fits them to the carousel." : "Drag the photo to move the crop."}</span>}
          </div>}
        </div>

        <div className="grid min-w-0 flex-[1_1_20rem] content-start gap-3">
          <ol className="m-0 grid list-none gap-2 p-0" aria-label="Photos in order" data-testid="editor-photos">
            {media.map((m, i) => {
              const st = photos[m.driveFileId];
              const gone = st?.missing || st?.trashed, video = isVideo(m.mimeType), problem = problems[m.driveFileId];
              return (
                <li key={m.driveFileId} {...(readOnly ? {} : drag.row(i))}
                  className={`grid grid-cols-[auto_auto_1fr_auto] items-center gap-2 rounded-control border p-2 ${i === at ? "border-[var(--accent)]" : "border-line"} bg-surface`}
                  data-testid={`editor-photo-${m.driveFileId}`}>
                  {!readOnly ? (
                    <span {...drag.handle(i)} className="cursor-grab select-none px-1 text-lg leading-none text-[var(--muted)]" aria-hidden title="Drag to reorder">⋮⋮</span>
                  ) : <span />}
                  <button type="button" data-tile className="relative h-14 w-14 overflow-hidden rounded-control bg-soft p-0" onClick={() => setAt(i)} aria-label={`Show ${label(m)}`} data-testid={`editor-pick-${m.driveFileId}`}>
                    {st?.thumb1080 && !gone && <img src={st.thumb1080} alt="" className="h-full w-full object-cover" />}
                    <span className="absolute left-0.5 top-0.5 rounded-control bg-black/60 px-1 text-xs font-semibold text-white">{i + 1}</span>
                    {video && <span className="absolute bottom-0.5 right-0.5 rounded-control bg-black/60 px-1 text-xs text-white" aria-hidden>▶</span>}
                  </button>
                  <div className="grid min-w-0 gap-1">
                    <span className="truncate text-sm" title={m.name}>{label(m)}</span>
                    {gone ? (
                      <span className="err m-0 text-sm" data-testid={`editor-missing-${m.driveFileId}`}>
                        {label(m)} is no longer in Drive{" "}
                        {!readOnly && <button type="button" className="btn ghost sm" disabled={drive.busy} onClick={() => void remove(m)} data-testid={`editor-missing-remove-${m.driveFileId}`}>Remove</button>}
                      </span>
                    ) : video ? (
                      <span className="grid gap-0.5">
                        <span className="s" data-testid={`editor-video-${m.driveFileId}`}>Video{m.durationMs !== undefined ? ` · ${fmtDuration(m.durationMs)}` : ""}</span>
                        {problem && !readOnly && <span className="err m-0 text-sm" data-testid={`editor-video-problem-${m.driveFileId}`}>{problem}</span>}
                      </span>
                    ) : readOnly ? (m.alt && <span className="s">{m.alt}</span>) : (
                      <TextInput placeholder="Alt text: what's in the photo" maxLength={1000} value={m.alt ?? ""} aria-label={`Alt text for ${label(m)}`}
                        onChange={(e) => setItem(i, { alt: e.target.value })} onBlur={() => void as.flush()} data-testid={`editor-alt-${m.driveFileId}`} />
                    )}
                  </div>
                  {!readOnly && (
                    <div className="flex items-center gap-1">
                      <button type="button" className="icon-btn" aria-label={`Move ${label(m)} up`} disabled={i === 0} onClick={() => move(i, i - 1)} data-testid={`editor-up-${m.driveFileId}`}><Icon name="arrowUp" size={16} /></button>
                      <button type="button" className="icon-btn" aria-label={`Move ${label(m)} down`} disabled={i === media.length - 1} onClick={() => move(i, i + 1)} data-testid={`editor-down-${m.driveFileId}`}><Icon name="arrowDown" size={16} /></button>
                      <button type="button" className="icon-btn" aria-label={`Take ${label(m)} out`} disabled={drive.busy || media.length === 1}
                        title={media.length === 1 ? "Delete the draft instead" : "Take it out: it goes back to its folder in Socials"}
                        onClick={() => void remove(m)} data-testid={`editor-remove-${m.driveFileId}`}><Icon name="close" size={16} /></button>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          {!readOnly && media.length < 10 && (
            <Link href={`/posts?tab=photos&draft=${id}`} className="btn ghost sm justify-self-start" onClick={() => void as.flush()} data-testid="editor-add-photos">Add photos or videos</Link>
          )}

          <label className="grid gap-1">
            <span className="font-semibold">Caption</span>
            {readOnly ? <p className="m-0 whitespace-pre-wrap" data-testid="editor-caption-text">{post.caption}</p> : (
              <TextArea rows={6} maxLength={CAPTION_MAX} {...caption} data-testid="editor-caption" />
            )}
          </label>
          {!readOnly && (
            <p className={`s m-0 ${tags > HASHTAG_MAX ? "err" : ""}`} data-testid="editor-counts">
              {caption.value.length.toLocaleString()} / {CAPTION_MAX.toLocaleString()} characters · {tags} / {HASHTAG_MAX} hashtags
            </p>
          )}
          {!readOnly && captioned.map((p) => caps[p] === undefined ? (
            <button key={p} type="button" className="btn ghost sm justify-self-start" onClick={() => setCaption(p, caption.value)} data-testid={`editor-own-caption-${p}`}>Different caption for {PLATFORM_LABEL[p]}</button>
          ) : (
            <label key={p} className="grid gap-1">
              <span className="flex items-center justify-between gap-2 font-semibold">{PLATFORM_LABEL[p]} caption
                <button type="button" className="btn ghost sm" onClick={() => setCaption(p, undefined)} data-testid={`editor-same-caption-${p}`}>Use the same one</button></span>
              <TextArea rows={4} maxLength={p === "tiktok" ? 4000 : 5000} value={caps[p]} onChange={(e) => setCaption(p, e.target.value)} onBlur={() => void as.flush()} data-testid={`editor-caption-${p}`} />
            </label>
          ))}
          {!readOnly && (
            <div className="flex flex-wrap gap-2 border-t border-line pt-3">
              <Button size="sm" disabled={drive.busy || on.length > 0} onClick={() => setDeleting(true)} testid="editor-delete">Delete draft</Button>
              <button type="button" className="btn sm ml-auto" disabled={drive.busy || media.some((m) => photos[m.driveFileId]?.missing || photos[m.driveFileId]?.trashed || (problems[m.driveFileId] && !others.length))}
                title="Post it" onClick={() => setPosting(true)} data-testid="editor-post">Post…</button>
            </div>
          )}
          <PostDialog open={posting} onClose={() => setPosting(false)} accounts={accounts} people={people} post={{ id, modes: post.modes, tiktokPost: post.tiktokPost, finisher: post.finisher, title: post.title, media, caption: caps.tiktok ?? post.caption, targets: post.targets, on, ...(post.status === "scheduled" && post.scheduledAt ? { scheduledAt: post.scheduledAt } : {}) }} before={() => as.flush()} />
        </div>
      </div>
    </div>
  );
}

/**
 * A video's preview (Drive's still of it), whole inside the frame since a video isn't cropped: 9:16 for a Reel, else the
 * carousel's shape.
 */
function VideoFrame({ src, shape, durationMs }: { src?: string; shape: "4:5" | "1:1" | "9:16"; durationMs?: number }) {
  return (
    <div className="relative mx-auto w-full overflow-hidden rounded-control bg-black" data-testid="editor-video-frame"
      style={{ aspectRatio: shape === "9:16" ? "9 / 16" : shape === "4:5" ? "4 / 5" : "1 / 1", maxWidth: shape === "9:16" ? "16rem" : undefined }}>
      {src && <img src={src} alt="" draggable={false} className="absolute inset-0 h-full w-full object-contain" />}
      <span className="absolute bottom-2 left-2 rounded-control bg-black/60 px-2 py-0.5 text-sm font-semibold text-white">
        ▶{durationMs !== undefined ? ` ${fmtDuration(durationMs)}` : ""}
      </span>
    </div>
  );
}

/**
 * The preview in the post's shape with the crop the post will get: `object-fit: cover` at `object-position: fx·100% fy·100%`,
 * the same rule the media route crops with. Dragging the photo moves it: fx changes by −dx / (renderedWidth − frameWidth).
 */
function CropFrame({ src, shape, focus, readOnly, onMove, onDone }: {
  src?: string; shape: "4:5" | "1:1"; focus: Focus; readOnly: boolean; onMove(f: Focus): void; onDone(f: Focus): void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const start = useRef<{ x: number; y: number; f: Focus; last: Focus } | null>(null);
  const at = (e: React.PointerEvent): Focus => {
    const s = start.current!, fr = frame.current!.getBoundingClientRect(), im = img.current!;
    const W = im.naturalWidth || fr.width, H = im.naturalHeight || fr.height;
    const k = Math.max(fr.width / W, fr.height / H), rw = W * k, rh = H * k;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    return {
      x: rw - fr.width > 0.5 ? clamp(s.f.x - dx / (rw - fr.width)) : s.f.x,
      y: rh - fr.height > 0.5 ? clamp(s.f.y - dy / (rh - fr.height)) : s.f.y,
    };
  };
  return (
    <div ref={frame} className={`relative w-full overflow-hidden rounded-control bg-soft ${readOnly ? "" : "cursor-move touch-none"}`}
      style={{ aspectRatio: shape === "4:5" ? "4 / 5" : "1 / 1" }} data-testid="editor-crop" data-focus={`${focus.x.toFixed(3)},${focus.y.toFixed(3)}`}
      onPointerDown={readOnly ? undefined : (e) => { e.currentTarget.setPointerCapture(e.pointerId); start.current = { x: e.clientX, y: e.clientY, f: focus, last: focus }; }}
      onPointerMove={readOnly ? undefined : (e) => { if (!start.current) return; const f = at(e); start.current.last = f; onMove(f); }}
      onPointerUp={readOnly ? undefined : () => { const s = start.current; start.current = null; if (s && (s.last.x !== s.f.x || s.last.y !== s.f.y)) onDone(s.last); }}>
      {src && <img ref={img} src={src} alt="" draggable={false} className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover"
        style={{ objectPosition: `${focus.x * 100}% ${focus.y * 100}%` }} />}
    </div>
  );
}
