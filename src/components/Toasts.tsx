"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { runCommand } from "@/lib/commands";

/** Tiny toast store. `toast()` from anywhere; mount <ToastHost /> once in the app layout. */
export interface ToastItem {
  /** Same key replaces the earlier toast (a folded autosave keeps one toast). */
  key: string; text: string;
  /** When set, the toast shows an Undo button that undoes this run. */
  undoRunId?: string;
  /** Or its own Undo, for what history can't undo (a change made in Kit). */
  onUndo?(): void;
  /** Runs after history.undoRun puts something back (a list refetch, say). */
  afterUndo?(): void;
  /** A short stage-light sweep across the toast (a celebration). Still under prefers-reduced-motion. */
  sparkle?: boolean;
  ms: number;
  /** When it was shown: a toast with no Undo is dropped when the page changes; one with Undo survives only the navigation its own action caused. */
  at: number;
}
let items: ToastItem[] = [];
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const dismiss = (key: string) => { items = items.filter((t) => t.key !== key); emit(); };

export const UNDO_MS = 8_000;
/** How soon after a toast appears a page change still counts as caused by what it says (an archive that goes back to the list). */
const NAV_GRACE_MS = 2_000;
/** One toast at a time: a new one replaces what is showing, so they never stack up over the page. */
export function toast(t: Omit<ToastItem, "ms" | "at"> & { ms?: number }) {
  items = [{ ms: 4000, ...t, at: Date.now() }];
  emit();
}
/** The page changed: drop toasts with no Undo, and Undo toasts older than the action that led here. */
export function clearToastsOnNavigation(now = Date.now()) {
  const keep = items.filter((t) => (t.undoRunId || t.onUndo) && now - t.at < NAV_GRACE_MS);
  if (keep.length === items.length) return;
  items = keep;
  emit();
}

export function useToasts() {
  const [, force] = useState(0);
  useEffect(() => { const f = () => force((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return items;
}

/** What to say after history.undoRun. A field edited again since is left alone, never overwritten. */
async function undo(t: ToastItem) {
  dismiss(t.key);
  try {
    const r = await runCommand<{ reverted: { skippedFields?: string[] }[]; changedSince: unknown[] }>("history.undoRun", { runId: t.undoRunId });
    if (r.reverted.length) t.afterUndo?.();
    const kept = r.reverted.flatMap((x) => x.skippedFields ?? []);
    if (r.reverted.length) toast({ key: `${t.key}:undone`, text: kept.length ? `Undone. Kept newer changes to ${kept.join(", ")}.` : "Undone" });
    else toast({ key: `${t.key}:undone`, text: r.changedSince.length ? "Not undone: it was changed again since." : "Nothing to undo", ms: 5000 });
  } catch (e) {
    toast({ key: `${t.key}:undone`, text: `Couldn't undo: ${e instanceof Error ? e.message : "error"}`, ms: 6000 });
  }
}

function One({ t }: { t: ToastItem }) {
  useEffect(() => { const h = setTimeout(() => dismiss(t.key), t.ms); return () => clearTimeout(h); }, [t]);
  return (
    <div className={t.sparkle ? "toast sparkle" : "toast"} role="status" data-testid="toast">
      <span data-testid="toast-text">{t.text}</span>
      {(t.undoRunId || t.onUndo) && <button type="button" className="btn sm ghost" data-testid="undo-button" onClick={() => { if (t.onUndo) { dismiss(t.key); t.onUndo(); } else void undo(t); }}>Undo</button>}
    </div>
  );
}

export function ToastHost() {
  const list = useToasts();
  const path = usePathname();
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } clearToastsOnNavigation(); }, [path]);
  if (path.endsWith("/print")) return null; // the print route is just the sheets
  if (!list.length) return null;
  return <div className="toasts" data-testid="toasts" aria-live="polite">{list.map((t) => <One key={t.key + t.text} t={t} />)}</div>;
}
