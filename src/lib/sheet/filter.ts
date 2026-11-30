/**
 * A sheet's column filters (campaign sheet, docs/designs/campaign-sheet section 6): each filtered column keeps a set of values to
 * show, and the filters AND together. A row can carry several values in one column (a promoter's towns): it is shown when any of
 * them is ticked. A row with none has the blank value, "(Blank)" in a menu. Counts for a column's menu are taken over the rows
 * the *other* filters leave, the way a spreadsheet does.
 *
 * In the address each filter is its column key with the values joined by commas (`?status=idea,toPitch&city=Boulder`). A column
 * with a default (Status starts on the open statuses) writes nothing while it is on the default, and `*` once every value is
 * shown, so a cleared filter survives a reload.
 */

/** The blank value: a row with nothing in that column. */
export const BLANK = "";
const BLANK_PARAM = "(blank)";
const ANY = "*";
const NONE = "(none)";

/** Column key → the values shown. A column not in it isn't filtered. */
export type Filters = Readonly<Record<string, readonly string[]>>;
/** A row's values in a column; [] is blank. */
export type ValuesOf<R> = (row: R, key: string) => readonly string[];

const valuesOrBlank = <R>(row: R, key: string, values: ValuesOf<R>) => { const v = values(row, key); return v.length ? v : [BLANK]; };

/** Whether a row passes every filter (but `except`, for a column's own menu counts). */
export function passes<R>(row: R, filters: Filters, values: ValuesOf<R>, except?: string): boolean {
  for (const [key, shown] of Object.entries(filters)) {
    if (key === except) continue;
    if (!valuesOrBlank(row, key, values).some((v) => shown.includes(v))) return false;
  }
  return true;
}

export const applyFilters = <R>(rows: readonly R[], filters: Filters, values: ValuesOf<R>): R[] => rows.filter((r) => passes(r, filters, values));

/**
 * A column menu's values with how many rows have each, over the rows the other filters leave. Each row counts once per value.
 * Blank last; the rest in `order` (a value's rank, e.g. Status order) or A–Z.
 */
export function valueCounts<R>(rows: readonly R[], key: string, filters: Filters, values: ValuesOf<R>, order?: (v: string) => number): { value: string; n: number }[] {
  const by = new Map<string, number>();
  for (const r of rows) {
    if (!passes(r, filters, values, key)) continue;
    for (const v of new Set(valuesOrBlank(r, key, values))) by.set(v, (by.get(v) ?? 0) + 1);
  }
  const rank = order ?? (() => 0);
  return [...by].map(([value, n]) => ({ value, n }))
    .sort((a, b) => Number(a.value === BLANK) - Number(b.value === BLANK) || rank(a.value) - rank(b.value) || a.value.localeCompare(b.value, "en", { sensitivity: "base" }));
}

/** Ticks or unticks one value. With no filter on the column yet, `all` (every value its menu shows) is the starting set. */
export function toggleValue(filters: Filters, key: string, value: string, all: readonly string[]): Filters {
  const cur = filters[key] ?? all;
  const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
  return { ...filters, [key]: next };
}

/** Takes a column's filter off: every value shows. */
export function clearFilter(filters: Filters, key: string): Filters {
  return Object.fromEntries(Object.entries(filters).filter(([k]) => k !== key));
}

const enc = (v: string) => (v === BLANK ? BLANK_PARAM : v.replace(/%/g, "%25").replace(/,/g, "%2C"));
const dec = (v: string) => (v === BLANK_PARAM ? BLANK : v.replace(/%2C/gi, ",").replace(/%25/g, "%"));
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v) => b.includes(v));

/** The filters in the address, for the columns in `keys`; a column missing from the address takes its default, if it has one. */
export function readFilters(params: URLSearchParams, keys: readonly string[], defaults: Filters = {}): Filters {
  const out: Record<string, readonly string[]> = {};
  for (const key of keys) {
    const p = params.get(key);
    if (p === null) { if (defaults[key]) out[key] = defaults[key]; continue; }
    if (p === ANY) continue;
    out[key] = p === NONE ? [] : p.split(",").map(dec);
  }
  return out;
}

/** Writes the filters into `params` (a copy) for the columns in `keys`; a column on its default writes nothing. */
export function writeFilters(params: URLSearchParams, filters: Filters, keys: readonly string[], defaults: Filters = {}): URLSearchParams {
  const out = new URLSearchParams(params);
  for (const key of keys) {
    const f = filters[key], d = defaults[key];
    if (f === undefined) { if (d) out.set(key, ANY); else out.delete(key); continue; }
    if (d && sameSet(f, d)) { out.delete(key); continue; }
    out.set(key, f.length ? f.map(enc).join(",") : NONE);
  }
  return out;
}
