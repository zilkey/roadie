/**
 * Fans (story 31, F4/F5/F9). Admins see every address; members, and AI callers who are not admins, only counts
 * (fans.counts, fans.near, fans.newSince), never an email, name or row. The public signup lives in src/server/fans.ts.
 */
import { chargeTo, softChargeTo } from "../usage";
import { z } from "zod";
import { defineCommand } from "./types";
import { idInput } from "./util";
import { db, run, type Doc } from "../db";
import type { Ctx } from "../ctx";
import { AppError } from "../errors";
import {
  artistShows, canSeeFans, citiesFor, countableShow, loadAllFans, loadFans, requireFan, requireFanAdmin, showLabel, upsertFan,
} from "../fans";
import { geocodeCity, geocodeText } from "../geocode";
import { cancelQueuedUnsubscribe, getKit, queueUnsubscribe } from "../kit/connection";
import { needsKit, sendFanToKit } from "../kit/signup";
import { putFanOnKitList } from "../kit/list";
import { resubscribeInKit } from "../kit/resubscribe";
import { UNSUBSCRIBE_WINDOW_MS } from "../kit/unsubscribe";
import { dateInZone } from "@/lib/timezone";
import { zoneOf } from "../zone";
import { NO_CITY, cityLabel, fanCsv, haversineMiles, mergeCities, sameCity, subscriptionOf, type CityLike } from "@/lib/fans";
import { dateStr } from "@/schema";

const ADMIN_ONLY = ["admin", "mcp"] as const;
const COUNTS = ["admin", "member", "mcp"] as const;
const strict = <T extends z.ZodRawShape>(s: T) => z.strictObject(s);
const iso = (v: unknown) => (v && typeof (v as { toDate?: () => Date }).toDate === "function" ? (v as { toDate(): Date }).toDate().toISOString() : null);
const wasSent = (f: Doc) => !!f.sentAt;

/** What an admin sees of a fan. Coordinates stay internal. */
const present = (f: Doc, kitOn = false) => ({
  id: f.id, email: f.email, firstName: f.firstName ?? null,
  cities: ((f.cities ?? []) as CityLike[]).map((c) => ({ city: c.city, ...(c.state ? { state: c.state } : {}) })),
  showIds: (f.showIds ?? []) as string[], source: f.source as string, addedAt: iso(f.createdAt), lastSeenAt: iso(f.lastSeenAt),
  sentAt: iso(f.sentAt),
  kit: f.kit ? { state: (f.kit.state ?? null) as string | null, error: (f.kit.error ?? null) as string | null } : null,
  kitWaiting: kitOn && needsKit(f) && subscriptionOf(f).status === "subscribed",
  subscription: subscriptionOf(f),
});

const cityInput = { city: z.string().trim().min(1).max(80), state: z.string().trim().max(40).optional() };
const email = z.string().trim().toLowerCase().max(254).pipe(z.string().email());

// ---------- add / update / remove ----------

export const fansAdd = defineCommand({
  name: "fans.add", roles: [...ADMIN_ONLY],
  description:
    "Add a fan from a paper signup sheet (admins only; source \"paper\"). email is required; firstName, a typed city (and state) and the show they signed up at are optional. " +
    "With a showId and no city, the city is that show's town. An address already on the list is merged into (cities and shows added), never duplicated. With Kit connected they also go on the band's Kit list, subscribed right away. " +
    "Returns {id, created}, plus kit when Kit is connected: \"added\", \"already_there\", or \"failed\" (saved in Roadie only; say so).",
  input: strict({ email, firstName: z.string().trim().max(60).optional(), city: cityInput.city.optional(), state: cityInput.state, showId: z.string().min(1).optional() }),
  async run(ctx, i) {
    const artistId = await requireFanAdmin(ctx);
    const show = i.showId ? await countableShow(ctx, i.showId) : undefined;
    const typed = i.city ? await citiesFor(ctx, undefined, { city: i.city, state: i.state }) : [];
    const fromShow = show && !typed.length ? await citiesFor(ctx, show) : [];
    const saved = await upsertFan(ctx, {
      artistId, email: i.email, ...(i.firstName ? { firstName: i.firstName } : {}),
      cities: [...fromShow, ...typed], showIds: show ? [show.id] : [], source: "paper",
    });
    const kit = await putFanOnKitList(ctx, saved.id);
    return kit ? { ...saved, kit } : saved;
  },
});

