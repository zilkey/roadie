"use client";
import { useEffect, useSyncExternalStore } from "react";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useHref } from "@/lib/artist";
import { previousPath } from "@/lib/navHistory";
import { isTrailRoot, isTransient, nextTrail, sectionRoot, sectionOf, tidyCrumbs, serverTrail, setPageLabel, subscribeTrail, trailSnapshot, type PageLabel } from "@/lib/trail";
import { Icon } from "./icons";

export interface Crumb { label: string; href: string }

/** The trail store: the path taken (full paths) and each page's own name. */
export function useTrailState() {
  return useSyncExternalStore(subscribeTrail, trailSnapshot, serverTrail);
}

/**
 * The page on screen names itself: the phone's top bar shows it, and it becomes a crumb on the pages reached from here.
 * `sub` is its current tab when that isn't the first one (Deep End › Setlist › the song). PageHeader and PageTitle call
 * this; a page with its own hand-built heading calls it directly.
 */
export function usePageLabel(label: string | undefined, sub?: PageLabel["sub"]) {
  const path = usePathname();
  const subLabel = sub?.label, subHref = sub?.href;
  useEffect(() => {
    if (label) setPageLabel(path, { label, ...(subLabel && subHref ? { sub: { label: subLabel, href: subHref } } : {}) });
  }, [path, label, subLabel, subHref]);
}

/** The page the nav highlights: where the trail began (Shows, Booking), so the nav and the crumbs agree. Full paths. */
export function useSectionPath(): string {
  const path = usePathname();
  const full = useHref();
  const { trail } = useTrailState();
  const prefix = full("/shows").slice(0, -"/shows".length);
  const rel = (p: string) => (prefix && p.startsWith(prefix) ? p.slice(prefix.length) || "/" : p);
  return sectionRoot(trail, path, (p) => isTrailRoot(rel(p)), (p) => isTransient(rel(p)));
}

/** The words for a path no page has named yet: its last segment, capitalized. */
const guess = (path: string) => {
  const last = decodeURIComponent(path.split("/").filter(Boolean).pop() ?? "");
  return last ? last[0]!.toUpperCase() + last.slice(1).replace(/-/g, " ") : "Back";
};

/**
 * The crumbs before the page on screen: the way the person actually came (see lib/trail), or, opened from a link with no
 * trail (a new tab, a shared link), the page's fixed `parents`. Hrefs are full paths.
 */
export function useCrumbs(parents: Crumb[] = []): Crumb[] {
  const path = usePathname();
  const full = useHref();
  const { trail, labels } = useTrailState();
  const prefix = full("/shows").slice(0, -"/shows".length); // "/artists/{slug}"
  const rel = (p: string) => (prefix && p.startsWith(prefix) ? p.slice(prefix.length) || "/" : p);
  // Shell records the path after the page's first render: until then, the trail it is about to have.
  const t = trail[trail.length - 1] === path ? trail : nextTrail(trail, path, (p) => isTrailRoot(rel(p)));
  const before = t.slice(0, -1);
  if (!before.length) return tidyCrumbs(parents.map((c) => ({ label: c.label, href: full(c.href) })));
  const out: Crumb[] = [];
  const section = sectionOf(rel(before[0]!));
  if (section && full(section.href) !== before[0]) out.push({ label: section.label, href: full(section.href) });
  // A fixed parent the page knows (its BackLink) on the same page keeps that link's state, e.g. ?seg=writing or ?tab=money.
  const known = new Map(parents.map((c) => { const h = full(c.href); return [h.split("?")[0]!, h] as const; }));
  for (const p of before) {
    const l = labels[p];
    out.push({ label: l?.label ?? guess(p), href: l?.sub ? p : known.get(p) ?? p });
    if (l?.sub) out.push({ label: l.sub.label, href: l.sub.href });
  }
  return tidyCrumbs(out);
}

/**
 * Where this page sits: the path taken to it, then the page itself. Desktop only: a phone has the top bar's back arrow.
 * A crumb for the page just before this one goes back through history, so a list comes back with its filters and scroll.
 * More than five crumbs fold the middle into "…".
 */
export function Breadcrumbs({ current, parents, testid = "breadcrumbs" }: { /** The page's own name, plain text; nothing when it has none. */ current?: string; parents?: Crumb[]; testid?: string }) {
  const crumbs = useCrumbs(parents);
  const router = useRouter();
  if (!crumbs.length) return null;
  const shown: (Crumb | null)[] = crumbs.length > 4 ? [crumbs[0]!, null, ...crumbs.slice(-3)] : crumbs;
  const last = crumbs[crumbs.length - 1]!;
  return (
    <nav aria-label="Breadcrumb" data-testid={testid} className="hidden flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-muted tablet:flex">
      {shown.map((c, n) => (
        <span key={n} className="flex min-w-0 items-center gap-2">
          {c ? (
            <NextLink href={c.href} className="max-w-[28ch] truncate text-muted no-underline hover:text-accent hover:underline" data-testid={`${testid}-${n}`}
              onClick={(e) => {
                if (c !== last || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                // Back through history when the crumb is the page just left, so a list keeps its filters and scroll; a crumb
                // that names a state (?tab=) is followed instead, as BackLink does.
                const [cPath, cQuery] = c.href.split("?");
                if (previousPath() !== cPath || cQuery) return;
                e.preventDefault();
                router.back();
              }}>{c.label}</NextLink>
          ) : <span aria-hidden>…</span>}
          <span aria-hidden><Icon name="chevronRight" size={14} /></span>
        </span>
      ))}
      {current && <span aria-current="page" className="min-w-0 truncate text-ink" data-testid={`${testid}-current`}>{current}</span>}
    </nav>
  );
}
