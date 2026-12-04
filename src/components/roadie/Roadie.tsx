"use client";
import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRoadie, type ChatMsg, type Pending } from "./useRoadie";
import { useVamp } from "./vamp";
import { useVoice, type VoicePhase } from "./useVoice";
import { firstImage, useImageText } from "./useImageText";
import { onRoadieAsk } from "./ask";
import { PhotoTray, useSitePhotos } from "./useSitePhotos";
import { isImageFile } from "@/lib/site-photos";
import type { AssistantAction } from "@/schema/assistant";
import { linkify } from "@/lib/linkify";
import { clampPx, DEFAULT_PX, dragTo, keyTo, maxPx, MIN_PX } from "@/lib/roadie-width";

const useWindowWidth = () =>
  useSyncExternalStore(
    (cb) => { window.addEventListener("resize", cb); return () => window.removeEventListener("resize", cb); },
    () => window.innerWidth,
    () => 1280,
  );

const useDesktop = () =>
  useSyncExternalStore(
    (cb) => { const m = window.matchMedia("(min-width: 900px)"); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
    () => window.matchMedia("(min-width: 900px)").matches,
    () => true,
  );

/** The visible part of the page above the on-screen keyboard (iOS keeps the layout viewport full height), so the sheet sits on the keyboard instead of under it. */
function useKeyboardInset() {
  const [v, setV] = useState({ height: 0, bottom: 0 });
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => setV({ height: vv.height, bottom: Math.max(0, window.innerHeight - vv.height - vv.offsetTop) });
    sync();
    vv.addEventListener("resize", sync); vv.addEventListener("scroll", sync);
    return () => { vv.removeEventListener("resize", sync); vv.removeEventListener("scroll", sync); };
  }, []);
  return v;
}

/** True while a text field anywhere on the page has focus (the keyboard is up on a phone). */
function useFieldFocused() {
  const [f, setF] = useState(false);
  useEffect(() => {
    const isField = (t: EventTarget | null) => t instanceof HTMLElement && (t.matches("textarea, select") || (t instanceof HTMLInputElement && !/^(checkbox|radio|button|submit|range|file)$/.test(t.type)));
    const on = (e: FocusEvent) => setF(isField(e.target));
    const off = () => setF(false);
    document.addEventListener("focusin", on); document.addEventListener("focusout", off);
    return () => { document.removeEventListener("focusin", on); document.removeEventListener("focusout", off); };
  }, []);
  return f;
}

const actionText = (a: AssistantAction) => (a.kind === "navigate" ? `→ Opened ${a.label}` : a.label);

interface Handlers { answer(pendingId: string, d: "yes" | "cancel", picks?: Record<string, string>): unknown; undo(runId: string): void; open(a: AssistantAction): void; reply(text: string): void }

const CONFIRM_DONE = { done: "Done", canceled: "Canceled", expired: "Expired. Ask me again.", failed: "Didn't work" } as const;

function Actions({ actions, on }: { actions: AssistantAction[]; on: Handlers }) {
  return (
    <>
      {actions.map((a, i) => {
        if (a.kind === "reply") return null; // drawn under the question (Replies)
        if (a.kind === "readback") {
          return (
            <div key={i} className="s flex flex-wrap items-center gap-2" data-testid="roadie-readback">
              <span>✓ {a.label}</span>
              {a.undone ? <span data-testid="roadie-undone">Undone</span> : a.runId && <button className="btn ghost sm" data-testid="roadie-undo" onClick={() => on.undo(a.runId!)}>Undo</button>}
            </div>
          );
        }
        if (a.kind === "link") {
          return <button key={i} className="btn acc sm justify-self-start" data-testid="roadie-link-button" onClick={() => on.open(a)}>{a.label}</button>;
        }
        if (a.kind === "confirm") return <Confirm key={a.pendingId ?? i} a={a} on={on} />;
        return <div key={i} className="s" data-testid="roadie-action">{actionText(a)}</div>;
      })}
    </>
  );
}

