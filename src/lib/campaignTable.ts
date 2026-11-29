/** A campaign page's Sort by and its Website / Contact info filters (Jeff, 2026-11-28). */
import type { CampaignColumn } from "@/schema/campaigns";

export const CAMPAIGN_SORTS = [
  ["name", "Name"],
  ["applyBy", "Apply by"],
  ["appOpens", "Applications open"],
  ["initial", "Initial email"],
  ["nextStep", "Next step"],
] as const;
export type CampaignSort = (typeof CAMPAIGN_SORTS)[number][0];
export const isCampaignSort = (s: string | null): s is CampaignSort => CAMPAIGN_SORTS.some(([k]) => k === s);

/** "" any, "has" or "missing". */
export type HasFilter = "" | "has" | "missing";
export const hasMatch = (f: HasFilter, has: boolean) => !f || (f === "has") === has;

export interface SortableRow { name: string; deadline?: { date: string }; appOpens?: { date: string }; pitch?: { nextStep?: { due?: string } | null } }

/**
 * Rows in the picked order. Names go A–Z; a date sort puts the soonest first and the rows with no such date last, by name.
 * `initial` reads a row's initial-email date (it comes from the email threads, so the page passes it in). Stable, so promoter
 * groups still land where their first venue sorts.
 */
export function sortCampaignRows<R extends SortableRow>(rows: readonly R[], by: CampaignSort, initial: (r: R) => string | undefined = () => undefined): R[] {
  const date = (r: R): string | undefined => by === "applyBy" ? r.deadline?.date : by === "appOpens" ? r.appOpens?.date
    : by === "initial" ? initial(r) : by === "nextStep" ? r.pitch?.nextStep?.due ?? undefined : undefined;
  const byName = (a: R, b: R) => a.name.localeCompare(b.name);
  if (by === "name") return [...rows].sort(byName);
  return [...rows].sort((a, b) => {
    const x = date(a), y = date(b);
    if (x && y) return x.localeCompare(y) || byName(a, b);
    if (x || y) return x ? -1 : 1;
    return byName(a, b);
  });
}

/** The site's small icon (Google's favicon service), or null when the website isn't a usable address. */
export function faviconUrl(website: string | undefined): string | null {
  const host = siteHost(website);
  return host ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=32` : null;
}

/** The link a site icon opens: the website with https:// added when it has no scheme. */
export function siteHref(website: string | undefined): string | null {
  const w = website?.trim();
  if (!w || !siteHost(w)) return null;
  return /^https?:\/\//i.test(w) ? w : `https://${w}`;
}

function siteHost(website: string | undefined): string | null {
  const w = website?.trim();
  if (!w) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(w) ? w : `https://${w}`);
    return u.hostname.includes(".") ? u.hostname : null;
  } catch {
    return null;
  }
}

/** A campaign page's column choices, after Name (Jeff, 2026-11-28): set per campaign with ⋮ → Columns (campaigns.setColumns). */
export const CAMPAIGN_COLUMNS: readonly (readonly [CampaignColumn, string])[] = [
  ["appOpens", "Applications open"],
  ["applyBy", "Apply by"],
  ["dates", "Festival dates"],
  ["initial", "Initial email"],
  ["followUp", "Follow-up"],
  ["status", "Status"],
  ["nextStep", "Next step"],
  ["email", "Email"],
  ["phone", "Phone"],
];
export const DEFAULT_CAMPAIGN_COLUMNS: readonly CampaignColumn[] = ["initial", "followUp", "status", "nextStep"];
export const columnLabel = (k: CampaignColumn) => CAMPAIGN_COLUMNS.find(([c]) => c === k)?.[1] ?? k;
/** A campaign's columns: its own list, or the default. Unknown keys are dropped. */
export const campaignColumns = (c?: { columns?: readonly string[] } | null): CampaignColumn[] =>
  (c?.columns ?? DEFAULT_CAMPAIGN_COLUMNS).filter((k): k is CampaignColumn => CAMPAIGN_COLUMNS.some(([x]) => x === k));

/** Move one column up (-1) or down (+1) in the list. */
export function moveColumn(cols: readonly CampaignColumn[], k: CampaignColumn, by: -1 | 1): CampaignColumn[] {
  const i = cols.indexOf(k), j = i + by;
  if (i < 0 || j < 0 || j >= cols.length) return [...cols];
  const out = [...cols];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}