export const fansUpdate = defineCommand({
  name: "fans.update", roles: [...ADMIN_ONLY],
  description:
    "Change a fan (admins only): firstName (null clears it), cities (the whole list, each {city, state?}; new ones are geocoded) and showIds. The email can't change: unsubscribe the fan and add the new address.",
  input: strict({
    id: z.string().min(1),
    patch: strict({
      firstName: z.string().trim().max(60).nullable().optional(),
      cities: z.array(strict(cityInput)).max(50).optional(),
      showIds: z.array(z.string().min(1)).max(200).optional(),
    }),
  }),
  async run(ctx, { id, patch }) {
    await requireFanAdmin(ctx);
    const before = await db.get(ctx, "fans", id);
    if (!before || before.deletedAt) throw new AppError("not_found", "Fan not found", 404);
    let cities: CityLike[] | undefined;
    if (patch.cities) {
      const old = (before.cities ?? []) as CityLike[];
      cities = [];
      for (const c of patch.cities) {
        const had = old.find((o) => sameCity(o, c) && o.lat !== undefined);
        const hit = had ? { lat: had.lat!, lng: had.lng! } : await geocodeCity(c, softChargeTo(ctx, "maps"));
        cities = mergeCities(cities, [{ city: c.city, ...(c.state ? { state: c.state.toUpperCase() } : {}), ...(hit ?? {}) }]);
      }
    }
    if (patch.showIds) for (const s of patch.showIds) if (!before.showIds?.includes(s)) await countableShow(ctx, s);
    return run(ctx, async (w) => {
      await requireFan(w, id);
      return w.update("fans", id, {
        ...(patch.firstName !== undefined ? { firstName: patch.firstName || null } : {}),
        ...(cities ? { cities } : {}),
        ...(patch.showIds ? { showIds: [...new Set(patch.showIds)] } : {}),
      });
    });
  },
});

/** Fans are never deleted: someone who asks to be taken off is unsubscribed, and stays here, marked, so an accident can be put right. */
export const fansUnsubscribe = defineCommand({
  name: "fans.unsubscribe", roles: [...ADMIN_ONLY], input: idInput,
  description:
    "Unsubscribe a fan (admins only), e.g. when someone asks to be taken off the list. This never deletes anyone: the fan stays in Roadie, marked unsubscribed by the person who did it and when, " +
    "and drops out of the list, counts, exports and nearby searches at once (fans.list status \"unsubscribed\" shows them). " +
    "With Kit connected, Kit is told about a minute later, not right now, so a mistake can be taken back first: fans.resubscribe inside that minute never reaches Kit and emails nobody. " +
    "After that, taking it back means Kit emails them a link to confirm (fans.resubscribe with confirmEmail). Returns {id, unsubscribed, kit}: kit is \"queued\" (Kit will be told in about a minute) or \"not_connected\". " +
    "A fan Kit couldn't be told about is retried every minute; fans.list shows kit.error until it works.",
  async run(ctx, { id }) {
    await requireFanAdmin(ctx);
    const fan = await db.get(ctx, "fans", id);
    if (!fan || fan.deletedAt) throw new AppError("not_found", "Fan not found", 404);
    const sub = subscriptionOf(fan);
    if (sub.status !== "subscribed") throw new AppError("invalid_input", `${fan.email} is already ${sub.status === "unsubscribed" ? "unsubscribed" : sub.status === "bounced" ? "bounced" : "marked as spam"}.`, 400);
    const byName = ((await db.get(ctx, "users", ctx.uid))?.name as string | undefined)?.slice(0, 100);
    const at = new Date().toISOString();
    await run(ctx, async (w) => {
      await requireFan(w, id);
      await w.update("fans", id, { unsubscribed: { at, by: ctx.uid, ...(byName ? { byName } : {}) } });
    });
    if (!(await getKit(ctx.artistId))) return { id, unsubscribed: true, kit: "not_connected" as const };
    await queueUnsubscribe(ctx.artistId, fan.email as string, new Date(Date.now() + UNSUBSCRIBE_WINDOW_MS));
    return { id, unsubscribed: true, kit: "queued" as const };
  },
});

