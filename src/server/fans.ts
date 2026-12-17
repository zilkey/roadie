/**
 * The fan email list (stories 31, F3-F5). The public page talks to `listView` and `signup` (no login: the route files are thin);
 * the fans.* commands use the rest. Fan emails are private to the artist's admins: everything that leaves here for anyone else is a count.
 */
import { softChargeTo, type Charge } from "./usage";
import { createHash } from "node:crypto";
import { artistFlags } from "./platform";
import { z } from "zod";
import { db, run, type Doc, type Writer } from "./db";
import { AppError } from "./errors";
import { newRunId, systemCtx, type Ctx } from "./ctx";
import { geocodeCity, zipPlace } from "./geocode";
import { roleIn } from "@/schema/users";
import { inFanWindow, showTimeAt, signupShow, type PickableShow } from "@/lib/pickShow";
import { ARTIST_LINKS, normalizeInstagramUrl, paymentAppOf, type FanLink, type MerchItem } from "@/schema/artists";
import type { ShowFanPage } from "@/schema/shows";
import { withScheme } from "@/lib/links";
import { zoneOf } from "./zone";
import { appUrl } from "@/lib/app-url";
import { bump, dayId, KIT_SIGNUPS_DAY } from "./formCounts";
import { getKit } from "./kit/connection";
import { sendFanToKit } from "./kit/signup";
import { publicShowName, showCity, type ShowPlaceLike } from "@/lib/shows";
import { DEFAULT_LIST_WORDING, isMailable, mergeCities, parseCity, sameCity, type CityLike } from "@/lib/fans";

// ---------- ids and access ----------

/** One doc per (artist, email): the id is a hash, so the same person is found again without a query. */
export const fanId = (artistId: string, email: string) =>
  createHash("sha256").update(`${artistId}:${email.trim().toLowerCase()}`).digest("hex").slice(0, 40);

/** Admins see fan emails. Members, and AI callers who are not admins of the artist, get counts only. */
export async function canSeeFans(ctx: Ctx): Promise<boolean> {
  if (ctx.role === "admin") return true;
  if (ctx.role !== "mcp") return false;
  const user = await db.get(ctx, "users", ctx.uid);
  return !!user && !user.deletedAt && roleIn(user, ctx.artistId) === "admin";
}
export async function requireFanAdmin(ctx: Ctx): Promise<string> {
  if (!(await canSeeFans(ctx))) throw new AppError("forbidden", "Only this band's admins can see or change the fan list. Counts are open to everyone.", 403);
  return ctx.artistId;
}

// ---------- shows ----------

/** Confirmed and played shows, of any kind (answer 4). Never hold, canceled or dropped. */
export const countable = (s: Doc) => !s.deletedAt && (s.status === "confirmed" || s.status === "played");

export async function artistShows(ctx: Ctx): Promise<Doc[]> {
  return db.list(ctx, "shows");
}

/** What a fan sees of a show, and what fans.counts shows admins: the venue (or "House concert") and its town. Never an address, host or deal. */
export function showLabel(s: Doc): string {
  const name = publicShowName(s as unknown as ShowPlaceLike), city = showCity(s as unknown as ShowPlaceLike);
  return city && !name.includes(city) ? `${name} · ${city}` : name;
}

/** Venue time zones by venue id (hand-picked on the venue; missing = the artist's zone). */
async function venueZones(ctx: Ctx, shows: Doc[]): Promise<Map<string, string>> {
  const ids = [...new Set(shows.map((s) => s.venue?.id as string | undefined).filter((x): x is string => !!x))];
  const docs = await Promise.all(ids.map((v) => db.get(ctx, "venues", v)));
  const out = new Map<string, string>();
  for (const v of docs) if (v && typeof v.timeZone === "string" && v.timeZone) out.set(v.id, v.timeZone);
  return out;
}

/** The town a show puts a fan in: the venue doc's city and state; a house show has only its place.city (no state). */
async function showPlace(ctx: Ctx, s: Doc): Promise<CityLike | undefined> {
  if (s.venue?.id) {
    const v = await db.get(ctx, "venues", s.venue.id);
    const city = (v?.address?.city as string | undefined) ?? (s.venue.city as string | undefined);
    return city ? { city, ...(v?.address?.state ? { state: v.address.state as string } : {}) } : undefined;
  }
  return s.place?.city ? { city: s.place.city as string } : undefined;
}

// ---------- public list page ----------

type ShowDoc = Doc & PickableShow & { id: string };

