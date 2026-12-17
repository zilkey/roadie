"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type TabOption<T extends string> = [value: T, label: React.ReactNode, className?: string];

/**
 * Switches the view of one page: a row of tabs, never a form field, and never navigation to another page (that is
 * SectionNav). Arrow keys, Home and End move between tabs. On a phone the row scrolls sideways and keeps the chosen tab in
 * view. Keep the tab in the URL with `useTabParam`, so a reload, a shared link and Back all land on it.
 */
export function TabBar<T extends string>({ value, options, onChange, testid, label }: { value: T; options: TabOption<T>[]; onChange(v: T): void; testid?: string; label?: string }) {
  const row = useRef<HTMLDivElement>(null);
  // More tabs to the right than fit: the row fades out at that edge, so a cut-off tab reads as "scroll", not as its name.
  const [more, setMore] = useState(false);
  useEffect(() => {
    const r = row.current;
    if (!r) return;
    const check = () => setMore(r.scrollLeft + r.clientWidth < r.scrollWidth - 2);
    check();
    r.addEventListener("scroll", check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(r);
    return () => { r.removeEventListener("scroll", check); ro.disconnect(); };
  }, [options.length]);
  useEffect(() => {
    // Sideways only: never move the page itself.
    const r = row.current, el = r?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!r || !el || r.scrollWidth <= r.clientWidth) return;
    const left = el.offsetLeft - r.offsetLeft, right = left + el.offsetWidth;
    if (left < r.scrollLeft) r.scrollLeft = left - 16;
    else if (right > r.scrollLeft + r.clientWidth) r.scrollLeft = right - r.clientWidth + 16;
  }, [value]);
  function onKey(e: React.KeyboardEvent<HTMLDivElement>) {
    const i = options.findIndex(([v]) => v === value);
    const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % options.length
      : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i - 1 + options.length) % options.length
      : e.key === "Home" ? 0 : e.key === "End" ? options.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(options[next]![0]);
    (e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next])?.focus();
  }
  // No option selected (a hand-picked filter, say): the first one takes the tab stop so the row stays reachable.
  const stop = options.some(([v]) => v === value) ? value : options[0]?.[0];
  return (
    <div ref={row} className={`tabs${more ? " more" : ""}`} role="tablist" aria-label={label} data-testid={testid} onKeyDown={onKey}>
      {options.map(([v, l, cls]) => (
        <button key={v} type="button" role="tab" className={cls} aria-selected={value === v} tabIndex={stop === v ? 0 : -1} onClick={() => onChange(v)} data-testid={testid ? `${testid}-${v}` : undefined}>{l}</button>
      ))}
    </div>
  );
}

/**
 * The page's tab, kept in `?tab=` (the first tab has no parameter). Changing it replaces the URL rather than adding a
 * history step, so Back leaves the page instead of stepping through its tabs. `aliases` maps a retired key to its tab. Needs a Suspense boundary above it.
 */
export function useTabParam<T extends string>(tabs: readonly T[], param = "tab", aliases?: Record<string, T>): [T, (t: T) => void] {
  const sp = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const asked = sp.get(param);
  // An old link's key (a tab that was renamed) still lands on its tab.
  const raw = (asked && aliases?.[asked] ? aliases[asked] : asked) as T | null;
  const tab = raw && tabs.includes(raw) ? raw : tabs[0]!;
  const set = (t: T) => {
    const q = new URLSearchParams(sp.toString());
    if (t === tabs[0]) q.delete(param); else q.set(param, t);
    const s = q.toString();
    router.replace(`${path}${s ? `?${s}` : ""}`, { scroll: false });
  };
  return [tab, set];
}
