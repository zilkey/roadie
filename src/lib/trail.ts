/**
 * The path the person actually took to the page on screen, for the breadcrumbs (desktop) and the page's own name, for the
 * phone's top bar. Shell records every pathname; each page names itself (PageHeader, PageTitle or usePageLabel).
 *
 * The trail is the in-app drill-down: a section's own page (a main-nav page, or a Booking, Money or Settings sub-page)
 * starts it afresh, a page already on it cuts it back to that page (going up or back), and any other page is added to
 * the end. So a song reads Shows › Deep End › Setlist › Low Light from a show, Rehearsals › Oct 20 › Low Light from a
 * rehearsal, and Songs › Low Light from the songs list. It lives in sessionStorage, so a reload keeps it; a page loaded
 * any other way than by a click in the app (a pasted link, a bookmark, a new tab) starts a trail of its own.
 */
export interface PageLabel {
  label: string;
  /** The page's current tab, when it isn't the first one: a crumb of its own after the page (Deep End › Setlist). */
  sub?: { label: string; href: string };
}

/** The trail keeps this many pages: a long wander reads as its last few steps. */
const MAX = 8;

/**
 * Pages you pass through, not places you stay: an email thread or its compose and search screens. They show the trail that
 * led to them, but never join it, so the page after them doesn't list "Email" between two of the same record.
 */
export function isTransient(rel: string): boolean {
  const p = rel.split("?")[0]!.replace(/\/$/, "");
  return /^\/booking\/email(\/|$)/.test(p) || p.endsWith("/new");
}

/** The crumbs without repeats: the same address twice keeps its first, and neighbours with one name (a venue and its pitch) keep the later. */
export function tidyCrumbs<T extends { label: string; href: string }>(crumbs: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const c of crumbs) {
    const key = c.href.split("?")[0]!;
    if (seen.has(key)) continue;
    seen.add(key);
    if (out.length && out[out.length - 1]!.label === c.label) out[out.length - 1] = c;
    else out.push(c);
  }
  // The same label and address twice, however far apart.
  return out.filter((c, i) => out.findIndex((x) => x.label === c.label && x.href === c.href) === i);
}

/**
 * The kind of record a page is: its address without the last segment (/booking/venues/v1 and /booking/venues/v2 are both
 * "/booking/venues"). Two pages of one kind are siblings.
 */
export function recordKind(path: string): string {
  return path.split("?")[0]!.replace(/\/$/, "").replace(/\/[^/]+$/, "");
}

/**
 * The trail after landing on `path` (artist-relative or full, as long as it's always the same kind; `isRoot` says whether a
 * path of that kind starts a trail). A root starts afresh; a page already on the trail cuts it back to that page; a sibling of
 * the page just left (venue to venue, pitch to pitch) takes its place instead of nesting under it; anything else is added.
 */
export function nextTrail(trail: readonly string[], path: string, isRoot: (path: string) => boolean): string[] {
  if (isRoot(path)) return [path];
  const at = trail.lastIndexOf(path);
  if (at >= 0) return trail.slice(0, at + 1);
  const last = trail[trail.length - 1];
  if (last !== undefined && !isRoot(last) && recordKind(last) === recordKind(path)) return [...trail.slice(0, -1), path];
  return [...trail, path].slice(-MAX);
}

/**
 * The section the page on screen belongs to, for the nav highlight: the page that started the trail (Shows, Booking, Money),
 * so the nav and the crumbs always agree. A page you pass through (email) or a trail whose start was cut off is its own section.
 */
export function sectionRoot(trail: readonly string[], path: string, isRoot: (path: string) => boolean, transient: (path: string) => boolean = () => false): string {
  if (transient(path)) return path;
  const t = nextTrail(trail, path, isRoot);
  return t[0] !== undefined && isRoot(t[0]) ? t[0] : path;
}

/** Booking, Money and Settings sub-pages are the start of a trail, like the main-nav pages. `rel` is artist-relative. */
const SECTION_PAGES = [
  /^\/booking\/(campaigns|pitches|venues|festivals|promoters|calendars|acts|network|templates)$/,
  /^\/booking\/campaigns\/[^/]+$/,
  /^\/money\/(projects|years|shows|categories|people)$/,
  /^\/money\/taxes\/[^/]+$/,
  /^\/admin\/[^/]+$/,
  /^\/posts\/photos$/,
];
export function isTrailRoot(rel: string): boolean {
  const p = rel.split("?")[0]!.replace(/\/$/, "") || "/";
  if (p.split("/").filter(Boolean).length <= 1) return true;
  return SECTION_PAGES.some((r) => r.test(p));
}

