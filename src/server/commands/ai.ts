/**
 * Read tools for AI (MCP) plus the safety-net commands: history undo and AI keys.
 * Everything here that reads returns plain JSON; writes go through db.ts like every other command.
 */
import { assertChatMayUndoSite } from "../sites/undoGuard";
import { z } from "zod";
import { defineCommand } from "./types";
import { db, type Doc } from "../db";
import { AppError } from "../errors";
import { undoRun, runsOf } from "../undo";
import { buildSearchItems, searchItems, isActive, todayStr, followUpFor, QUIET_DAYS, type FollowUpPitchLike } from "@/lib/booking";
import { zoneOf } from "../zone";
import { statsMovement, type StatLike } from "@/lib/stats";
import { DEFAULT_TRANSITION_SEC, setlistTotal, transitionOf } from "@/lib/music";
import { bandFolderId, bandmates } from "../music";
import { notesByVenue, privateOf, withNotes } from "../venues";
import { archivedFor, bandNotesBy, keepListed, withBandNote } from "../bandNotes";
import { dateStr, isNotedKind } from "@/schema";
import { pathOf } from "@/schema/owners";
import { isOff, publicShowName, showName, type ShowPlaceLike } from "@/lib/shows";

const READ = ["admin", "mcp"] as const;
const strict = z.strictObject;

// ---------- search ----------

const SEARCH_KINDS = ["venue", "promoter", "festival", "edition", "contact", "pitch"] as const;

export const search = defineCommand({
  name: "search", roles: [...READ],
  description:
    "Search booking records by name, city or person, including a contact's email (every word must match): venues, promoters, festivals, festival editions (years), contacts and pitches. " +
    "Returns {kind, id, name, sub} rows; use records.get with the id for the whole record. Search before creating anything so you do not make duplicates.",
  input: strict({ q: z.string().min(1), kinds: z.array(z.enum(SEARCH_KINDS)).optional(), limit: z.number().int().min(1).max(100).default(25) }),
  async run(ctx, i) {
    const [allVenues, promoters, allFestivals, contacts, allEditions, pitches] = await Promise.all(
      ["venues", "promoters", "festivals", "contacts", "editions", "pitches"].map((c) => db.list(ctx, c)),
    );
    // The shared directory with this band's notes laid over it (their contacts are searchable); a room the band archived is hidden.
    const notes = ctx.role === "member" ? new Map() : await notesByVenue(ctx);
    const venues = allVenues.filter((v) => !notes.get(v.id)?.deletedAt).map((v) => withNotes(v, notes.get(v.id) ?? null));
    // Festivals and promoters with this band's contacts on them (their contactIds are the band's notes); only this band's contacts.
    const artistId = ctx.artistId;
    const [fNotes, pNotes, gone] = await Promise.all([bandNotesBy(ctx, "festivals"), bandNotesBy(ctx, "promoters"), archivedFor(ctx)]);
    const { festivals, editions } = keepListed(allFestivals, allEditions, gone);
    const items = buildSearchItems({
      venues, contacts,
      promoters: promoters.map((p) => withBandNote("promoters", p, pNotes.get(p.id))), festivals: festivals.map((f) => withBandNote("festivals", f, fNotes.get(f.id))),
    } as never) as { kind: string; id: string; name: string; sub: string; haystack: string }[];
    for (const e of editions) items.push({ kind: "edition", id: e.id, name: `${e.festivalName} ${e.label}`, sub: ["Festival year", e.appDeadline?.date && `deadline ${e.appDeadline.date}`].filter(Boolean).join(" · "), haystack: `${e.festivalName} ${e.label} ${e.year}` });
    for (const p of pitches) items.push({ kind: "pitch", id: p.id, name: p.target.name, sub: `Pitch · ${p.status}`, haystack: `${p.target.name} ${p.status} ${p.notes ?? ""}` });
    const want = new Set<string>(i.kinds ?? SEARCH_KINDS);
    const hits = searchItems(items as never, i.q).filter((x) => want.has(x.kind)).slice(0, i.limit);
    return { count: hits.length, results: hits.map(({ kind, id, name, sub }) => ({ kind, id, name, sub })) };
  },
});