/** One show's line on the fan page: what fans see and the Venmo note, the amount each, and the button's kind. */
export interface FanShowLine { id: string; name: string; amountCents: number; button: "ticket" | "donation" }

export interface ListView {
  /** The artist's public name (publicName, else name). */
  artistName: string;
  /** The logo shown instead of the name (a data URL), or null. */
  logo: string | null;
  wording: string;
  /** The show a signup right now belongs to (signupShow), or null. */
  current: { showId: string; label: string; date: string } | null;
  /** The merch price list and the Venmo handle to pay; null when merch is off or there is no Venmo link. */
  merch: { venmo: string; items: { id: string; name: string; priceCents: number }[] } | null;
  /** Shows with their fan page line on and in its window (see showsOnPage), each a Venmo button; null when there are none or no Venmo link. */
  shows: { venmo: string; items: FanShowLine[] } | null;
  /** The "Leave a tip" button's Venmo handle; null when Hide Tips is checked or there is no Venmo link. */
  tip: { venmo: string } | null;
  /** The fan page's own links, in order. */
  links: { id: string; name: string; url: string }[];
  /** The artist's public links (Instagram, Spotify, website...), in ARTIST_LINKS order, for the footer. */
  socials: { key: string; label: string; url: string }[];
  style: { theme: "auto" | "light" | "dark"; accent: string | null; look: "classic" | "stage" };
}

/** Artist by URL slug, with the fan list switched on. Same 404 for "no such band" and "list is off", so nothing is revealed. */
export async function listArtist(slug: string): Promise<Doc> {
  const [a] = await db.list(systemCtx("fan page slug"), "artists", (q) => q.where("slug", "==", slug).limit(1));
  const features = a?.features as { fans?: boolean } | undefined;
  if (!a || features?.fans !== true) throw new AppError("not_found", "Not found", 404);
  // A suspended artist's fan page is gone (the same 404, tenancy phase 9).
  if ((await artistFlags(a.id)).suspended) throw new AppError("not_found", "Not found", 404);
  return a;
}
const wordingOf = (a: Doc) => (typeof a.listWording === "string" && a.listWording.trim() ? a.listWording.trim() : DEFAULT_LIST_WORDING);
/** The name fans see: publicName, else the artist's name. */
export const publicNameOf = (a: Doc): string => (typeof a.publicName === "string" && a.publicName.trim() ? a.publicName.trim() : a.name);

/** The show a signup at `now` belongs to (signupShow over the artist's confirmed and played shows, each in its venue's zone). */
async function currentShow(ctx: Ctx, now: Date): Promise<ShowDoc | null> {
  const shows = (await artistShows(ctx)).filter(countable) as ShowDoc[];
  const zones = await venueZones(ctx, shows), zone = await zoneOf(ctx);
  return signupShow(shows, now, { zoneOf: (s) => zones.get(s.venue?.id) ?? zone });
}

/**
 * The shows whose fan page line shows at `now`: on, with an amount, not canceled, dropped or archived, and `now` from 1 hour before
 * the show time to 3 hours after (in the venue's zone). `previewId` (the Preview link on a show) adds that show's line whatever the
 * time or checkbox, as long as it is this artist's and has an amount.
 */
async function showsOnPage(ctx: Ctx, now: Date, previewId?: string): Promise<FanShowLine[]> {
  const live = (s: Doc) => !s.deletedAt && s.status !== "canceled" && s.status !== "dropped" && !!(s.fanPage as ShowFanPage | undefined)?.amountCents;
  const all = (await artistShows(ctx)).filter(live) as ShowDoc[];
  const zones = await venueZones(ctx, all), zone = await zoneOf(ctx);
  const zoneFor = (s: Doc) => zones.get(s.venue?.id) ?? zone;
  const picked = all
    .filter((s) => s.id === previewId || ((s.fanPage as ShowFanPage).on && inFanWindow(showTimeAt(s, zoneFor(s)), now)))
    .sort((a, b) => a.date.localeCompare(b.date) || showTimeAt(a, zoneFor(a)) - showTimeAt(b, zoneFor(b)));
  return picked.map((s) => {
    const f = s.fanPage as ShowFanPage;
    return { id: s.id, name: f.name?.trim() || publicShowName(s as unknown as ShowPlaceLike), amountCents: f.amountCents!, button: f.button ?? "ticket" };
  });
}

