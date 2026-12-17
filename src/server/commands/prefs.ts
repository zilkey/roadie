import { z } from "zod";
import { SectionOrderInput, SectionSetInput } from "@/schema/sections";
import { PrintOptions } from "@/schema/print";
import { AppError } from "../errors";
import { db } from "../db";
import { roleIn } from "@/schema";
import { campaignView, setCampaignView, setListView, calendarTours, setCalendarTours, festivalYear, setFestivalYear, setTheme, setlistTransitions, setSetlistTransitions, dismissDayOf, dismissSetup, hiddenSections, printPrefs, setupDismissed, sectionOrder, setSectionHidden, setSectionOrder, setPrintPrefs } from "../prefs";
import type { Ctx } from "../ctx";
import { defineCommand } from "./types";
import { zoneOf } from "../zone";
import { dayOfKey } from "@/lib/dayOf";

export const sectionsSetHidden = defineCommand({
  name: "sections.setHidden", roles: ["admin", "member"], input: SectionSetInput,
  description: "Hide a main section (shows, booking, templates, songs, setlists, rehearsals, money; not Calendar, which is always first) from the caller's main nav into the More menu, or bring it back (hidden:false). Nothing is deleted and the pages still work.",
  async run(ctx, i) { return { section: i.section, hidden: i.hidden, hiddenSections: await setSectionHidden(ctx.uid, ctx.role, i.section, i.hidden) }; },
});
export const sectionsHidden = defineCommand({
  name: "sections.hidden", roles: ["admin", "member"], input: z.strictObject({}),
  description: "Which main sections the caller has tucked into the More menu.",
  async run(ctx) { return { hiddenSections: await hiddenSections(ctx.uid, ctx.role) }; },
});

export const sectionsSetOrder = defineCommand({
  name: "sections.setOrder", roles: ["admin", "member"], input: SectionOrderInput,
  description: "Set the order of the caller's main sections after Calendar, which is always first (shows, booking, templates, songs, setlists, rehearsals, money). Sections left out go to the end in their default order.",
  async run(ctx, i) { return { order: await setSectionOrder(ctx.uid, i.order) }; },
});
export const sectionsOrder = defineCommand({
  name: "sections.order", roles: ["admin", "member"], input: z.strictObject({}),
  description: "The order of the caller's main sections.",
  async run(ctx) { return { order: await sectionOrder(ctx.uid) }; },
});

const artistOf = (ctx: Ctx) => ctx.artistId;
export const setlistsPrintPrefs = defineCommand({
  name: "setlists.printPrefs", roles: ["admin", "member"], input: z.strictObject({}),
  description: "How the caller last printed a setlist for this artist (copy, sheets, fields, titles, header, paper); options is null if they never did.",
  async run(ctx) { return { options: await printPrefs(ctx.uid, artistOf(ctx)) }; },
});
export const setlistsSetPrintPrefs = defineCommand({
  name: "setlists.setPrintPrefs", roles: ["admin", "member"], input: z.strictObject({ options: PrintOptions }),
  description: "Remember how the caller prints setlists for this artist; the Print dialog and setlists.printLink start from it. Personal: nobody else's prints change.",
  async run(ctx, i) { await setPrintPrefs(ctx.uid, artistOf(ctx), i.options); return { options: i.options }; },
});

export const setlistsSetShowTransitions = defineCommand({
  name: "setlists.setShowTransitions", roles: ["admin", "member"], input: z.strictObject({ on: z.boolean() }),
  description: "Show (on:true) or hide the transitions between songs in the caller's setlist editors: under each song, what changes from the song above (its song fields marked In setlists) and the band's transition notes. Personal: nobody else's view changes. Off by default.",
  async run(ctx, i) { await setSetlistTransitions(ctx.uid, i.on); return { on: i.on }; },
});
export const setlistsShowTransitions = defineCommand({
  name: "setlists.showTransitions", roles: ["admin", "member"], input: z.strictObject({}),
  description: "Whether the caller has Show transitions switched on in setlist editors.",
  async run(ctx) { return { on: await setlistTransitions(ctx.uid) }; },
});

export const artistsSetupStatus = defineCommand({
  name: "artists.setupStatus", roles: ["admin"], input: z.strictObject({}),
  description: "What is still to do after starting this band, for Home's \"Finish setting up\" card: people (anyone besides the creator is in the band), links (any link set), google (Google connected), and dismissed (the caller hid the card).",
  async run(ctx) {
    const artistId = artistOf(ctx);
    const [artist, users, dismissed] = await Promise.all([db.get(ctx, "artists", artistId), db.list(ctx, "users", (q) => q.where("artistIds", "array-contains", ctx.artistId)), setupDismissed(ctx.uid, artistId)]);
    const members = users.filter((u) => !u.deletedAt && ["admin", "member"].includes(roleIn(u, artistId) ?? "")).length;
    const links = Object.values((artist?.links ?? {}) as Record<string, unknown>).some((v) => typeof v === "string" && v.trim() !== "")
      || (typeof artist?.signalGroupUrl === "string" && artist.signalGroupUrl.trim() !== "");
    return { people: members > 1, links, google: !!artist?.google, dismissed };
  },
});
export const artistsDismissSetup = defineCommand({
  name: "artists.dismissSetup", roles: ["admin"], input: z.strictObject({}),
  description: "Hide Home's \"Finish setting up\" card for the caller in this artist. Personal: nobody else's Home changes.",
  async run(ctx) { await dismissSetup(ctx.uid, artistOf(ctx)); return { dismissed: true }; },
});