// ---------- records.get / records.list ----------

/** What an AI may read. Not users, AI keys or history. Musicians are whole for admins (contact details, userId); mcp gets names and ids only. */
const READABLE = [
  "venues", "venueTypes", "promoters", "acts", "festivals", "editions", "contacts", "pitches", "emailTemplates", "shows", "showDeals", "availability",
  "checklistTemplates", "setlistTemplates", "songs", "files", "setlists", "stagePlots", "rehearsals", "expenses", "statSnapshots", "artists", "musicians", "projects", "income", "payouts", "releases", "tours", "campaigns",
] as const;
const kindEnum = z.enum(READABLE);

function present(ctx: { role: string }, kind: string, d: Record<string, unknown>) {
  const o = { ...d };
  if (kind === "availability") delete o.linkTokens;
  if (kind === "stagePlots") o.share = { on: !!(o.share as { on?: boolean } | undefined)?.on };
  if (kind === "musicians" && ctx.role === "admin") return { id: o.id, name: o.name, instruments: o.instruments, active: o.active, archivedAt: o.archivedAt, email: o.email, phone: o.phone, payHandle: o.payHandle, userId: o.userId };
  // MCP gets the login id too (no contact details): it is who expenses.add / estimateGas / people.updateDriving name.
  if (kind === "musicians" && ctx.role === "mcp") return { id: o.id, name: o.name, instruments: o.instruments, active: o.active, ...(o.userId ? { userId: o.userId } : {}) };
  if (kind === "musicians") return { id: o.id, name: o.name, instruments: o.instruments, active: o.active };
  return o;
}

/**
 * Setlists and templates as the app shows them: totalSec is the full length, songs + breaks + a transition between each
 * two songs in a row, its own transitionSec or the default (the stored totalSec leaves transitions out). A setlist takes the default from its show; a template
 * counts the default.
 */
function withLength(d: Doc, show?: Doc | null): Doc {
  const transitionSec = show === undefined ? DEFAULT_TRANSITION_SEC : transitionOf(show as { transitionSec?: number } | null ?? undefined);
  return { ...d, totalSec: setlistTotal(d.items ?? [], transitionSec), transitionSec };
}

/** Booking campaigns (#82) are admins' only, like the rules: never through MCP. Every read is scoped to the ctx's artist by db.ts. */
const mayRead = (ctx: { role: string }, kind: string) => kind !== "campaigns" || ctx.role === "admin";