export async function listView(slug: string, now: Date = new Date(), previewShowId?: string): Promise<ListView> {
  const artist = await listArtist(slug);
  const ctx = publicCtx(artist.id, now);
  const hit = await currentShow(ctx, now);
  const pay = typeof artist.paymentUrl === "string" ? paymentAppOf(artist.paymentUrl) : null;
  const merchOn = (artist.features as { merch?: boolean } | undefined)?.merch === true && pay?.app === "venmo";
  const style = (artist.fanPageStyle ?? {}) as { theme?: "auto" | "light" | "dark"; accent?: string; look?: "classic" | "stage" };
  const items = ((artist.merchItems ?? []) as MerchItem[]).map(({ id, name, priceCents }) => ({ id, name, priceCents }));
  const links = ((artist.fanLinks ?? []) as FanLink[]).map(({ id, name, url }) => ({ id, name, url }));
  const socials = ARTIST_LINKS.flatMap(([key, label]) => {
    const v = (artist.links as Record<string, string | undefined> | undefined)?.[key]?.trim();
    if (!v) return [];
    const ig = key === "instagram" ? normalizeInstagramUrl(v) : null;
    return [{ key, label, url: ig && "url" in ig ? ig.url : withScheme(v) }];
  });
  return {
    artistName: publicNameOf(artist),
    logo: (artist.logo?.dataUrl as string | undefined) ?? null,
    wording: wordingOf(artist),
    current: hit ? { showId: hit.id, label: showLabel(hit), date: hit.date as string } : null,
    merch: merchOn && items.length ? { venmo: pay!.handle, items } : null,
    shows: pay?.app === "venmo" ? await showsOnPage(ctx, now, previewShowId).then((items) => (items.length ? { venmo: pay.handle, items } : null)) : null,
    tip: pay?.app === "venmo" && artist.hideTips !== true ? { venmo: pay.handle } : null,
    links,
    socials,
    style: { theme: style.theme ?? "auto", accent: style.accent ?? null, look: style.look ?? "classic" },
  };
}

// ---------- writing a fan ----------

/** Public writes have no person behind them: a system actor, not a login. History carries the artistId, so only that artist's admins read it. */
/** The fan page's lookups count as `publicMaps`, the admins' as `maps`; either way a fan is never refused for it. */
const mapsCharge = (ctx: Ctx): Charge => softChargeTo(ctx, ctx.uid === PUBLIC_FANS_UID ? "publicMaps" : "maps");
const PUBLIC_FANS_UID = "public:fans";
const publicCtx = (artistId: string, now?: Date): Ctx => ({ uid: PUBLIC_FANS_UID, role: "member", artistId, via: "app", runId: newRunId(), ...(now ? { now } : {}) });
export const fanCtx = publicCtx;

export interface FanWrite {
  artistId: string;
  email: string;
  firstName?: string;
  /** A US zip code (public page): stored as the fan's latest zip. */
  zip?: string;
  cities: CityLike[];
  showIds: string[];
  source: "list" | "paper";
  /** Set only on a first join through the public page. */
  consent?: { text: string; at: string; page: string };
}

/** Coordinates for the incoming cities: copied from the fan's own matching city, else geocoded. A failed lookup just leaves them off. */
async function located(existing: CityLike[], incoming: CityLike[], charge: Charge): Promise<CityLike[]> {
  const out: CityLike[] = [];
  for (const c of incoming) {
    if (c.lat !== undefined && c.lng !== undefined) { out.push(c); continue; }
    const had = existing.find((e) => sameCity(e, c) && e.lat !== undefined && e.lng !== undefined);
    if (had) { out.push({ ...c, lat: had.lat, lng: had.lng }); continue; }
    const hit = await geocodeCity(c, charge);
    out.push(hit ? { ...c, ...hit } : c);
  }
  return out;
}

/** Create the fan, or merge into the one with this email: cities and shows are unioned, consent is only ever set once. */
export async function upsertFan(ctx: Ctx, a: FanWrite): Promise<{ id: string; created: boolean }> {
  const email = a.email.trim().toLowerCase();
  const id = fanId(a.artistId, email);
  const before = await db.get(ctx, "fans", id);
  // Past the day's map limit the fan is still saved, just without coordinates (like a failed lookup). The public page has its own meter.
  const cities = await located((before?.cities ?? []) as CityLike[], a.cities, mapsCharge(ctx));
  return run(ctx, async (w) => {
    const cur = await w.get("fans", id);
    if (!cur) {
      await w.create("fans", {
        artistId: a.artistId, email, ...(a.firstName ? { firstName: a.firstName } : {}), ...(a.zip ? { zip: a.zip } : {}), cities: mergeCities([], cities), showIds: [...new Set(a.showIds)],
        source: a.source, ...(a.consent ? { consent: a.consent } : {}), lastSeenAt: w.now,
      }, { id });
      return { id, created: true };
    }
    if (cur.deletedAt) await w.restore("fans", id);
    await w.update("fans", id, {
      // Signing up again, or being added from a paper sheet, is the person asking: a Roadie unsubscribe no longer stands.
      ...(cur.unsubscribed ? { unsubscribed: null } : {}),
      cities: mergeCities((cur.cities ?? []) as CityLike[], cities),
      showIds: [...new Set([...(cur.showIds ?? []), ...a.showIds])],
      ...(cur.firstName || !a.firstName ? {} : { firstName: a.firstName }),
      ...(a.zip ? { zip: a.zip } : {}),
      ...(cur.consent || !a.consent ? {} : { consent: a.consent }),
      lastSeenAt: w.now,
    });
    return { id, created: false };
  });
}