/** The section a sub-page belongs to, shown as the first crumb when the trail starts on a sub-page (Money › By year). */
export function sectionOf(rel: string): { label: string; href: string } | undefined {
  if (/^\/booking\/./.test(rel)) return { label: "Booking", href: "/booking" };
  if (/^\/money\/./.test(rel)) return { label: "Money", href: "/money" };
  if (/^\/admin\/./.test(rel) && !rel.startsWith("/admin/artist")) return { label: "Settings", href: "/admin/artist" };
  return undefined;
}

// ---- the store (client only) ----

const KEY = "roadie:trail";
interface State { trail: string[]; labels: Record<string, PageLabel> }
let state: State = { trail: [], labels: {} };
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const s = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as State | null;
    if (s && Array.isArray(s.trail) && s.labels && typeof s.labels === "object") state = { trail: s.trail.slice(-MAX), labels: s.labels };
  } catch { /* a bad entry: start over */ }
}
function save() {
  try {
    // Keep only the labels the trail still needs, plus a few recent ones.
    const keep = new Set([...state.trail, ...Object.keys(state.labels).slice(-40)]);
    const labels = Object.fromEntries(Object.entries(state.labels).filter(([k]) => keep.has(k)));
    state = { ...state, labels };
    window.sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch { /* private mode or full: the trail still works for this page load */ }
}

let fresh = false;
/** False until the first page of this page load is recorded: a hard load (a pasted link, a bookmark, a new tab) isn't an in-app click. */
let entered = false;
/**
 * The next page starts a trail of its own: you got there from search, Ask Roadie or a nav click, not by drilling down from
 * the page you were on. Call it just before navigating.
 */
export function startFreshTrail() { fresh = true; }

/** Shell calls this with each full pathname. `rel` is the same path without the artist prefix. Create forms aren't recorded. */
export function recordTrail(path: string, rel: string) {
  load();
  if (isTransient(rel)) return;
  const prefix = path.endsWith(rel) ? path.slice(0, path.length - rel.length) : "";
  // The load itself didn't come from a click in the app (a pasted link or bookmark): whatever the session had stored is stale, so
  // the page starts a trail of its own. A reload of the page the trail ends on keeps it.
  const hardLoad = !entered && state.trail[state.trail.length - 1] !== path;
  entered = true;
  const trail = fresh || hardLoad ? [path] : nextTrail(state.trail, path, (p) => isTrailRoot(prefix && p.startsWith(prefix) ? p.slice(prefix.length) || "/" : p));
  fresh = false;
  if (trail.length === state.trail.length && trail.every((p, i) => p === state.trail[i])) return;
  state = { ...state, trail };
  save();
  emit();
}

/** A page names itself (and its tab). Called from an effect, so it is only ever the page on screen. */
export function setPageLabel(path: string, label: PageLabel) {
  load();
  const was = state.labels[path];
  if (was && was.label === label.label && was.sub?.label === label.sub?.label && was.sub?.href === label.sub?.href) return;
  state = { ...state, labels: { ...state.labels, [path]: label } };
  save();
  emit();
}

export function subscribeTrail(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }
export function trailSnapshot(): State { load(); return state; }
const EMPTY: State = { trail: [], labels: {} };
export const serverTrail = () => EMPTY;

/** For tests: start over. */
export function resetTrail() { state = { trail: [], labels: {} }; loaded = true; entered = true; fresh = false; emit(); }
/** For tests: the next page is the first of a page load, as after a hard load with the session's trail still stored. */
export function simulateHardLoad() { entered = false; }

// ---- the section on screen (Booking, Money, Settings), for the phone's top bar ----

export interface SectionMenu { path: string; /** The section's name while its drill-down list is up, else null. */ menu: string | null; /** The section's name. */ section: string | null }
let section: SectionMenu | null = null;
const sectionListeners = new Set<() => void>();
/** SectionLayout says which section the page on screen is in, and whether its list is showing. `null`s clear it. */
export function setSectionMenu(path: string, menu: string | null, name: string | null) {
  if (!name) { if (section?.path === path) { section = null; sectionListeners.forEach((l) => l()); } return; }
  if (section && section.path === path && section.menu === menu && section.section === name) return;
  section = { path, menu, section: name };
  sectionListeners.forEach((l) => l());
}
export function subscribeSection(l: () => void) { sectionListeners.add(l); return () => { sectionListeners.delete(l); }; }
export const sectionSnapshot = () => section;
export const serverSection = () => null;
