import { z } from "zod";
import { archivedFor } from "../bandNotes";
import { defineCommand } from "./types";
import { db, run, type Doc, type Writer } from "../db";
import { AppError } from "../errors";
import type { Ctx } from "../ctx";
import { campaignColumn, sheetColumn } from "@/schema/campaigns";
import type { HomeTown } from "@/schema";
import { geocodeCity, type LatLng } from "../geocode";
import { softChargeTo } from "../usage";
import { zoneOf } from "../zone";
import { dateInZone } from "@/lib/timezone";
import { cityLabel, haversineMiles } from "@/lib/fans";
import { ONGOING, inCampaign, liveCampaigns, type CampaignLike } from "@/lib/campaigns";
import { NEXT_FESTIVALS, isCandidate, isUnpitched, rankFestivals, scoreFestival, type EditionLike, type NextFestival, type NextFestivals } from "@/lib/nextFestivals";

// Booking campaigns (#82): a campaign is a tag on pitches, like a tour (pitches.campaignId). Every pitch is in one campaign;
// "Ongoing" is the virtual default, computed in memory: active pitches with no campaignId or whose campaign is closed.
// Closing only sets status (pitches keep campaignId, so a closed campaign keeps its history) and campaigns.reopen undoes it.
// Admins only, and not MCP. Roadie has them (its "campaigns" tool group); campaigns.close asks first (assistant/policy.ts ALWAYS_CONFIRM).

const ROLES = ["admin"] as const;
/** Every column key of either view, one enum (Gemini refuses a union of two in a tool schema); setColumns checks the view's own. */
const anyColumn = z.enum([...new Set([...campaignColumn.options, ...sheetColumn.options])] as [string, ...string[]]);
const id1 = z.string().min(1);
const name = z.string().trim().min(1);

/** The caller's artist id. */
const artistIdOf = async (w: Writer): Promise<string> => w.ctx.artistId;

async function requireCampaign(w: Writer, id: string, artistId: string): Promise<Doc> {
  const c = await w.get("campaigns", id);
  if (!c || c.deletedAt) throw new AppError("not_found", "Campaign not found", 404);
  return c;
}

/** A live campaign of this artist that is still active: what a pitch may be put in. */
export async function requireActiveCampaign(w: Writer, id: string, artistId: string): Promise<Doc> {
  const c = await requireCampaign(w, id, artistId);
  if (c.status !== "active") throw new AppError("invalid_state", `${c.name} is closed. Reopen it first.`, 409);
  return c;
}

/** Names are unique per artist (any status, ignoring case), so "Spring 2027" means one thing on the page and to Roadie later. */
async function refuseDuplicateName(w: Writer, artistId: string, n: string, except?: string) {
  const all = await w.query("campaigns", undefined, { pending: true });
  const clash = all.find((c) => !c.deletedAt && c.id !== except && String(c.name).toLowerCase() === n.toLowerCase());
  if (clash) throw new AppError("conflict", `There is already a campaign called ${clash.name}`, 409);
}

export const campaignsCreate = defineCommand({
  name: "campaigns.create", roles: [...ROLES], description: "Start a booking campaign: name. It starts active. Returns { id }.",
  input: z.strictObject({ name }),
  run: (ctx, i) => run(ctx, async (w) => {
    const artistId = await artistIdOf(w);
    await refuseDuplicateName(w, artistId, i.name);
    return w.create("campaigns", { artistId, name: i.name, status: "active" });
  }),
});

export const campaignsRename = defineCommand({
  name: "campaigns.rename", roles: [...ROLES], description: "Rename a booking campaign.",
  input: z.strictObject({ id: id1, name }),
  run: (ctx, i) => run(ctx, async (w) => {
    const artistId = await artistIdOf(w);
    const c = await requireCampaign(w, i.id, artistId);
    if (c.name === i.name) return { id: i.id, changed: false };
    await refuseDuplicateName(w, artistId, i.name, i.id);
    await w.update("campaigns", i.id, { name: i.name });
    return { id: i.id, changed: true };
  }),
});