/** A show the artist played or will play, or a 400. Used by signup and fans.add. */
export async function countableShow(ctx: Ctx, showId: string): Promise<Doc> {
  const s = await db.get(ctx, "shows", showId);
  if (!s || !countable(s)) throw new AppError("invalid_input", "That show isn't one fans can sign up at", 400);
  return s;
}

/** Cities for a signup: the show's town, else the typed one. */
export async function citiesFor(ctx: Ctx, show: Doc | undefined, typed?: { city?: string; state?: string }): Promise<CityLike[]> {
  if (show) { const p = await showPlace(ctx, show); return p ? [p] : []; }
  const t = typed?.city?.trim();
  if (!t) return [];
  const p = parseCity(t);
  const state = typed?.state?.trim() || p.state;
  return [{ city: p.city, ...(state ? { state: state.toUpperCase() } : {}) }];
}

export const SignupBody = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.string().email("Enter a valid email address")),
  /** Stored as the fan's firstName (the field's old key). */
  name: z.string().trim().max(60).optional(),
  zip: z.string().trim().regex(/^\d{5}$/, "Use a 5-digit zip code").optional(),
  page: z.string().trim().min(1).max(300),
});
export type SignupBody = z.infer<typeof SignupBody>;

/**
 * The public signup. The show is never sent by the page: it is the one whose time is 1 hour ahead to 3 hours behind `now`
 * (signupShow). The fan's towns: the show's, plus the one their zip is in. Always {ok: true} for a valid request, so the answer
 * never says whether the address was already on the list. With Kit connected the fan goes into Kit too, as a website signup does:
 * Kit emails the link to confirm, and `confirm` tells the page to say so.
 */
export async function signup(slug: string, body: SignupBody, now: Date = new Date()): Promise<{ ok: true; confirm?: true }> {
  const artist = await listArtist(slug);
  const ctx = publicCtx(artist.id, now);
  const show = (await currentShow(ctx, now)) ?? undefined;
  const cities = await citiesFor(ctx, show);
  if (body.zip) {
    const z = await zipPlace(body.zip, mapsCharge(ctx));
    if (z && !cities.some((c) => sameCity(c, z))) cities.push(z);
  }
  const kitForm = (await getKit(artist.id))?.formId ?? null;
  const { id } = await upsertFan(ctx, {
    artistId: artist.id, email: body.email, ...(body.name ? { firstName: body.name } : {}), ...(body.zip ? { zip: body.zip } : {}),
    cities, showIds: show ? [show.id] : [], source: "list",
    consent: { text: wordingOf(artist), at: now.toISOString(), page: body.page },
  });
  if (kitForm === null) return { ok: true };
  if ((await bump(dayId(artist.id, now), "signups", now)) <= KIT_SIGNUPS_DAY) await sendFanToKit(ctx, id, `${appUrl()}/f/${slug}`);
  return { ok: true, confirm: true };
}

// ---------- reading and deleting (commands) ----------

/** The fans who get the band's emails: counts, exports and "near" read this. Unsubscribed, bounced and marked-as-spam fans are not here. */
export async function loadFans(ctx: Ctx): Promise<Doc[]> {
  return (await loadAllFans(ctx)).filter(isMailable);
}

/** Every fan, subscribed or not. Nobody is ever deleted: unsubscribing keeps the record. */
export async function loadAllFans(ctx: Ctx): Promise<Doc[]> {
  return db.list(ctx, "fans");
}

export async function requireFan(w: Writer, id: string): Promise<Doc> {
  const f = await w.get("fans", id);
  if (!f || f.deletedAt) throw new AppError("not_found", "Fan not found", 404);
  return f;
}