export const recordsGet = defineCommand({
  name: "records.get", roles: [...READ],
  description:
    "Read one record by kind and id (kinds: " + READABLE.join(", ") + "). A pitch also includes its timeline and comments; a show, the comments carried over from its pitch. " +
    "A venue includes this band's notes (and archived: true if the band hid it); a festival, edition, promoter or contact includes this band's notes (notes, payNotes, howToPitch; a festival or edition also archived: true if the band archived it), never another band's. Musicians include phone, email, pay handle and userId for admins (through MCP: names, instruments and userId, the id expenses.add, expenses.estimateGas forId and people.updateDriving take). showDeals and setlists have the same id as their show. " +
    "A setlist's or template's totalSec is its full length: songs + breaks + one transition between each two songs in a row, each the item's own transitionSec if it has one, else the default transitionSec (a setlist uses its show's, a template 30); quote that as the setlist's length. " +
    "A song's parts are who plays what ([{ musicianId, instruments }], [] = sits it out; names in context.now band); a setlist item's plays overrides them for that show. A song's writers are who wrote it, in credit order: { musicianId } is a band member (names in context.now band), { name } anyone else.",
  input: strict({ kind: kindEnum, id: z.string().min(1) }),
  async run(ctx, i) {
    const d = await db.get(ctx, i.kind, i.id);
    if (!d || d.deletedAt || !mayRead(ctx, i.kind)) throw new AppError("not_found", `${i.kind}/${i.id} not found`, 404);
    const kind = i.kind;
    const out: Record<string, unknown> = isNotedKind(kind)
      ? present(ctx, kind, withBandNote(kind, d, (await bandNotesBy(ctx, kind)).get(d.id)))
      : kind === "setlists" ? withLength(d, await db.get(ctx, "shows", d.id))
      : kind === "setlistTemplates" ? withLength(d)
      : present(ctx, kind, d);
    if (i.kind === "venues") {
      // The shared room plus this band's private notes (loadInNotes, notes, contactIds, promoterIds). Never another band's.
      const note = (await notesByVenue(ctx)).get(d.id) ?? null;
      Object.assign(out, withNotes(d, note));
      if (note?.deletedAt) out.archived = true;
    }
    if (kind === "festivals" || kind === "editions") {
      const gone = await archivedFor(ctx);
      if (kind === "festivals" ? gone.festival(d.id) : gone.edition({ id: d.id, festivalId: d.festivalId as string })) out.archived = true;
    }
    if (i.kind === "pitches") {
      out.activity = (await db.list(ctx, pathOf("activity", { artistId: ctx.artistId, parent: { kind: "pitches", id: i.id } }))).sort((a, b) => a.createdAt.toMillis() - b.createdAt.toMillis());
      out.comments = (await db.list(ctx, pathOf("comments", { artistId: ctx.artistId, parent: { kind: "pitches", id: i.id } }))).sort((a, b) => a.createdAt.toMillis() - b.createdAt.toMillis());
    }
    if (i.kind === "shows") out.comments = (await db.list(ctx, pathOf("comments", { artistId: ctx.artistId, parent: { kind: "shows", id: i.id } }))).sort((a, b) => a.createdAt.toMillis() - b.createdAt.toMillis());
    return out;
  },
});

/** A dotted path into a record ("address.city"). */
const at = (d: Record<string, any>, path: string): unknown => path.split(".").reduce<any>((o, k) => (o == null ? undefined : o[k]), d); // eslint-disable-line @typescript-eslint/no-explicit-any
const isEmpty = (v: unknown) => v == null || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length);

