/**
 * Which view a campaign page opens in (docs/designs/campaign-sheet section 2): `?view=sheet` or `?view=list` in the address wins
 * for that load (so a link opens the same view) without changing the saved choice; else the person's saved choice
 * (userPrefs/{uid}.campaignView[artistId]); else List, so nobody's page changes until they pick.
 */
export type CampaignView = "list" | "sheet";
const isView = (v: unknown): v is CampaignView => v === "list" || v === "sheet";

export function pickView(saved: unknown, param: string | null, fallback: CampaignView = "list", phone = false): CampaignView {
  if (isView(param)) return param;
  // A phone has no room for a spreadsheet (only the Name column fits): it shows the cards, whatever a desktop saved.
  if (phone) return "list";
  return isView(saved) ? saved : fallback;
}

/**
 * What a campaign page opens in until the person picks: the Spreadsheet on a desktop (like every list's grid), the List on a
 * phone, or the person's "*" list choice (src/lib/listView.ts) when they made one: grid -> Spreadsheet, list -> List.
 */
export function defaultView(phone: boolean, any: "grid" | "list" | undefined): CampaignView {
  if (any) return any === "grid" ? "sheet" : "list";
  return phone ? "list" : "sheet";
}

/** The address when the view is switched: neither view's params carry over to the other; the search (`q`) and `?campaign=` do. */
export function switchedSearch(search: string): string {
  const cur = new URLSearchParams(search), out = new URLSearchParams();
  for (const k of ["q", "campaign"]) { const v = cur.get(k); if (v !== null) out.set(k, v); }
  const t = out.toString();
  return t ? `?${t}` : "";
}
