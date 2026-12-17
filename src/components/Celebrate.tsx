"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { toast, UNDO_MS } from "@/components/Toasts";

/**
 * Confetti for wins. `confetti()` / `celebrateX()` from anywhere; <CelebrateHost /> sits next to <ToastHost />.
 * Nothing here takes clicks or covers the page's content: the confetti (and, for a booking, the stage lights) is a
 * click-through canvas, and any words live in the standard toast (with its Undo). Booking a show is the biggest one:
 * more confetti, rockets, stage lights, and a headline banner in the show page (<BookedBanner />).
 * prefers-reduced-motion: no confetti; the beams stay still and fade in and out, and the banner just glows.
 */
export type Level = "small" | "big" | "booking";
interface Burst { level: Level; n: number; title?: string; text?: string }
let current: Burst | null = null;
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const dismiss = () => { current = null; emit(); };
const useBurst = () => {
  const [, force] = useState(0);
  useEffect(() => { const f = () => force((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return current;
};

export const CELEBRATE_MS = 4500;
export const BIG_CELEBRATE_MS = 7000;
export const BOOKING_CELEBRATE_MS = 11000;
const MS: Record<Level, number> = { small: CELEBRATE_MS, big: BIG_CELEBRATE_MS, booking: BOOKING_CELEBRATE_MS };
const burst = (level: Level, title?: string, text?: string) => { current = { level, n: ++seq, title, text }; emit(); };
/** Just the confetti, no words: a ticked to-do. Each call starts a fresh burst. `big` adds fireworks (money arriving). */
export const confetti = (opts: { big?: boolean } = {}) => burst(opts.big ? "big" : "small");

const win = (key: string, text: string) => { toast({ key, text, sparkle: true, ms: 5000 }); confetti(); };
/** A song just left Writing: `label` is where it went ("Learning", "Playing"). */
export const celebrateSong = (title: string, label: string) => win("celebrate:song", `Out of the writing room! ${title} is now ${label}`);
/** A post just went up on Instagram. */
export const celebratePost = (title: string) => win("celebrate:post", `Posted! ${title} is on Instagram`);

/**
 * A pitch just became a show: the biggest celebration. The booking dialog stores this and redirects to the show; the show's
 * page (useBookedCelebration) plays it, so it survives the page change (and a reload in between).
 */
const BOOKED_KEY = "roadie:booked";
interface Booked { showId: string; place: string; day: string; runId?: string; pitchId?: string }
export function bookedHeadline(place: string, day: string) {
  const d = new Date(`${day}T12:00:00Z`);
  const when = Number.isNaN(d.getTime()) ? day : d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  return { title: `You booked ${place}!`, text: when };
}
export function celebrateBookingNext(b: Booked) { try { sessionStorage.setItem(BOOKED_KEY, JSON.stringify(b)); } catch { /* private mode: no celebration, the booking still happened */ } }
/** A show was just added (a draft's Add as hold / Add confirmed): same celebration, right here (the page turns into the show's), with Undo. */
export function celebrateShowAdded(place: string, day: string, runId?: string) {
  const h = bookedHeadline(place, day);
  burst("booking", h.title, h.text);
  // Undo (history.undoRun of the publish) turns it back into the draft it was; the page follows by itself.
  toast({ key: "celebrate:booking:added", text: `${h.title} ${h.text}`, sparkle: true, ms: UNDO_MS, ...(runId ? { undoRunId: runId, afterUndo: dismiss } : {}) });
}
/** On a show's page: if this show was just booked, play the celebration once (the Undo toast books it back and goes to the pitch). */
export function useBookedCelebration(showId: string, onUndone: (pitchId?: string) => void) {
  const back = useRef(onUndone);
  useEffect(() => { back.current = onUndone; });
  useEffect(() => {
    let b: Booked | null = null;
    try { const raw = sessionStorage.getItem(BOOKED_KEY); b = raw ? JSON.parse(raw) as Booked : null; } catch { b = null; }
    if (!b || b.showId !== showId) return;
    try { sessionStorage.removeItem(BOOKED_KEY); } catch { /* nothing to clear */ }
    const h = bookedHeadline(b.place, b.day);
    burst("booking", h.title, h.text);
    const pitchId = b.pitchId;
    toast({ key: `celebrate:booking:${showId}`, text: `${h.title} ${h.text}`, sparkle: true, ...(b.runId ? { undoRunId: b.runId, afterUndo: () => { dismiss(); back.current(pitchId); } } : {}), ms: UNDO_MS });
  }, [showId]);
}

const COLORS = ["#3a46c4", "#d6336c", "#1f8a55", "#f2b705", "#ff7a3d", "#7c5cff"];

interface Spark { x: number; y: number; vx: number; vy: number; life: number; color: string }
interface Rocket { x: number; y: number; vy: number; burstAt: number; at: number; color: string; done: boolean }

/**
 * Two bursts from the bottom corners, then the pieces flutter down. `big`: three times the confetti, a second wave from the
 * top, and fireworks (rockets that climb and burst into sparks). Stops by itself; the canvas never takes clicks.
 */
function Confetti({ level }: { level: Level }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const big = level !== "small", booking = level === "booking";
  useEffect(() => {
    const cv = ref.current;
    const g = cv?.getContext("2d");
    if (!cv || !g) return;
    const dpr = window.devicePixelRatio || 1;
    const w = window.innerWidth, h = window.innerHeight;
    cv.width = w * dpr; cv.height = h * dpr; g.scale(dpr, dpr);
    const count = Math.min(180, Math.round(w / 5)) * (booking ? 4 : big ? 3 : 1);
    const parts = Array.from({ length: count }, (_, i) => {
      const left = i % 2 === 0;
      const angle = (left ? -60 : -120) * (Math.PI / 180) + (Math.random() - 0.5) * 0.9;
      const speed = h * (0.016 + Math.random() * 0.014);
      // big: every third piece rains from the top instead
      if (big && i % 3 === 2) return {
        x: Math.random() * w, y: -20 - Math.random() * h * 0.6, vx: (Math.random() - 0.5) * 3, vy: Math.random() * 2,
        size: 6 + Math.random() * 6, rot: Math.random() * Math.PI, spin: (Math.random() - 0.5) * 0.3, color: COLORS[i % COLORS.length], round: Math.random() < 0.3,
      };
      return {
        x: left ? 0 : w, y: h, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        size: 6 + Math.random() * 6, rot: Math.random() * Math.PI, spin: (Math.random() - 0.5) * 0.3,
        color: COLORS[i % COLORS.length], round: Math.random() < 0.3,
      };
    });
    let raf = 0;
    const start = performance.now();
    const ms = MS[level];
    // Fireworks: a rocket every ~350ms for the first 4 seconds, each bursting into ~70 sparks near the top third.
    const rockets: Rocket[] = big ? Array.from({ length: booking ? 22 : 12 }, (_, i) => ({
      x: w * (0.12 + Math.random() * 0.76), y: h, vy: -(h * (0.017 + Math.random() * 0.006)), burstAt: h * (0.12 + Math.random() * 0.3),
      at: i * (booking ? 300 : 350) + Math.random() * 150, color: COLORS[i % COLORS.length], done: false,
    })) : [];
    const sparks: Spark[] = [];
    const frame = (t: number) => {
      g.clearRect(0, 0, w, h);
      for (const r of rockets) {
        if (r.done || t - start < r.at) continue;
        r.y += r.vy; r.vy *= 0.99;
        g.fillStyle = r.color; g.beginPath(); g.arc(r.x, r.y, 2.5, 0, Math.PI * 2); g.fill();
        if (r.y <= r.burstAt || r.vy > -2) {
          r.done = true;
          for (let k = 0; k < 70; k++) {
            const a = (k / 70) * Math.PI * 2, v = 2 + Math.random() * 4.5;
            sparks.push({ x: r.x, y: r.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, color: Math.random() < 0.25 ? "#ffffff" : r.color });
          }
        }
      }
      for (const p of sparks) {
        if (p.life <= 0) continue;
        p.vy += 0.06; p.vx *= 0.97; p.vy *= 0.97; p.x += p.vx; p.y += p.vy; p.life -= 0.012;
        g.globalAlpha = Math.max(0, p.life); g.fillStyle = p.color; g.beginPath(); g.arc(p.x, p.y, 2.2, 0, Math.PI * 2); g.fill();
      }
      g.globalAlpha = 1;
      for (const p of parts) {
        p.vy += 0.25; p.vx *= 0.985; p.vy *= 0.985;
        p.x += p.vx; p.y += p.vy; p.rot += p.spin;
        g.save(); g.translate(p.x, p.y); g.rotate(p.rot); g.fillStyle = p.color;
        if (p.round) { g.beginPath(); g.arc(0, 0, p.size / 2.5, 0, Math.PI * 2); g.fill(); }
        else g.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2 * (0.4 + Math.abs(Math.cos(p.rot))));
        g.restore();
      }
      const busy = parts.some((p) => p.y < h + 20) || rockets.some((r) => !r.done) || sparks.some((p) => p.life > 0);
      if (t - start < ms && busy) raf = requestAnimationFrame(frame);
      else g.clearRect(0, 0, w, h);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [big, booking]);
  return <canvas ref={ref} className="celebrate-canvas" aria-hidden="true" data-testid="confetti" />;
}

export function CelebrateHost() {
  const c = useBurst();
  useEffect(() => { if (!c) return; const h = setTimeout(dismiss, MS[c.level]); return () => clearTimeout(h); }, [c]);
  const [still, setStill] = useState(false);
  useEffect(() => { setStill(window.matchMedia("(prefers-reduced-motion: reduce)").matches); }, []);
  // A manual popover joins the top layer, so the confetti shows over an open modal dialog (Post it) too.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = box.current; if (c && el && typeof el.showPopover === "function" && !el.matches(":popover-open")) el.showPopover(); }, [c]);
  if (usePathname().endsWith("/print")) return null;
  if (!c) return null;
  return (
    <div className="celebrate" key={c.n} ref={box} popover="manual" data-testid="celebration" data-level={c.level} data-still={still ? "1" : undefined} aria-hidden="true">
      {c.level === "booking" && <div className="stage-lights" data-testid="stage-lights"><i /><i /><i /><i /><i /><i /></div>}
      {!still && <Confetti level={c.level} />}
    </div>
  );
}

/** The booked show's headline, in the page flow above the tabs so it covers nothing. Click to dismiss. */
export function BookedBanner() {
  const c = useBurst();
  if (!c || c.level !== "booking" || !c.title) return null;
  return (
    <button type="button" className="booked-banner" key={c.n} onClick={dismiss} aria-label={`${c.title} ${c.text ?? ""}. Dismiss`} data-testid="booked-celebration">
      <span className="booked-title" data-testid="booked-title">{c.title}</span>
      {c.text && <span className="booked-text" data-testid="booked-text">{c.text}</span>}
    </button>
  );
}