export const recordsList = defineCommand({
  name: "records.list", roles: [...READ],
  description:
    "List records of one kind (newest changes first), live ones only. Use search to find specific ones. Optional filters, combined with AND: " +
    "showId (expenses of a show; availability asks for a show), userId (whose expenses), pitchId (availability asks for a pitch), rehearsalId, " +
    "status (e.g. the Pitch List by status; pitch rows include every status, not just active ones), venueId (pitches or shows at a venue), " +
    "missing (dotted field paths that are empty, e.g. [\"address.city\"] for venues with no city). Setlist and template rows carry their full length in totalSec (transitions included, as records.get). count is every match, however small limit is: " +
    "for \"how many\" questions pass limit 1, and fields (e.g. [\"name\"]) to keep long lists short.",
  input: strict({
    kind: kindEnum, limit: z.number().int().min(1).max(200).default(50),
    showId: z.string().min(1).optional(), userId: z.string().min(1).optional(), rehearsalId: z.string().min(1).optional(), pitchId: z.string().min(1).optional(),
    status: z.string().min(1).optional(), venueId: z.string().min(1).optional(),
    missing: z.array(z.string().min(1)).optional(), fields: z.array(z.string().min(1)).optional(),
  }),
  async run(ctx, i) {
    let rows = mayRead(ctx, i.kind) ? await db.list(ctx, i.kind) : [];
    if (i.kind === "venues") {
      const notes = await notesByVenue(ctx);
      rows = rows.filter((v) => !notes.get(v.id)?.deletedAt).map((v) => withNotes(v, notes.get(v.id) ?? null));
    }
    const kind = i.kind;
    if (isNotedKind(kind)) {
      const notes = await bandNotesBy(ctx, kind);
      rows = rows.map((d) => withBandNote(kind, d, notes.get(d.id)));
      if (kind === "festivals" || kind === "editions") {
        const gone = await archivedFor(ctx);
        rows = kind === "festivals" ? keepListed(rows, [], gone).festivals : keepListed([], rows, gone).editions;
      }
    }
    if (i.kind === "setlists") {
      const shows = new Map((await db.list(ctx, "shows")).map((s) => [s.id, s]));
      rows = rows.map((d) => withLength(d, shows.get(d.id) ?? null));
    }
    if (i.kind === "setlistTemplates") rows = rows.map((d) => withLength(d));
    const venueOf = (d: Record<string, any>) => (i.kind === "shows" ? d.venue?.id : i.kind === "pitches" ? (d.target?.kind === "venue" ? d.target.id : undefined) : d.venueId);
    if (i.showId) rows = rows.filter((d) => d.showId === i.showId);
    if (i.userId) rows = rows.filter((d) => d.userId === i.userId);
    if (i.rehearsalId) rows = rows.filter((d) => d.rehearsalId === i.rehearsalId);
    if (i.pitchId) rows = rows.filter((d) => d.pitchId === i.pitchId);
    if (i.status) rows = rows.filter((d) => d.status === i.status);
    if (i.venueId) rows = rows.filter((d) => venueOf(d) === i.venueId);
    if (i.missing?.length) rows = rows.filter((d) => i.missing!.every((f) => isEmpty(at(d, f))));
    rows = rows.sort((a, b) => (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0));
    const shown = rows.slice(0, i.limit).map((r) => present(ctx, i.kind, r));
    return { count: rows.length, rows: i.fields?.length ? shown.map((r) => Object.fromEntries(["id", ...i.fields!].map((f) => [f, at(r, f) ?? null]))) : shown };
  },
});

// ---------- pitches.needingFollowUp ----------

export const pitchesNeedingFollowUp = defineCommand({
  name: "pitches.needingFollowUp", roles: [...READ],
  description:
    "Active pitches that need a nudge: next step due or overdue, or pitched/talking with no contact for `quietDays` (default 14). " +
    "Returns the pitch, why, days since last contact, and the people on the venue/promoter/festival with emails, ready for pitches.draftEmail.",
  input: strict({ quietDays: z.number().int().min(1).default(QUIET_DAYS), today: dateStr.optional() }),
  async run(ctx, i) {
    const zone = await zoneOf(ctx), today = i.today ?? todayStr(zone, ctx.now);
    const pitches = (await db.list(ctx, "pitches")).filter((p) => isActive(p.status));
    const contacts = new Map((await db.list(ctx, "contacts")).map((c) => [c.id, c]));
    const artistId = ctx.artistId;
    const out = [];
    for (const p of pitches) {
      const f = followUpFor(p as unknown as FollowUpPitchLike, today, zone, i.quietDays);
      if (!f) continue;
      const { reasons, daysSinceContact: quiet } = f;
      const kind = p.target.kind as string;
      const target = await db.get(ctx, kind === "venue" ? "venues" : kind === "promoter" ? "promoters" : "editions", p.target.id);
      // The band's contacts at the place: a venue's from its venueNotes, a promoter's or festival's (an edition's are its festival's) from the band's notes.
      let contactIds: string[] = kind === "venue" && target ? privateOf((await notesByVenue(ctx)).get(target.id) ?? target).contactIds
        : kind === "promoter" && target ? withBandNote("promoters", target, (await bandNotesBy(ctx, "promoters")).get(target.id)).contactIds ?? [] : [];
      const festival = kind === "edition" && target?.festivalId ? await db.get(ctx, "festivals", target.festivalId) : null;
      if (festival) contactIds = withBandNote("festivals", festival, (await bandNotesBy(ctx, "festivals")).get(festival.id)).contactIds ?? [];
      out.push({
        id: p.id, target: p.target, status: p.status, nextStep: p.nextStep ?? null, daysSinceContact: quiet ?? null, reasons,
        people: contactIds.map((c) => contacts.get(c)).filter(Boolean).map((c) => ({ id: c!.id, name: c!.name, title: c!.title, emails: c!.emails })),
      });
    }
    out.sort((a, b) => (b.daysSinceContact ?? 0) - (a.daysSinceContact ?? 0));
    return { today, count: out.length, pitches: out };
  },
});

