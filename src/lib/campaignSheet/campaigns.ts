/**
 * All campaigns as a sheet (docs/designs/campaign-sheet section 9): one row per campaign plus Ongoing, which always comes first.
 * Counting is the List's: an active campaign and Ongoing count each pitch toward its home (homeOf); a closed campaign counts its
 * whole history. Pure, so the page and the tests share it.
 */
import { STATUSES, type Status } from "@/lib/booking";
import { homeOf, ONGOING, type CampaignLike, type CampaignPitchLike } from "@/lib/campaigns";
import type { SortValue } from "@/lib/sheet/sort";

export type CampaignState = "active" | "closed" | "always";
export const STATE_LABEL: Record<CampaignState, string> = { active: "Active", closed: "Closed", always: "Always" };
/** The State filter starts here: closed campaigns are one tick away instead of a second table. */
export const DEFAULT_STATES: CampaignState[] = ["active", "always"];
export const CAMPAIGN_FILTER_KEYS = ["state"] as const;

export interface CampaignSheetRow<P> {
  id: string;
  name: string;
  state: CampaignState;
  pitches: readonly P[];
  counts: Readonly<Record<Status, number>>;
  due: number;
  /** Latest lastContactAt in ms; 0 when none. */
  lastContact: number;
  /** createdAt in ms; 0 for Ongoing or when unknown. */
  started: number;
}

type Millis = { toMillis(): number } | undefined | null;
export type SheetCampaign = CampaignLike & { createdAt?: unknown };
export type SheetPitch = CampaignPitchLike & { lastContactAt?: Millis };

const ms = (t: unknown) => (t && typeof (t as { toMillis?: unknown }).toMillis === "function" ? (t as { toMillis(): number }).toMillis() : 0);

/** The rows: Ongoing first, then the campaigns in the order given. `due(p)` says whether a pitch has a follow-up due. */
export function campaignSheetRows<P extends SheetPitch>(campaigns: ReadonlyMap<string, SheetCampaign>, pitches: readonly P[], due: (p: P) => boolean, ongoingName: string): CampaignSheetRow<P>[] {
  const home = new Map<string, P[]>(), history = new Map<string, P[]>();
  for (const p of pitches) {
    const k = homeOf(p, campaigns);
    home.set(k, [...(home.get(k) ?? []), p]);
    if (p.campaignId) history.set(p.campaignId, [...(history.get(p.campaignId) ?? []), p]);
  }
  const row = (id: string, name: string, state: CampaignState, ps: readonly P[], started: number): CampaignSheetRow<P> => {
    const counts = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
    for (const p of ps) if (p.status in counts) counts[p.status as Status]++;
    return { id, name, state, pitches: ps, counts, due: ps.filter(due).length, lastContact: Math.max(0, ...ps.map((p) => ms(p.lastContactAt))), started };
  };
  return [
    row(ONGOING, ongoingName, "always", home.get(ONGOING) ?? [], 0),
    ...[...campaigns.values()].map((c) => row(c.id, c.name, c.status, (c.status === "active" ? home : history).get(c.id) ?? [], ms(c.createdAt))),
  ];
}

/** The sheet's column keys: Campaign, State, Pitches, a count per status, Follow-ups due, Last contact, Started. */
export const CAMPAIGN_SHEET_KEYS = ["name", "state", "pitches", ...STATUSES, "due", "lastContact", "started"] as const;
export type CampaignSheetKey = (typeof CAMPAIGN_SHEET_KEYS)[number];
export const isStatusKey = (k: string): k is Status => (STATUSES as readonly string[]).includes(k);

/** What a cell sorts by: counts and dates by value, the name as text; State in Active, Closed order. */
export function campaignSortValue(r: CampaignSheetRow<unknown>, key: string): SortValue {
  if (key === "name") return r.name;
  if (key === "state") return ["always", "active", "closed"].indexOf(r.state);
  if (key === "pitches") return r.pitches.length;
  if (key === "due") return r.due;
  if (key === "lastContact") return r.lastContact || null;
  if (key === "started") return r.started || null;
  if (isStatusKey(key)) return r.counts[key];
  return null;
}

/** The rows in order: Ongoing stays first whatever the sort; the rest sorted by `sorted`. */
export function ongoingFirst<R extends { id: string }>(rows: readonly R[], sorted: (rest: readonly R[]) => R[]): R[] {
  const ongoing = rows.filter((r) => r.id === ONGOING);
  return [...ongoing, ...sorted(rows.filter((r) => r.id !== ONGOING))];
}

/** Where ⌘Enter on a status count goes: the campaign's sheet, filtered to that status. */
export function campaignHref(id: string, status?: Status): string {
  const base = id === ONGOING ? "/booking/campaigns/ongoing" : `/booking/campaigns/${id}`;
  return status ? `${base}?view=sheet&status=${status}` : base;
}
