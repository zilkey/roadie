/**
 * What a person remembers about one list page (Grid view on every list): grid or list, which columns show and in what order,
 * and how rows are grouped. Stored per person, per band and per page at userPrefs/{uid}.listViews[artistId][pageKey], so it
 * follows them across devices. Phones never read `view`: they always get cards. Pure, so it is tested without React.
 *
 * `order` is every column key the person has arranged, `hidden` the ones they switched off; a column that is in neither (one
 * added since, or a custom field) takes its place where the page declares it and shows unless the page starts it off. The
 * page key "*" holds a person's choice for every page they haven't chosen for (the e2e seed uses it to start in List).
 */
export type ListViewMode = "grid" | "list";
export interface ListViewPrefs { view?: ListViewMode; order?: string[]; hidden?: string[]; /** A group key, or "none". */ groupBy?: string }
export const ALL_PAGES = "*";
/** The grid is the default wherever the room allows it. */
export const DEFAULT_VIEW: ListViewMode = "grid";

const strings = (v: unknown, max = 80): string[] | undefined =>
  Array.isArray(v) ? [...new Set(v.filter((k): k is string => typeof k === "string" && k.length > 0 && k.length <= 80))].slice(0, max) : undefined;

/** One page's saved choice, cleaned: anything that isn't what we write is dropped. */
export function cleanPrefs(v: unknown): ListViewPrefs {
  if (!v || typeof v !== "object") return {};
  const o = v as Record<string, unknown>;
  const out: ListViewPrefs = {};
  if (o.view === "grid" || o.view === "list") out.view = o.view;
  const order = strings(o.order), hidden = strings(o.hidden);
  if (order) out.order = order;
  if (hidden) out.hidden = hidden;
  if (typeof o.groupBy === "string" && o.groupBy && o.groupBy.length <= 40) out.groupBy = o.groupBy;
  return out;
}

/** Every page's choice in one band, from the userPrefs document's data. */
export function readListViews(data: unknown, artistId: string): Record<string, ListViewPrefs> {
  const band = (data as { listViews?: Record<string, unknown> } | undefined)?.listViews?.[artistId];
  if (!band || typeof band !== "object") return {};
  return Object.fromEntries(Object.entries(band as Record<string, unknown>).map(([page, v]) => [page, cleanPrefs(v)]));
}

/** What a page shows: its own saved choice, with the person's "*" choice behind it for the view. */
export function effectivePrefs(all: Record<string, ListViewPrefs>, page: string): ListViewPrefs {
  const own = all[page] ?? {}, any = all[ALL_PAGES] ?? {};
  return { ...own, view: own.view ?? any.view };
}

/** `patch` laid over what was saved: a field that is present replaces; an absent one stays. */
export function mergePrefs(cur: ListViewPrefs | undefined, patch: ListViewPrefs): ListViewPrefs {
  return cleanPrefs({ ...cleanPrefs(cur), ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) });
}

export interface ColumnShape { key: string; /** Fixed columns have no say: always shown, never in the menu. */ fixed?: boolean; /** Starts switched off. */ off?: boolean }

/**
 * The columns a page shows, in order: the saved `order` first (keys the page no longer has are dropped), then columns the
 * person never arranged, each after the column that precedes it on the page. `menu` is the same list with the switched-off
 * ones kept in their place, for the Columns menu. Fixed columns stay out of both orders' reshuffling (they keep their own
 * place on the page).
 */
export function arrange<C extends ColumnShape>(cols: readonly C[], prefs: ListViewPrefs | undefined): { shown: C[]; menu: { col: C; on: boolean }[] } {
  const byKey = new Map(cols.map((c) => [c.key, c]));
  const movable = cols.filter((c) => !c.fixed);
  const saved = (prefs?.order ?? []).filter((k) => byKey.get(k) && !byKey.get(k)!.fixed);
  const placed = new Set(saved);
  const order = [...saved];
  // A column the person never arranged goes right after the movable column that precedes it on the page.
  movable.forEach((c, i) => {
    if (placed.has(c.key)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) { const k = order.indexOf(movable[j].key); if (k >= 0) { at = k + 1; break; } }
    order.splice(at, 0, c.key);
    placed.add(c.key);
  });
  const hidden = new Set(prefs?.hidden ?? []);
  const arranged = new Set(prefs?.order ?? []);
  // A column that starts off shows only once the person has arranged (and so switched on) the columns.
  const on = (c: C) => !hidden.has(c.key) && (!c.off || arranged.has(c.key));
  // Slot the arranged columns into the places the movable ones had on the page; fixed columns keep theirs.
  let n = 0;
  const all = cols.map((c) => (c.fixed ? c : byKey.get(order[n++])!));
  return { shown: all.filter((c) => c.fixed || on(c)), menu: all.filter((c) => !c.fixed).map((c) => ({ col: c, on: on(c) })) };
}

/** `key` one place earlier (-1) or later (+1) among the `keys` (the Columns menu's keyboard way, the header's Move left / right). */
export function moveKey(keys: readonly string[], key: string, by: -1 | 1): string[] {
  const i = keys.indexOf(key), j = i + by;
  if (i < 0 || j < 0 || j >= keys.length) return [...keys];
  const out = [...keys];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** Drag `from` onto `to`: it takes `to`'s place and the ones between shift over. */
export function dropKey(keys: readonly string[], from: string, to: string): string[] {
  const i = keys.indexOf(from), j = keys.indexOf(to);
  if (i < 0 || j < 0 || i === j) return [...keys];
  const out = [...keys];
  out.splice(i, 1);
  out.splice(j, 0, from);
  return out;
}

/** The prefs patch for a new order of the menu's columns (all of them, on or off) and which are on. */
export function orderPatch(menuKeys: readonly string[], on: ReadonlySet<string>): Pick<ListViewPrefs, "order" | "hidden"> {
  return { order: [...menuKeys], hidden: menuKeys.filter((k) => !on.has(k)) };
}

/** `key` and its neighbour among `shown` (the columns on screen) swap places in the whole `menuKeys` order: Move left / right skips hidden columns. */
export function swapWithNeighbour(menuKeys: readonly string[], shown: readonly string[], key: string, by: -1 | 1): string[] {
  const i = shown.indexOf(key), n = shown[i + by];
  if (i < 0 || n === undefined) return [...menuKeys];
  const a = menuKeys.indexOf(key), b = menuKeys.indexOf(n);
  if (a < 0 || b < 0) return [...menuKeys];
  const out = [...menuKeys];
  [out[a], out[b]] = [out[b], out[a]];
  return out;
}

export interface GroupOf { key: string; label: string; /** Bands sort by this when any row gives one; else they keep the order their first row came in. */ sort?: string }
export interface Band<T> { key: string; label: string; rows: T[] }

/** Rows split into bands by `of`; the rows keep the page's order inside a band. */
export function bandRows<T>(rows: readonly T[], of: (r: T) => GroupOf): Band<T>[] {
  const out = new Map<string, Band<T> & { sort?: string }>();
  for (const r of rows) {
    const g = of(r);
    const b = out.get(g.key) ?? { key: g.key, label: g.label, rows: [], sort: g.sort };
    b.rows.push(r);
    out.set(g.key, b);
  }
  const bands = [...out.values()];
  if (bands.some((b) => b.sort !== undefined)) bands.sort((a, b) => (a.sort ?? "￿").localeCompare(b.sort ?? "￿", "en", { numeric: true }));
  return bands.map(({ key, label, rows }) => ({ key, label, rows }));
}
