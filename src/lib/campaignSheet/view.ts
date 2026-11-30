/**
 * Which view a campaign page opens in (docs/designs/campaign-sheet section 2): `?view=sheet` or `?view=list` in the address wins
 * for that load (so a link opens the same view) without changing the saved choice; else the person's saved choice
 * (userPrefs/{uid}.campaignView[artistId]); else List, so nobody's page changes until they pick.
 */
export type CampaignView = "list" | "sheet";
const isView = (v: unknown): v is CampaignView => v === "list" || v === "sheet";

export function pickView(saved: unknown, param: string | null): CampaignView {
  if (isView(param)) return param;
  return isView(saved) ? saved : "list";
}

/** The address when the view is switched: neither view's params carry over to the other; the search (`q`) and `?campaign=` do. */
export function switchedSearch(search: string): string {
  const cur = new URLSearchParams(search), out = new URLSearchParams();
  for (const k of ["q", "campaign"]) { const v = cur.get(k); if (v !== null) out.set(k, v); }
  const t = out.toString();
  return t ? `?${t}` : "";
}