// ---------- songs.missingFiles ----------

export const songsMissingFiles = defineCommand({
  name: "songs.missingFiles", roles: [...READ],
  description:
    "Songs (not retired or still being written) with no attached Drive file, which kinds each song has, and every attached file with a sharing problem: " +
    "who cannot open it, or it sits outside the band folder. Follow up with drive.search, files.attach, files.shareWithBand, files.copyToBand.",
  input: strict({}),
  async run(ctx) {
    const [songs, files, mates, folder] = await Promise.all([db.list(ctx, "songs"), db.list(ctx, "files"), bandmates(ctx), bandFolderId(ctx.artistId)]);
    const name = new Map(mates.map((m) => [m.id, m.name]));
    const live = songs.filter((s) => s.status !== "retired" && s.status !== "writing");
    const byTitle = new Map(songs.map((s) => [s.id, s.title as string]));
    const kindsOf = (id: string) => [...new Set(files.filter((f) => f.songId === id).map((f) => f.kind as string))];
    return {
      songsWithoutFiles: live.filter((s) => !files.some((f) => f.songId === s.id)).map((s) => ({ id: s.id, title: s.title, status: s.status, key: s.key ?? null })),
      songsWithoutChart: live.filter((s) => !kindsOf(s.id).includes("chart")).map((s) => ({ id: s.id, title: s.title })),
      songsWithoutDemo: live.filter((s) => !kindsOf(s.id).some((k) => k === "demo" || k === "recording")).map((s) => ({ id: s.id, title: s.title })),
      // Only files that have actually been looked up in Drive. An imported file has a driveFileId but no sharing or
      // inBandFolder yet: that is "not checked", not a problem to report, and reading the unset sharing would throw.
      sharingProblems: files.filter((f) => f.driveFileId && f.sharing !== undefined && f.inBandFolder !== undefined
        // With no band folder chosen, being outside it isn't a problem anyone can fix yet.
        && (f.sharing !== "ok" || (!!folder && !f.inBandFolder))).map((f) => ({
        fileId: f.id, title: f.title, kind: f.kind, song: f.songId ? byTitle.get(f.songId) ?? null : null, url: f.url,
        cannotOpen: f.sharing === "ok" ? [] : ((f.sharing as { missing: string[] }).missing).map((m) => ({ musicianId: m, name: name.get(m) ?? m })),
        outsideBandFolder: !!folder && !f.inBandFolder,
      })),
      bandFolderChosen: !!folder,
    };
  },
});

// ---------- availability.check ----------