export const fansResubscribe = defineCommand({
  name: "fans.resubscribe", roles: [...ADMIN_ONLY],
  input: strict({ id: z.string().min(1), confirmEmail: z.boolean().optional() }),
  description:
    "Put an unsubscribed fan back on the list (admins only). Right after fans.unsubscribe (about a minute, before Kit is told) this just undoes it and Kit never hears of it. " +
    "Once Kit has them as unsubscribed, Kit has no call to set a state: they go back through the band's signup form and Kit emails them a link to confirm (or puts them straight back on a single opt-in form). " +
    "That needs confirmEmail true, which means an admin agreed to that email being sent: ask first, never set it on your own, and say it emails a real person. " +
    "Someone who unsubscribed themselves (fans.list subscription.by \"fan\") always needs it. Bounced addresses and people who marked an email as spam can't be resubscribed (explain why). " +
    "Returns {id, resubscribed, kit, kitNote}: kit is \"not_told\" (undone before Kit heard), \"active\", \"confirm_sent\" (Kit emailed them a link: say so), \"not_connected\", or \"not_reactivated\" " +
    "(resubscribed false: Kit didn't take them back and they are still unsubscribed; say they must be resubscribed in Kit).",
  async run(ctx, { id, confirmEmail }) {
    await requireFanAdmin(ctx);
    const fan = await db.get(ctx, "fans", id);
    if (!fan || fan.deletedAt) throw new AppError("not_found", "Fan not found", 404);
    const sub = subscriptionOf(fan);
    if (sub.status === "subscribed") throw new AppError("invalid_input", `${fan.email} is already subscribed.`, 400);
    if (sub.status === "complained") throw new AppError("invalid_input", `${fan.email} marked one of your emails as spam, so they can't be resubscribed. Only they can sign up again.`, 400);
    if (sub.status === "bounced") throw new AppError("invalid_input", `Emails to ${fan.email} bounced, so they can't be resubscribed. Check the address with them.`, 400);
    // Still waiting out the Undo window: Kit was never told, so there is nothing to put back there.
    if (await cancelQueuedUnsubscribe(ctx.artistId, fan.email as string)) {
      await run(ctx, async (w) => { await requireFan(w, id); await w.update("fans", id, { unsubscribed: null }); });
      return { id, resubscribed: true, kit: "not_told" as const };
    }
    const needs = (why: string) => new AppError("invalid_input", `${why} Resubscribing sends them an email from Kit with a link to confirm: send it with confirmEmail true once an admin agrees.`, 400);
    if (sub.by === "fan" && !confirmEmail) throw needs(`${fan.email} unsubscribed themselves, so they have to opt in again.`);
    const out = await resubscribeInKit(ctx, fan.email as string, fan.firstName as string | undefined, !!confirmEmail);
    if (out.kit === "needs_confirm") throw needs(`Kit has ${fan.email} as unsubscribed.`);
    if (out.kit === "not_reactivated")
      return { id, resubscribed: false, kit: out.kit, kitNote: `Kit didn't put ${fan.email} back on the list. Resubscribe them in Kit, or they can sign up again.` };
    if (out.kit === "not_connected" && sub.by === "fan")
      throw new AppError("invalid_input", "Kit isn't connected, so there's no way to send them a confirm email. They can sign up again on your fan page.", 400);
    const at = new Date().toISOString();
    await run(ctx, async (w) => {
      await requireFan(w, id);
      const { by: _by, error: _error, ...kept } = ((fan.kit ?? {}) as Record<string, unknown>);
      await w.update("fans", id, {
        unsubscribed: null,
        ...(out.kit === "not_connected" ? { kit: kept } : { kit: { state: out.state, id: out.kitId, at } }),
      });
    });
    return { id, resubscribed: true, kit: out.kit, ...(out.kit === "confirm_sent" ? { kitNote: `Kit emailed ${fan.email} a link to confirm. They're back on the list when they click it.` } : {}) };
  },
});