export const campaignsSetColumns = defineCommand({
  name: "campaigns.setColumns", roles: [...ROLES],
  description: "Choose a booking campaign's columns, in order, after Name (always first). view: \"list\" (the default: the campaign table) or \"sheet\" (the Spreadsheet view); each has its own list, and setting one leaves the other alone. Pass the whole list. List columns: appOpens (Applications open), applyBy (Apply by), dates (Festival dates), initial (Initial email), followUp (Follow-up), status (Status), nextStep (Next step), email (Email), phone (Phone); its default is initial, followUp, status, nextStep. Sheet columns: type, city, state, venueType, promoter, website, status, lineup, nextStep, due (the next step's date), pitchDates (Possible dates), notes, initial, subject, followUp, reply, lastContact, appOpens, applyBy, dates, email, phone (a venue's booking contact's, else the room's own line, else any contact's), form (Submission form: a venue's submissionForm, a festival year's applyUrl), weKnow; its default is status, lineup, nextStep, due, initial, subject, followUp, reply, city, email. The festival date columns are festival years' (venues show a dash).",
  input: z.strictObject({ id: id1, columns: z.array(anyColumn), view: z.enum(["list", "sheet"]).default("list") }),
  run: (ctx, i) => run(ctx, async (w) => {
    const c = await requireCampaign(w, i.id, await artistIdOf(w));
    const sheet = i.view === "sheet";
    const allowed = (sheet ? sheetColumn : campaignColumn).options as readonly string[];
    const wrong = i.columns.filter((k) => !allowed.includes(k));
    if (wrong.length) throw new AppError("invalid_input", `Not a ${sheet ? "sheet" : "list"} column: ${wrong.join(", ")}`, 400);
    const field = sheet ? "sheetColumns" : "columns";
    const columns = [...new Set(i.columns)];
    if (JSON.stringify(c[field] ?? null) === JSON.stringify(columns)) return { id: i.id, changed: false };
    await w.update("campaigns", i.id, { [field]: columns });
    return { id: i.id, changed: true };
  }),
});

/** close / reopen: status only. Pitches keep their campaignId either way. */
const setStatus = (status: "active" | "closed") => (ctx: Ctx, i: { id: string }) => run(ctx, async (w) => {
  const c = await requireCampaign(w, i.id, await artistIdOf(w));
  if (c.status === status) return { id: i.id, changed: false };
  await w.update("campaigns", i.id, { status });
  return { id: i.id, changed: true };
});

export const campaignsClose = defineCommand({
  name: "campaigns.close", roles: [...ROLES],
  description: "Close a booking campaign. Only its status changes: its pitches stay in it (the closed campaign keeps its history), and its active pitches show under Ongoing. campaigns.reopen undoes it.",
  input: z.strictObject({ id: id1 }),
  run: setStatus("closed"),
});

export const campaignsReopen = defineCommand({
  name: "campaigns.reopen", roles: [...ROLES], description: "Reopen a closed booking campaign.",
  input: z.strictObject({ id: id1 }),
  run: setStatus("active"),
});

export const pitchesSetCampaign = defineCommand({
  name: "pitches.setCampaign", roles: [...ROLES],
  description: "Put pitches in a booking campaign: ids (pitch ids), campaignId (an active campaign; null takes them out, back to Ongoing).",
  input: z.strictObject({ ids: z.array(id1).min(1), campaignId: id1.nullable() }),
  run: (ctx, i) => run(ctx, async (w) => {
    const artistId = await artistIdOf(w);
    if (i.campaignId) await requireActiveCampaign(w, i.campaignId, artistId);
    const changed: string[] = [];
    for (const id of [...new Set(i.ids)]) {
      const p = await w.get("pitches", id);
      if (!p || p.deletedAt) throw new AppError("not_found", "Pitch not found", 404);
      if ((p.campaignId ?? null) === i.campaignId) continue;
      await w.update("pitches", id, { campaignId: i.campaignId });
      changed.push(id);
    }
    return { ids: changed };
  }),
});