export const calendarSetTours = defineCommand({
  name: "calendar.setTours", roles: ["admin", "member"], input: z.strictObject({ on: z.boolean() }),
  description: "Show (on:true) or hide the Tours layer on the caller's Calendar: a bar for each tour across its days, with its drives, stays and open dates. Personal: nobody else's Calendar changes. Off by default.",
  async run(ctx, i) { await setCalendarTours(ctx.uid, i.on); return { on: i.on }; },
});
export const calendarToursOn = defineCommand({
  name: "calendar.tours", roles: ["admin", "member"], input: z.strictObject({}),
  description: "Whether the caller has the Tours layer switched on in their Calendar.",
  async run(ctx) { return { on: await calendarTours(ctx.uid) }; },
});

export const themeSet = defineCommand({
  name: "theme.set", roles: ["admin", "member"], input: z.strictObject({ theme: z.enum(["auto", "light", "dark"]) }),
  description: "Set the caller's colour theme in the app: auto (follow the device's light or dark setting, the default), light or dark. Personal, and it follows them to every device.",
  async run(ctx, i) { await setTheme(ctx.uid, i.theme); return { theme: i.theme }; },
});

export const dayOfDismiss = defineCommand({
  name: "dayOf.dismiss", roles: ["admin", "member"], input: z.strictObject({ kind: z.enum(["show", "rehearsal"]), id: z.string().min(1) }),
  description: "Hide the day-of banner (the bar above the nav on a show or rehearsal day) for one show or rehearsal, for the caller only. Personal: everyone else still sees it, and the next show or rehearsal still appears. Nothing about the show or rehearsal changes.",
  async run(ctx, i) {
    const artistId = artistOf(ctx);
    const doc = await db.get(ctx, i.kind === "show" ? "shows" : "rehearsals", i.id);
    if (!doc || doc.deletedAt) throw new AppError("not_found", i.kind === "show" ? "Show not found" : "Rehearsal not found", 404);
    const key = dayOfKey(i.kind, i.id, doc.date as string);
    await dismissDayOf(ctx.uid, artistId, key, await zoneOf(ctx));
    return { dismissed: key };
  },
});

export const festivalsSetYear = defineCommand({
  name: "festivals.setYear", roles: ["admin", "member"], input: z.strictObject({ year: z.number().int().min(1900).max(2200).nullable() }),
  description: "Filter the caller's Booking › Festivals & series list to one edition year (null = all years, the default). Festivals with no edition yet stay listed. Personal and remembered: nobody else's list changes.",
  async run(ctx, i) { await setFestivalYear(ctx.uid, artistOf(ctx), i.year); return { year: i.year }; },
});
export const festivalsYear = defineCommand({
  name: "festivals.year", roles: ["admin", "member"], input: z.strictObject({}),
  description: "The edition year the caller filters Booking › Festivals & series by (null = all years).",
  async run(ctx) { return { year: await festivalYear(ctx.uid, artistOf(ctx)) }; },
});

export const prefsSetCampaignView = defineCommand({
  name: "prefs.setCampaignView", roles: ["admin"], input: z.strictObject({ view: z.enum(["list", "sheet"]) }),
  description: "Show the caller's Booking campaign pages as the List (the campaign table, the default) or the Spreadsheet. Personal: nobody else's pages change.",
  async run(ctx, i) { await setCampaignView(ctx.uid, artistOf(ctx), i.view); return { view: await campaignView(ctx.uid, artistOf(ctx)) }; },
});

const ListKey = z.string().min(1).max(80);
export const prefsSetListView = defineCommand({
  name: "prefs.setListView", roles: ["admin", "member"],
  input: z.strictObject({
    page: z.string().regex(/^(\*|[a-z0-9][a-z0-9-]{0,39})$/), view: z.enum(["grid", "list"]).optional(),
    order: z.array(ListKey).max(80).optional(), hidden: z.array(ListKey).max(80).optional(), groupBy: z.string().min(1).max(40).optional(),
  }),
  description: "Remember how the caller's list pages look: grid or list, which columns show and their order, and how rows are grouped. Personal, per page and per band: nobody else's pages change.",
  async run(ctx, i) { const { page, ...patch } = i; return { page, prefs: await setListView(ctx.uid, artistOf(ctx), page, patch) }; },
});

export const prefsCommands = [prefsSetCampaignView, prefsSetListView, festivalsSetYear, festivalsYear, themeSet, dayOfDismiss, calendarSetTours, calendarToursOn, artistsSetupStatus, artistsDismissSetup, sectionsSetHidden, sectionsHidden, sectionsSetOrder, sectionsOrder, setlistsPrintPrefs, setlistsSetPrintPrefs, setlistsSetShowTransitions, setlistsShowTransitions];