// ---------- reading ----------

export const fansList = defineCommand({
  name: "fans.list", roles: [...ADMIN_ONLY],
  description:
    "List the fans who signed up through Roadie (a band with Kit connected may have many more people in Kit: its whole list is on the Email list page) with their email, first name, cities, shows, source (list|paper), when they were added, sentAt (when they were sent to the band's email provider, else null) and kit (when the band has Kit connected: state active, inactive = hasn't confirmed, cancelled = unsubscribed, bounced or complained; error = why the signup didn't reach Kit or wasn't added) and kitWaiting (true = a website signup still to be sent to Kit) (admins only; everyone else uses fans.counts). " +
    "Each fan has subscription: {status: subscribed|unsubscribed|bounced|complained, by: roadie (a band member, named in byName) | fan (they unsubscribed themselves) | null, at}. " +
    "By default only fans who get the band's emails are listed; status \"unsubscribed\" lists everyone who doesn't (unsubscribed, bounced, marked as spam) and \"all\" lists everyone. " +
    "Optional filters, ANDed: showId, city (\"Boise\" or \"Boise, ID\", any case), notSent, status. Newest first, up to limit (default 200); count is every match.",
  input: strict({
    showId: z.string().min(1).optional(), city: z.string().trim().min(1).optional(), notSent: z.boolean().optional(),
    status: z.enum(["subscribed", "unsubscribed", "all"]).default("subscribed"),
    limit: z.number().int().min(1).max(1000).default(200),
  }),
  async run(ctx, i) {
    await requireFanAdmin(ctx);
    const want = i.city ? (await citiesFor(ctx, undefined, { city: i.city }))[0] : undefined;
    const rows = (await loadAllFans(ctx))
      .filter((f) => i.status === "all" || (subscriptionOf(f).status === "subscribed") === (i.status === "subscribed"))
      .filter((f) => !i.showId || (f.showIds ?? []).includes(i.showId))
      .filter((f) => !want || ((f.cities ?? []) as CityLike[]).some((c) => sameCity(c, want)))
      .filter((f) => !i.notSent || !wasSent(f))
      .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
    const kitOn = !!(await getKit(ctx.artistId));
    return { count: rows.length, fans: rows.slice(0, i.limit).map((f) => present(f, kitOn)) };
  },
});

const tally = (m: Map<string, number>) => Object.fromEntries([...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));

export const fansCounts = defineCommand({
  name: "fans.counts", roles: [...COUNTS],
  description:
    "How many fans are on the list, with no addresses or names (unsubscribed, bounced and marked-as-spam fans are left out of every number but unsubscribed): total, byCity (\"City, ST\" -> fans; a fan counts once under each city they signed up from, \"No city\" for none), " +
    "byShow ([{showId, label, count}]), notSent (not yet sent to the email provider), and newSince (fans added on or after the optional since date, YYYY-MM-DD). Open to every role.",
  input: strict({ since: dateStr.optional() }),
  async run(ctx, i) {
    const all = await loadAllFans(ctx), zone = await zoneOf(ctx);
    const fans = all.filter((f) => subscriptionOf(f).status === "subscribed");
    const byCity = new Map<string, number>(), byShow = new Map<string, number>();
    for (const f of fans) {
      const cs = (f.cities ?? []) as CityLike[];
      for (const k of new Set(cs.length ? cs.map(cityLabel) : [NO_CITY])) byCity.set(k, (byCity.get(k) ?? 0) + 1);
      for (const s of new Set((f.showIds ?? []) as string[])) byShow.set(s, (byShow.get(s) ?? 0) + 1);
    }
    const shows = new Map((await artistShows(ctx)).map((s) => [s.id, s]));
    return {
      total: fans.length,
      unsubscribed: all.length - fans.length,
      byCity: tally(byCity),
      byShow: [...byShow].map(([showId, count]) => ({ showId, label: shows.has(showId) ? `${showLabel(shows.get(showId)!)} · ${shows.get(showId)!.date}` : "Deleted show", count }))
        .sort((a, b) => b.count - a.count),
      notSent: fans.filter((f) => !wasSent(f)).length,
      ...(i.since ? { since: i.since, newSince: fans.filter((f) => f.createdAt && dateInZone(zone, f.createdAt.toDate()) >= i.since!).length } : {}),
    };
  },
});

