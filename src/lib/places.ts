/** An address as one comparable string: no case, punctuation or country ("742 Evergreen Terrace, Denver, CO, USA" = "742 evergreen terrace denver co"). */
export const addressKey = (a: string) => a.toLowerCase().replace(/,?\s*(usa|united states( of america)?)\s*$/, "").replace(/[^a-z0-9]+/g, " ").trim();

/**
 * What a place picker lists: one row per place, a bare address left out when a named place has it (the venue and its street address
 * are the same row), and no bandmate's home address (that stays on their profile and the gas form) unless `allowHomes` (the home fields).
 */
export function pickerPlaces<T extends { name?: string; address: string }>(found: T[], homes: Set<string>, allowHomes = false): T[] {
  const named = new Set(found.filter((x) => x.name?.trim()).map((x) => addressKey(x.address)));
  const seen = new Set<string>();
  return found.filter((x) => {
    const addr = addressKey(x.address);
    if (!allowHomes && homes.has(addr)) return false;
    if (!x.name?.trim() && named.has(addr)) return false;
    const k = `${(x.name ?? "").trim().toLowerCase()}|${addr}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