export const availabilityCheck = defineCommand({
  name: "availability.check", roles: [...READ],
  description:
    "For each date: shows already on it (holds and confirmed), 'Can you play?' questions with who answered what and who has not, and a verdict " +
    "(conflict = a confirmed or hold show that day; asked = a question is open; free = nothing). Use before pitching dates.",
  input: strict({ dates: z.array(dateStr).min(1).max(60) }),
  async run(ctx, i) {
    const [shows, asks, musicians] = await Promise.all([db.list(ctx, "shows"), db.list(ctx, "availability"), db.list(ctx, "musicians")]);
    const name = new Map(musicians.map((m) => [m.id, m.name as string]));
    return {
      dates: [...new Set(i.dates)].sort().map((date) => {
        const onDay = shows.filter((s) => s.date === date && !isOff(s));
        const qs = asks.filter((a) => a.date === date).map((a) => ({
          id: a.id, label: a.label, closed: !!a.closedAt,
          answers: Object.fromEntries(Object.entries(a.responses as Record<string, { answer: string }>).map(([m, r]) => [name.get(m) ?? m, r.answer])),
          waitingOn: (a.askedMusicianIds as string[]).filter((m) => !a.responses?.[m]).map((m) => name.get(m) ?? m),
        }));
        const conflict = onDay.some((s) => s.status === "confirmed" || s.status === "hold" || s.status === "played");
        return {
          date, verdict: conflict ? "conflict" : qs.some((q) => !q.closed) ? "asked" : "free",
          shows: onDay.map((s) => ({ id: s.id, venue: showName(s as ShowPlaceLike), status: s.status })), asks: qs,
        };
      }),
    };
  },
});

// ---------- stats.movement ----------

export const statsMovementCmd = defineCommand({
  name: "stats.movement", roles: [...READ],
  description:
    "How followers, monthly listeners, streams and popularity moved from the day of each event to `windowDays` after (default 14). " +
    "Events are your played/confirmed shows plus the `releases` you pass in ({name, date}; the app has no release records). Missing snapshots are reported as missing, not guessed.",
  input: strict({
    releases: z.array(strict({ name: z.string().min(1), date: dateStr })).default([]),
    windowDays: z.number().int().min(1).max(90).default(14),
    includeShows: z.boolean().default(true), today: dateStr.optional(),
  }),
  async run(ctx, i) {
    const today = i.today ?? todayStr(await zoneOf(ctx), ctx.now);
    const [snaps, shows] = await Promise.all([db.list(ctx, "statSnapshots"), db.list(ctx, "shows")]);
    const s = snaps as unknown as StatLike[];
    const events = [
      ...i.releases.map((r) => ({ type: "release", name: r.name, date: r.date })),
      ...(i.includeShows ? shows.filter((x) => x.date <= today && (x.status === "played" || x.status === "confirmed")).map((x) => ({ type: "show", name: showName(x as ShowPlaceLike), date: x.date as string, id: x.id as string })) : []),
    ].sort((a, b) => a.date.localeCompare(b.date));
    return { windowDays: i.windowDays, events: events.map((e) => ({ ...e, movement: statsMovement(s, e.date, i.windowDays) })) };
  },
});

// ---------- history: undo ----------

export const historyUndoRun = defineCommand({
  name: "history.undoRun", roles: [...READ],
  description:
    "Undo everything one run changed, newest first: created records are archived, edits go back to their earlier values, archived records come back. " +
    "Each reversal is recorded as a new run (undo that to redo). Ledger entries are not touched and are listed as needing a correction. Email, calendar and Bandsintown effects are not undone. " +
    "Through MCP you may only undo runs you made yourself (see history.myRuns).",
  input: strict({ runId: z.string().min(1) }),
  run: async (ctx, i) => {
    await assertChatMayUndoSite(ctx, i.runId);
    return undoRun(ctx, i.runId, ctx.role === "mcp" ? { ownerUid: ctx.uid } : {});
  },
});

export const historyMyRuns = defineCommand({
  name: "history.myRuns", roles: [...READ],
  description: "Your recent runs (newest first) with how many changes each made, so you can pick one for history.undoRun.",
  input: strict({ limit: z.number().int().min(1).max(100).default(20) }),
  run: async (ctx, i) => ({ runs: await runsOf(ctx, i.limit), currentRunId: ctx.runId }),
});

export const aiCommands = [
  search, recordsGet, recordsList, pitchesNeedingFollowUp, songsMissingFiles, availabilityCheck, statsMovementCmd,
  historyUndoRun, historyMyRuns,
];