/** A Yes / Cancel card: the headline, then one row per field it will write. A field whose value wasn't on its list is a dropdown, and Yes waits for it. */
function Confirm({ a, on }: { a: AssistantAction; on: Handlers }) {
  const open = (a.status ?? "pending") === "pending";
  const [picks, setPicks] = useState<Record<string, string>>({});
  const fields = a.fields ?? [];
  const missing = fields.some((f) => f.options && f.path && !picks[f.path]);
  return (
    <div className="grid min-w-0 gap-2 rounded-xl border border-[var(--roadie-control-border)] bg-[var(--surface)] p-2 text-sm shadow-[var(--shadow)]" data-testid="roadie-confirm" data-status={a.status ?? "pending"}>
      <span className="font-semibold [overflow-wrap:anywhere]">{a.label}{fields.length ? "" : "?"}</span>
      {fields.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1" data-testid="roadie-confirm-fields">
          {fields.map((f, j) => (
            <Fragment key={j}>
              <dt className="s whitespace-nowrap">{f.label}</dt>
              {f.options && f.path ? (
                <dd className="grid gap-0.5">
                  <select className="select py-1.5" data-testid="roadie-confirm-pick" aria-label={f.label} disabled={!open} value={picks[f.path] ?? ""}
                    onChange={(e) => setPicks((p) => ({ ...p, [f.path!]: e.target.value }))}>
                    <option value="" disabled>Pick one…</option>
                    {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                  {f.value && <span className="s">&ldquo;{f.value}&rdquo; isn&rsquo;t on the list</span>}
                </dd>
              ) : <dd className="[overflow-wrap:anywhere]" data-testid="roadie-confirm-value">{linkify(f.value).map((x, k) => x.href ? <a key={k} href={x.href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{x.text}</a> : <span key={k}>{x.text}</span>)}</dd>}
            </Fragment>
          ))}
        </dl>
      )}
      {open ? (
        <span className="flex gap-1">
          <button className="btn acc sm" data-testid="roadie-confirm-yes" disabled={missing} onClick={() => a.pendingId && on.answer(a.pendingId, "yes", Object.keys(picks).length ? picks : undefined)}>Yes</button>
          {/* Edit: not built today; not added here. */}
          <button className="btn ghost sm" data-testid="roadie-confirm-cancel" onClick={() => a.pendingId && on.answer(a.pendingId, "cancel")}>Cancel</button>
        </span>
      ) : <span className="s" data-testid="roadie-confirm-result">{CONFIRM_DONE[a.status as keyof typeof CONFIRM_DONE]}</span>}
    </div>
  );
}

/** Answers to Roadie's question (ui.ask). Only the latest reply's can be tapped; tapping sends the answer as your message. */
function Replies({ actions, live, on }: { actions: AssistantAction[]; live: boolean; on: Handlers }) {
  const replies = actions.filter((a) => a.kind === "reply");
  if (!replies.length || !live) return null;
  return (
    <div className="flex flex-wrap gap-1" data-testid="roadie-replies">
      {replies.map((a, i) => <button key={i} className="btn ghost sm" data-testid="roadie-reply" onClick={() => on.reply(a.label)}>{a.label}</button>)}
    </div>
  );
}

function Bubble({ role, text, actions = [], on, live = false, stopped = false }: { role: "user" | "assistant"; text: string; actions?: AssistantAction[]; on: Handlers; live?: boolean; stopped?: boolean }) {
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)] gap-1 ${role === "user" ? "justify-items-end" : ""}`}>
      {role === "assistant" && <Actions actions={actions} on={on} />}
      {text && (
        <div data-testid={`roadie-msg-${role}`} className={`max-w-[92%] whitespace-pre-wrap [overflow-wrap:anywhere] rounded-2xl px-3 py-2 text-sm ${role === "user" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--roadie-bubble)] text-[var(--ink)]"}`}>
          {linkify(text).map((s, i) => s.href
            ? <a key={i} href={s.href} target="_blank" rel="noopener noreferrer" title={s.href} className="break-all underline underline-offset-2" data-testid="roadie-link">{s.text}</a>
            : <span key={i}>{s.text}</span>)}
        </div>
      )}
      {role === "assistant" && stopped && <div className="s italic" data-testid="roadie-stopped">Stopped</div>}
      {role === "assistant" && <Replies actions={actions} live={live && !stopped} on={on} />}
    </div>
  );
}