/** Map lookups at once: enough to be quick the first time a campaign is scored, few enough not to fight over the usage counter. */
const LOOKUPS = 5;
/** Where each town is, one lookup per town. A town the map doesn't know, or past the day's map limit, is null. */
async function placesOf(ctx: Ctx, towns: { city: string; state?: string }[]): Promise<Map<string, LatLng | null>> {
  const todo = [...new Map(towns.map((t) => [cityLabel(t), t]))];
  const out = new Map<string, LatLng | null>();
  await Promise.all(Array.from({ length: LOOKUPS }, async () => {
    for (let next = todo.shift(); next; next = todo.shift()) out.set(next[0], await geocodeCity(next[1], softChargeTo(ctx, "maps")));
  }));
  return out;
}

export const campaignsNextFestivals = defineCommand({
  name: "campaigns.nextFestivals", roles: [...ROLES],
  description:
    `The next ${NEXT_FESTIVALS} festivals to focus on in a booking campaign (id, or "${ONGOING}"), best first: the ones not pitched yet (Future Pitch or To Pitch), leaving out festivals that are over, that this band archived, or whose confirmed application deadline has passed. ` +
    "Each is scored 0 to 1 on genre (fit with the band's genres), location (straight-line miles from the band's home town, 0 from 200 miles out) and date (sooner is higher, 0 from a year out), and total is their sum. " +
    "miles is null when a town isn't known. homeTown is null when the band hasn't set one (artists.update homeTown): location is then 0 for all. total is how many festivals were scored. Read-only.",
  input: z.strictObject({ id: id1 }),
  async run(ctx, i): Promise<NextFestivals> {
    const [campaigns, pitches, artist, zone, gone] = await Promise.all([db.list(ctx, "campaigns"), db.list(ctx, "pitches"), db.get(ctx, "artists", ctx.artistId), zoneOf(ctx), archivedFor(ctx)]);
    const live = liveCampaigns(campaigns as unknown as CampaignLike[]);
    if (i.id !== ONGOING && !live.has(i.id)) throw new AppError("not_found", "Campaign not found", 404);
    const today = dateInZone(zone, ctx.now ?? new Date());
    const home = artist?.homeTown as HomeTown | undefined, ours = (artist?.genres ?? []) as string[];

    const wanted = pitches.filter((p) => p.target.kind === "edition" && isUnpitched(p.status) && inCampaign(p as unknown as { status: string; campaignId?: string }, i.id, live));
    const found = await Promise.all(wanted.map(async (p) => {
      const e = await db.get(ctx, "editions", p.target.id);
      if (!e || e.deletedAt || gone.edition({ id: e.id, festivalId: e.festivalId as string }) || !isCandidate(p.status, e as unknown as EditionLike, today)) return null;
      const f = await db.get(ctx, "festivals", e.festivalId);
      return f && !f.deletedAt ? { p, e, f } : null;
    }));
    const open = found.filter((x) => x !== null);
    // Without a home town there is no distance to work out, so nothing is looked up.
    const places = home ? await placesOf(ctx, [home, ...open.flatMap(({ f }) => (f.address ? [f.address] : []))]) : new Map<string, LatLng | null>();
    const from = home ? places.get(cityLabel(home)) ?? null : null;

    const rows = rankFestivals(open.map(({ p, e, f }): NextFestival => {
      const town = f.address ? cityLabel(f.address) : null;
      const to = town ? places.get(town) : null;
      const miles = from && to ? haversineMiles(from, to) : null;
      return {
        pitchId: p.id, editionId: e.id, festivalId: f.id, name: f.name, year: e.year, town, miles: miles === null ? null : Math.round(miles),
        ...(e.startDate ? { startDate: e.startDate } : {}), ...(e.endDate ? { endDate: e.endDate } : {}), ...(f.genres?.trim() ? { genres: f.genres.trim() } : {}),
        status: p.status, scores: scoreFestival({ genres: f.genres, miles, startDate: e.startDate }, ours, today),
      };
    }));
    return { homeTown: home ? cityLabel(home) : null, homeFound: !!from, total: rows.length, rows: rows.slice(0, NEXT_FESTIVALS) };
  },
});

export const campaignCommands = [campaignsNextFestivals, campaignsCreate, campaignsRename, campaignsSetColumns, campaignsClose, campaignsReopen, pitchesSetCampaign];
