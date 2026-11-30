/**
 * Sorting a sheet by one column (campaign sheet, docs/designs/campaign-sheet section 6). A header click sorts ascending, again
 * descending, a third time back to Name. Text sorts by localeCompare ignoring case and accents, everything else (dates as
 * YYYY-MM-DD, ranks, counts) by value; an array compares item by item (Follow-up: state, then date). Blanks sort last both ways
 * and ties fall back to the row's name. The sort lives in `?sort=key` / `?sort=-key`; an old campaign link's `?by=` is read once.
 */

/** What a cell sorts by: null or "" is blank. */
export type SortValue = string | number | null | undefined | readonly (string | number | null | undefined)[];
export type SortKind = "text" | "value";
export interface SheetSort { key: string; dir: "asc" | "desc" }

const blank = (v: SortValue): boolean => v === null || v === undefined || v === "" || (Array.isArray(v) && (v.length === 0 || blank(v[0])));
const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

function cmp(a: SortValue, b: SortValue, kind: SortKind): number {
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = (Array.isArray(a) ? a : [a]) as readonly SortValue[], y = (Array.isArray(b) ? b : [b]) as readonly SortValue[];
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const bx = blank(x[i]), by = blank(y[i]);
      if (bx || by) { if (bx && by) continue; return bx ? 1 : -1; }
      const c = cmp(x[i], y[i], kind);
      if (c) return c;
    }
    return 0;
  }
  if (kind === "text" && typeof a === "string" && typeof b === "string") return collator.compare(a, b);
  return a! < b! ? -1 : a! > b! ? 1 : 0;
}

/** Compares two values: blanks last whichever way it sorts. */
export function compareValues(a: SortValue, b: SortValue, kind: SortKind, dir: "asc" | "desc" = "asc"): number {
  const ba = blank(a), bb = blank(b);
  if (ba || bb) return ba && bb ? 0 : ba ? 1 : -1;
  const c = cmp(a, b, kind);
  return dir === "asc" ? c : -c;
}

/**
 * The rows in sort order. `value(row, key)` and `kind(key)` come from the column registry; `name(row)` breaks ties (A–Z).
 * No sort is Name ascending. Stable, so groups land where their first row sorts.
 */
export function sortRows<R>(rows: readonly R[], sort: SheetSort | null, value: (r: R, key: string) => SortValue, kind: (key: string) => SortKind, name: (r: R) => string): R[] {
  const byName = (a: R, b: R) => collator.compare(name(a), name(b));
  if (!sort) return [...rows].sort(byName);
  const k = kind(sort.key);
  return [...rows].sort((a, b) => compareValues(value(a, sort.key), value(b, sort.key), k, sort.dir) || byName(a, b));
}

/** What a header click does: a new column sorts ascending, the same column flips to descending, a third click goes back to none. */
export function nextSort(cur: SheetSort | null, key: string): SheetSort | null {
  if (!cur || cur.key !== key) return { key, dir: "asc" };
  return cur.dir === "asc" ? { key, dir: "desc" } : null;
}

/** Today's Sort by choices (`?by=`, lib/campaignTable.ts) as sheet sorts; Next step sorted by its date, the sheet's Due. */
const OLD_BY: Record<string, SheetSort | null> = {
  name: null, applyBy: { key: "applyBy", dir: "asc" }, appOpens: { key: "appOpens", dir: "asc" },
  initial: { key: "initial", dir: "asc" }, nextStep: { key: "due", dir: "asc" },
};

/** The sort in the address: `?sort=`, else an old `?by=`. Keys not in `keys` are ignored (no sort). */
export function readSort(params: URLSearchParams, keys: readonly string[]): SheetSort | null {
  const s = params.get("sort");
  if (s !== null) {
    const desc = s.startsWith("-"), key = desc ? s.slice(1) : s;
    return keys.includes(key) ? { key, dir: desc ? "desc" : "asc" } : null;
  }
  const by = params.get("by");
  const old = by !== null ? OLD_BY[by] : undefined;
  return old && keys.includes(old.key) ? old : null;
}

/** Writes the sort into `params` (a copy): `sort=key` or `sort=-key`, nothing for none; an old `by` is dropped. */
export function writeSort(params: URLSearchParams, sort: SheetSort | null): URLSearchParams {
  const out = new URLSearchParams(params);
  out.delete("by");
  if (sort) out.set("sort", sort.dir === "desc" ? `-${sort.key}` : sort.key); else out.delete("sort");
  return out;
}