const VOICE_STATUS: Record<Exclude<VoicePhase, "idle">, string> = { listening: "Listening…", transcribing: "Got it…", thinking: "Thinking…", speaking: "Speaking…", answering: "Yes or no?" };
type Voice = ReturnType<typeof useVoice>;

const MicIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
);

const PhotoIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M21 16l-5-5-8 8" /></svg>
);

function Chat({ messages, pending, busy, send, stop, on, notice, voice, sites, autoFocus = false }: { sites: boolean; messages: ChatMsg[]; pending: Pending | null; busy: boolean; send(t: string, opts?: { photos?: string[] }): unknown; stop(): void; on: Handlers; notice: string | null; voice: Voice; autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  // The saved copy of the exchange can arrive before the stream's last event: while `pending` is still on screen it stands
  // in for that copy, so hide the saved pair (found by the reply id the stream named first) and it isn't doubled.
  const replyId = pending?.doneId ?? pending?.replyId;
  const at = replyId ? messages.findIndex((m) => m.id === replyId) : -1;
  const shown = at >= 0 ? messages.slice(0, Math.max(0, at - 1)) : messages;
  const list = useRef<HTMLDivElement>(null);
  const vamp = useVamp(busy && !pending?.reply && !pending?.actions.length);
  // Follow the conversation down only while the person is at the bottom, or has just sent something. Tapping Yes on a card
  // further up adds a "Done." at the end; that used to yank the list to the bottom, away from the next card to answer.
  // Only the list scrolls (scrollIntoView also scrolled the page around it).
  const atBottom = useRef(true);
  const sent = pending?.text;
  useEffect(() => { if (sent !== undefined) atBottom.current = true; }, [sent]);
  useEffect(() => { const el = list.current; if (el && atBottom.current) el.scrollTop = el.scrollHeight; }, [messages, pending]);
  const onScroll = () => { const el = list.current; if (el) atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48; };
  // Grow with the text up to about five lines, then scroll.
  useEffect(() => { const el = field.current; if (!el) return; el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 120)}px`; }, [text]);
  // An artist with a website can also put photos on it from here (useSitePhotos).
  const photos = useSitePhotos(sites);
  const ready = !busy && !photos.uploading && (!!text.trim() || !!photos.attached.length);
  const submit = async () => {
    if (!ready) return;
    if (!photos.attached.length) { send(text); setText(""); return; }
    const said = text;
    const paths = await photos.upload();
    if (!paths) return;
    send(said.trim() || (paths.length === 1 ? "Here's a photo for the website." : "Here are photos for the website."), { photos: paths });
    // Anything typed while they uploaded stays in the box.
    setText((t) => (t === said ? "" : t));
  };
  // An image pasted, dropped or picked: Roadie reads its words into the box, after anything already typed, to edit and send.
  const image = useImageText();
  const picker = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const readImage = async (file: File | undefined) => {
    if (!file || image.reading) return;
    const words = await image.read(file, { quietIfEmpty: sites });
    // No words in it: it's a photo, so keep it to put on the website.
    if (words === "") { photos.attach([file]); return; }
    if (sites) photos.offer(file);
    if (!words) return;
    setText((t) => (t.trim() ? `${t.trimEnd()}\n\n${words}` : words));
    field.current?.focus();
  };
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
  // On the Website page a picture is a website photo; elsewhere Roadie reads its words, with "Use on the website" beside it.
  const take = (files: FileList | File[] | null) => {
    // Several pictures at once are photos for the website, not one to read words from.
    if (photos.forWebsite() || (sites && Array.from(files ?? []).filter(isImageFile).length > 1)) photos.attach(Array.from(files ?? []));
    else void readImage(firstImage(files));
  };
  return (
    <div className={`relative flex min-h-0 min-w-0 flex-1 flex-col ${dropping ? "outline-2 -outline-offset-4 outline-dashed outline-[var(--accent)]" : ""}`} data-testid="roadie-chat"
      onDragOver={(e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setDropping(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false); }}
      onDrop={(e) => { if (!hasFiles(e)) return; e.preventDefault(); setDropping(false); take(e.dataTransfer.files); }}>
      <div ref={list} onScroll={onScroll} className="min-w-0 flex-1 overflow-y-auto" data-testid="roadie-messages">
        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-3 p-3">
          {!messages.length && !pending && <div className="s">Hey. I'm Roadie. Ask me about shows, tours or money.</div>}
          {shown.map((m, i) => <Bubble key={m.id} {...m} on={on} live={!pending && !busy && i === shown.length - 1} />)}
          {pending && (
            <>
              <Bubble role="user" text={pending.text} on={on} />
              <Bubble role="assistant" text={pending.reply} actions={pending.actions} on={on} live={!busy} stopped={pending.stopped} />
              {busy && pending.status && <div className="s italic" role="status" data-testid="roadie-status">{pending.status}</div>}
              {busy && !pending.status && !pending.reply && !pending.actions.length && <div className="s italic" role="status" data-testid="roadie-vamp">{vamp.replace(/(…|\.{3})\s*$/, "")}<span className="roadie-dots" aria-hidden><span>.</span><span>.</span><span>.</span></span></div>}
              {pending.error && <div className="text-sm text-warn" data-testid="roadie-error">{pending.error}</div>}
            </>
          )}
          {notice && <div className="text-sm text-warn" data-testid="roadie-notice">{notice}</div>}
          {voice.error && <div className="text-sm text-warn" data-testid="roadie-voice-error">{voice.error}</div>}
          {image.error && <div className="text-sm text-warn" data-testid="roadie-image-error">{image.error}</div>}
        </div>
      </div>
      <div className="p-3 pt-0">
        {voice.phase !== "idle" && <div className="s pb-1.5 pl-1" role="status" data-testid="roadie-voice-status">{VOICE_STATUS[voice.phase]}</div>}
        {image.reading && <div className="s pb-1.5 pl-1" role="status" data-testid="roadie-image-status">Reading the image…</div>}
        <PhotoTray photos={photos} />
        <div className="flex items-end gap-2 rounded-2xl border border-[var(--roadie-control-border)] bg-[var(--roadie-bubble)] py-1.5 pl-3 pr-1.5">
          <textarea ref={field} rows={1} autoFocus={autoFocus} enterKeyHint="send" autoComplete="off" autoCorrect="on" className="roadie-input block max-h-[120px] min-w-0 flex-1 resize-none self-center bg-transparent text-[var(--ink)] outline-none placeholder:text-[var(--muted)]" data-testid="roadie-input" placeholder="Ask or tell me anything…" value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              // A screenshot or a copied image (no plain text with it: a copy from a document pastes its words as usual).
              const file = firstImage(e.clipboardData.files);
              if (!file || e.clipboardData.getData("text/plain")) return;
              e.preventDefault();
              take(e.clipboardData.files);
            }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }} />
          <input ref={picker} type="file" accept="image/*" multiple={sites} hidden data-testid="roadie-photo-input"
            onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; take(f); }} />
          {voice.phase === "idle" && (
            <button type="button" aria-label={sites ? "Add a photo" : "Read text from an image"} title={sites ? "Add a photo: for the website, or to read its words" : "Read text from an image"} data-testid="roadie-photo" disabled={busy || image.reading || photos.uploading} onClick={() => picker.current?.click()}
              className="grid size-8 shrink-0 place-items-center rounded-xl text-[var(--ink)] hover:bg-[var(--roadie-chip)] disabled:opacity-50"><PhotoIcon /></button>
          )}
          {voice.available && (voice.phase === "idle" ? (
            <button type="button" aria-label="Talk to Roadie" title="Talk to Roadie" data-testid="roadie-mic" disabled={busy} onClick={() => void voice.start()}
              className="grid size-8 shrink-0 place-items-center rounded-xl text-[var(--ink)] hover:bg-[var(--roadie-chip)] disabled:opacity-50"><MicIcon /></button>
          ) : (
            <button type="button" aria-label="Stop" title="Stop" data-testid="roadie-mic-stop" onClick={voice.stop}
              className="grid size-8 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-[var(--on-accent)] transition-transform"
              style={voice.phase === "listening" || voice.phase === "answering" ? { transform: `scale(${1 + voice.level * 0.35})`, boxShadow: `0 0 0 ${Math.round(voice.level * 8)}px color-mix(in srgb, var(--accent) 30%, transparent)` } : undefined}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="5" y="5" width="14" height="14" rx="2" /></svg>
            </button>
          ))}
          {/* While Roadie is working, Send becomes Stop: what it already did stands, nothing more runs. */}
          {busy && voice.phase === "idle" ? (
            <button type="button" aria-label="Stop Roadie" title="Stop" data-testid="roadie-stop" onClick={stop}
              className="grid size-8 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)]">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="5" y="5" width="14" height="14" rx="2" /></svg>
            </button>
          ) : (
            <button type="button" aria-label="Send" data-testid="roadie-send" disabled={!ready} onClick={() => void submit()}
              className="grid size-8 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 19V5M5 12l7-7 7 7" /></svg>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const Badge = ({ size = 38 }: { size?: number }) => (
  <span className="grid shrink-0 place-items-center rounded-[10px] bg-[var(--accent)] font-display font-extrabold text-[var(--on-accent)]" style={{ width: size, height: size }} aria-hidden>R</span>
);
const Chevron = ({ dir }: { dir: "left" | "right" }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={dir === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} /></svg>
);
const iconBtn = "grid size-11 shrink-0 place-items-center rounded-lg text-[var(--ink)] hover:bg-[var(--roadie-chip)]";
const ghost = "rounded-lg border border-[var(--roadie-control-border)] bg-[var(--roadie-bubble)] px-2.5 py-1.5 text-sm text-[var(--ink)] hover:border-[var(--muted)]";

/** The assistant. Mount once, in Shell, for admins only: a resizable right column on desktop, a pill + bottom sheet on a phone. */
export function Roadie({ sites = false }: { sites?: boolean }) {
  const desktop = useDesktop();
  const [open, setOpen] = useState(false);
  const r = useRoadie(() => setOpen(false)); // after Roadie navigates, the phone sheet drops back to the pill
  const voice = useVoice(r);
  const kb = useKeyboardInset();
  const fieldFocused = useFieldFocused();
  const windowW = useWindowWidth();
  const panel = useRef<HTMLElement>(null);
  // The last settled pixel width (not one mid-drag), so expanding the rail goes back to it.
  const lastPx = useRef(DEFAULT_PX);
  const dragging = useRef(false);
  if (typeof r.width === "number" && !dragging.current) lastPx.current = r.width;
  // Asked on your behalf (askRoadie): open, and send it as the first message of a new chat.
  const latest = useRef(r);
  latest.current = r;
  useEffect(() => onRoadieAsk(({ text, pageContext }) => {
    setOpen(true);
    if (latest.current.width === "narrow" && window.matchMedia("(min-width: 900px)").matches) latest.current.setWidth(lastPx.current);
    void latest.current.send(text, { fresh: true, pageContext });
  }), []);
  const chat = <Chat sites={sites} messages={r.messages} pending={r.pending} busy={r.busy} send={r.send} stop={r.stop} on={{ answer: r.answer, undo: r.undo, open: r.open, reply: r.send }} notice={r.notice} voice={voice} autoFocus={!desktop} />;

  if (desktop) {
    // Drag the left edge: the panel is as wide as the gap from the pointer to its right edge. Below the minimum it
    // snaps to the rail (and back out again while still dragging); letting go saves.
    const startDrag = (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const right = panel.current?.getBoundingClientRect().right ?? window.innerWidth;
      let w = r.width;
      dragging.current = true;
      const move = (ev: PointerEvent) => { w = dragTo(right - ev.clientX, window.innerWidth); r.setWidth(w, { save: false }); };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        document.body.style.removeProperty("cursor");
        document.body.style.removeProperty("user-select");
        dragging.current = false;
        r.setWidth(w);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    };

    if (r.width === "narrow") {
      return (
        <aside ref={panel} className="sticky top-0 flex h-dvh w-[72px] shrink-0 flex-col items-center gap-2 border-l border-[var(--roadie-border)] bg-[var(--roadie-bg)] py-4" data-testid="roadie-panel" data-width="narrow">
          <button data-testid="roadie-expand" aria-label="Expand Roadie" title="Expand Roadie" onClick={() => r.setWidth(lastPx.current)}><Badge /></button>
        </aside>
      );
    }
    // The saved width stays as chosen; a smaller window only shows it narrower.
    const px = clampPx(r.width, windowW);
    const onKey = (e: React.KeyboardEvent) => {
      const next = keyTo(e.key, px, windowW);
      if (next === null) return;
      e.preventDefault();
      r.setWidth(next, { save: false });
    };
    return (
      <aside ref={panel} className="sticky top-0 flex h-dvh shrink-0 flex-col border-l border-[var(--roadie-border)] bg-[var(--roadie-bg)]" style={{ width: px }} data-testid="roadie-panel" data-width={px}>
        <div role="separator" aria-orientation="vertical" aria-label="Resize Roadie" aria-valuenow={px} aria-valuemin={MIN_PX} aria-valuemax={maxPx(windowW)} tabIndex={0}
          className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none outline-none hover:bg-[var(--roadie-control-border)] focus-visible:bg-[var(--accent)]"
          data-testid="roadie-resize" onPointerDown={startDrag} onKeyDown={onKey} onKeyUp={(e) => { if (keyTo(e.key, px, windowW) !== null) r.setWidth(px); }} />
        <div className="flex items-center gap-2.5 px-3 py-3">
          <Badge />
          <span className="font-display text-lg font-extrabold">Roadie</span>
          <span className="ml-auto flex gap-1.5">
            <button className={ghost} data-testid="roadie-new" onClick={r.newChat}>New chat</button>
            <button className={ghost} data-testid="roadie-narrow" aria-label="Narrow Roadie" title="Narrow Roadie" onClick={() => r.setWidth("narrow")}><Chevron dir="right" /></button>
          </span>
        </div>
        {chat}
      </aside>
    );
  }

  if (!open) {
    if (fieldFocused) return null; // the keyboard is up for some other field: the pill would float over it
    return (
      <button className="fixed inset-x-3 z-10 flex min-w-0 items-center gap-2.5 rounded-full bg-[var(--strong)] p-1.5 pr-4 text-left text-[var(--on-strong)] shadow-[var(--shadow)]"
        style={{ bottom: "calc(var(--tabbar-h, 64px) + 8px)" }}
        data-testid="roadie-pill" aria-label="Open Roadie" onClick={() => setOpen(true)}>
        <Badge size={32} />
        <span className="text-sm opacity-80">Ask or tell Roadie…</span>
      </button>
    );
  }
  return (
    <div className="fixed inset-x-0 z-30 flex w-full max-w-full flex-col overflow-hidden rounded-t-2xl border border-[var(--roadie-border)] bg-[var(--roadie-bg)] shadow-2xl" data-testid="roadie-sheet"
      style={{ bottom: kb.bottom, height: kb.height ? `min(75dvh, ${kb.height}px)` : "75dvh" }}>
      <div className="flex items-center gap-2.5 px-3 py-3">
        <Badge />
        <span className="font-display text-lg font-extrabold">Roadie</span>
        <span className="ml-auto flex gap-1.5">
          <button className={iconBtn} data-testid="roadie-new" aria-label="New chat" title="New chat" onClick={r.newChat}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
          </button>
          <button className={iconBtn} data-testid="roadie-close" aria-label="Close Roadie" title="Close Roadie" onClick={() => setOpen(false)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </span>
      </div>
      {chat}
    </div>
  );
}
