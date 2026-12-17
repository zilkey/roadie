/** Pure fan-list logic shared by the server and (later) the pages: city labels, merging, distance. No server or browser imports. */

export const DEFAULT_LIST_WORDING = "Email me about shows and new music. You can unsubscribe at any time.";
/** The group name for fans with no city (counts by city). */
export const NO_CITY = "No city";

export interface CityLike { city: string; state?: string; lat?: number; lng?: number }

/** "Boise, ID", or just "Boise" with no state. */
export const cityLabel = (c: { city: string; state?: string }) => (c.state ? `${c.city}, ${c.state.toUpperCase()}` : c.city);

/** A city typed entirely in lowercase gets each word capitalised ("salt lake city" -> "Salt Lake City"); mixed case is left alone. */
export const titleCity = (c: string) => (c === c.toLowerCase() ? c.replace(/(^|\s)(\S)/g, (_, sp, ch) => sp + ch.toUpperCase()) : c);

/** "Boise, ID" typed in one box -> {city, state}; anything else stays a plain city. The city is title-cased if typed all lowercase, the state uppercased. */
export function parseCity(text: string): { city: string; state?: string } {
  const t = text.replace(/\s+/g, " ").trim();
  const m = /^(.+?)\s*,\s*([A-Za-z]{2})$/.exec(t);
  return m ? { city: titleCity(m[1].trim()), state: m[2].toUpperCase() } : { city: titleCity(t) };
}

const same = (a: string | undefined, b: string | undefined) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
/** The same place: equal city names (any case), and equal states unless one side has none. */
export const sameCity = (a: CityLike, b: CityLike) => same(a.city, b.city) && (!a.state || !b.state || same(a.state, b.state));

/**
 * Add `incoming` cities to `existing`, case-insensitively deduped. A place seen again fills the gaps (state, coordinates) and moves
 * to the end, because the last city is the fan's most recent one.
 */
export function mergeCities(existing: CityLike[], incoming: CityLike[]): CityLike[] {
  const out = existing.map((c) => ({ ...c }));
  for (const n of incoming) {
    const i = out.findIndex((c) => sameCity(c, n));
    if (i < 0) { out.push({ ...n }); continue; }
    const [old] = out.splice(i, 1);
    out.push({
      city: old.city, ...((old.state ?? n.state) ? { state: old.state ?? n.state } : {}),
      ...((old.lat ?? n.lat) !== undefined && (old.lng ?? n.lng) !== undefined ? { lat: old.lat ?? n.lat, lng: old.lng ?? n.lng } : {}),
    });
  }
  return out;
}

/** A CSV field: quoted when it has to be. A leading =, +, - or @ is dropped, so a spreadsheet never reads a signup as a formula. */
const csvField = (v: string) => {
  const t = v.replace(/^[\s=+\-@]+/, "").trim();
  return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
/** The export an email provider imports (Kit's column names): email_address,first_name. Addresses are left as they are. */
export const fanCsv = (fans: { email: string; firstName?: string }[]) =>
  ["email_address,first_name", ...fans.map((f) => `${f.email},${csvField(f.firstName ?? "")}`)].join("\n");

const R_MILES = 3958.8;
export function haversineMiles(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** What a fan's subscription is, from the Roadie mark (a band member unsubscribed them) and Kit's own state (webhooks). */
export interface FanSubscription {
  status: "subscribed" | "unsubscribed" | "bounced" | "complained";
  /** Who ended it: "roadie" = a band member did, "fan" = they did (an unsubscribe link in Kit), null when subscribed, bounced or complained. */
  by: "roadie" | "fan" | null;
  at: string | null;
  /** The band member's name, when `by` is "roadie". */
  byName: string | null;
}
export function subscriptionOf(fan: object): FanSubscription {
  const f = fan as { unsubscribed?: { at: string; by: string; byName?: string } | null; kit?: { state?: string | null; at?: string; by?: string } | null };
  const kit = f.kit?.state;
  if (kit === "complained") return { status: "complained", by: null, at: f.kit?.at ?? null, byName: null };
  if (kit === "bounced") return { status: "bounced", by: null, at: f.kit?.at ?? null, byName: null };
  if (f.unsubscribed) return { status: "unsubscribed", by: "roadie", at: f.unsubscribed.at, byName: f.unsubscribed.byName ?? null };
  if (kit === "cancelled" && f.kit?.by === "roadie") return { status: "unsubscribed", by: "roadie", at: f.kit?.at ?? null, byName: null };
  if (kit === "cancelled") return { status: "unsubscribed", by: "fan", at: f.kit?.at ?? null, byName: null };
  return { status: "subscribed", by: null, at: null, byName: null };
}
/** Gets the band's emails: everyone but the unsubscribed, bounced and marked-as-spam. */
export const isMailable = (f: object) => subscriptionOf(f).status === "subscribed";