const miles = z.number().positive().max(3000);
export const fansNear = defineCommand({
  name: "fans.near", roles: [...COUNTS],
  description:
    "Fans who signed up from a city within `miles` (default 60, straight-line) of a place. Give one of: place (text like \"Boise, ID\"), venueId (a venue's town), or lat and lng. " +
    "Everyone gets the count; admins also get the fans (email, name, nearest city, distance). notLocated counts fans whose cities could not be placed on the map.",
  input: strict({ place: z.string().trim().min(1).optional(), venueId: z.string().min(1).optional(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(), miles: miles.default(60) })
    .refine((i) => [!!i.place, !!i.venueId, i.lat !== undefined || i.lng !== undefined].filter(Boolean).length === 1, "Give exactly one of place, venueId, or lat and lng")
    .refine((i) => (i.lat === undefined) === (i.lng === undefined), "Give both lat and lng"),
  async run(ctx, i) {
    let center: { lat: number; lng: number }, label: string;
    if (i.lat !== undefined && i.lng !== undefined) { center = { lat: i.lat, lng: i.lng }; label = `${i.lat}, ${i.lng}`; }
    else {
      let text = i.place!;
      if (i.venueId) {
        const v = await db.get(ctx, "venues", i.venueId);
        if (!v || v.deletedAt) throw new AppError("not_found", "Venue not found", 404);
        text = cityLabel({ city: v.address.city, state: v.address.state });
      }
      const hit = await geocodeText(text, chargeTo(ctx, "maps"));
      if (!hit) throw new AppError("invalid_input", `Couldn't find "${text}" on the map. Try a city and state, like "Boise, ID".`, 400);
      center = hit; label = text;
    }
    const near: { f: Doc; city: CityLike; distance: number }[] = [];
    let notLocated = 0;
    for (const f of await loadFans(ctx)) {
      const cs = ((f.cities ?? []) as CityLike[]).filter((c) => c.lat !== undefined && c.lng !== undefined);
      if (!cs.length) { if ((f.cities ?? []).length) notLocated++; continue; }
      const best = cs.map((c) => ({ c, d: haversineMiles(center, { lat: c.lat!, lng: c.lng! }) })).sort((a, b) => a.d - b.d)[0];
      if (best.d <= i.miles) near.push({ f, city: best.c, distance: best.d });
    }
    near.sort((a, b) => a.distance - b.distance);
    return {
      place: label, miles: i.miles, count: near.length, notLocated,
      ...((await canSeeFans(ctx)) ? { fans: near.map(({ f, city, distance }) => ({ id: f.id, email: f.email, firstName: f.firstName ?? null, city: cityLabel(city), miles: Math.round(distance) })) } : {}),
    };
  },
});

export const fansNewSince = defineCommand({
  name: "fans.newSince", roles: [...COUNTS],
  description:
    "The after-show nudge, counts only: with showId, how many fans signed up at that show (added) and how many of those haven't been sent to the email provider yet (notSent), plus label and date of the show. " +
    "Without showId, just the list-wide notSent. Always returns the list-wide count too (totalNotSent with a showId) (the Fans nav badge).",
  input: strict({ showId: z.string().min(1).optional() }),
  async run(ctx, i) {
    const fans = await loadFans(ctx);
    const total = fans.filter((f) => !wasSent(f)).length;
    if (!i.showId) return { notSent: total };
    const show = await db.get(ctx, "shows", i.showId);
    if (!show || show.deletedAt) throw new AppError("not_found", "Show not found", 404);
    const here = fans.filter((f) => (f.showIds ?? []).includes(i.showId));
    return { showId: i.showId, label: showLabel(show), date: show.date, added: here.length, notSent: here.filter((f) => !wasSent(f)).length, totalNotSent: total, };
  },
});

// ---------- export to the email provider ----------

export const fansForExport = defineCommand({
  name: "fans.forExport", roles: [...ADMIN_ONLY],
  description:
    "Fans not yet sent to the band's email provider (such as Kit), as a CSV to import there (admins only). Returns {total, ids, csv}; csv has the header email_address,first_name and one line per fan. " +
    "Nothing is marked: after the admin has imported it, confirm and call fans.markSent with these ids.",
  input: strict({}),
  async run(ctx) {
    await requireFanAdmin(ctx);
    const fans = (await loadFans(ctx)).filter((f) => !wasSent(f)).sort((a, b) => (a.email as string).localeCompare(b.email as string));
    return { total: fans.length, ids: fans.map((f) => f.id), csv: fanCsv(fans.map((f) => ({ email: f.email as string, firstName: f.firstName as string | undefined }))) };
  },
});

export const fansMarkSent = defineCommand({
  name: "fans.markSent", roles: [...ADMIN_ONLY],
  description:
    "Mark fans as sent to the band's email provider (admins only), so fans.forExport never offers them again. Give ids: the fan ids fans.forExport returned (so someone who signed up since isn't marked). " +
    "Fans already marked are skipped. Only after the admin says they imported the addresses.",
  input: strict({ ids: z.array(z.string().min(1)).min(1).max(10_000) }),
  async run(ctx, i) {
    await requireFanAdmin(ctx);
    const targets = [...new Set(i.ids)];
    let marked = 0, skipped = 0;
    // Chunked: one transaction per 200 fans stays well under Firestore's write limit (each fan also writes a history entry).
    for (let at = 0; at < targets.length; at += 200) {
      const done = await run(ctx, async (w) => {
        const todo: Doc[] = [];
        const chunk = targets.slice(at, at + 200);
        for (const id of chunk) { const f = await requireFan(w, id); if (!f.sentAt) todo.push(f); }
        for (const f of todo) {
          // Imported by hand, so a failed Kit signup no longer needs a retry.
          const { error, ...kit } = (f.kit ?? {}) as { error?: string };
          await w.update("fans", f.id, { sentAt: w.now, ...(error ? { kit } : {}) });
        }
        return { marked: todo.length, skipped: chunk.length - todo.length };
      });
      marked += done.marked; skipped += done.skipped;
    }
    return { marked, skipped };
  },
});

/** Two Kit calls a fan, and Kit allows 120 a minute. */
const RETRY_BATCH = 40;
export const fansRetryKit = defineCommand({
  name: "fans.retryKit", roles: ["admin"], input: strict({}),
  description: "Send to Kit the people on Roadie's fan list who aren't in it: the ones Kit refused, whose try never finished, or who signed up before Kit was connected. Kit emails each one a link to confirm (admins, person only). Returns {sent, failed, left}.",
  async run(ctx) {
    await requireFanAdmin(ctx);
    if (!(await getKit(ctx.artistId))) throw new AppError("invalid_input", "Kit isn't connected (Website › Forms).", 400);
    const failed = (await loadFans(ctx)).filter(needsKit);
    let sent = 0, again = 0;
    for (const f of failed.slice(0, RETRY_BATCH)) {
      const r = await sendFanToKit(ctx, f.id);
      if (r.connected && r.ok) sent++; else again++;
    }
    return { sent, failed: again, left: Math.max(0, failed.length - RETRY_BATCH) };
  },
});

export const fanCommands = [fansRetryKit, fansAdd, fansUpdate, fansUnsubscribe, fansResubscribe, fansList, fansCounts, fansNear, fansNewSince, fansForExport, fansMarkSent];
