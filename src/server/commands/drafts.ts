import { z } from "zod";
import { DraftPath, DraftSaveInput } from "@/schema/drafts";
import { clearDraft, listDrafts, saveDraft } from "../drafts";
import { defineCommand } from "./types";
import { run, type Doc, type Writer } from "../db";
import type { Ctx } from "../ctx";
import { AppError } from "../errors";
import { dateInZone } from "@/lib/timezone";
import { zoneOf } from "../zone";
import { ensureBandsintownItem } from "../bandsintown";
import { DRAFT_KINDS, DRAFT_TITLE, missingFor, type DraftKind } from "@/lib/recordDrafts";
import { ShowCreateIn, createShow, linkPitch } from "./shows";
import { artistFor, defaultProjectIdFor } from "./projects";

export const draftsSave = defineCommand({
  name: "drafts.save", roles: ["admin", "member"], input: DraftSaveInput,
  description: "Save what the caller has typed but not submitted, keyed by the Firestore path of the form (last write wins). Personal scratch space: no history, not undoable.",
  run: (ctx, i) => saveDraft(ctx.uid, i),
});
export const draftsClear = defineCommand({
  name: "drafts.clear", roles: ["admin", "member"], input: z.strictObject({ path: DraftPath }),
  description: "Throw away the caller's unsubmitted draft at this path.",
  async run(ctx, i) { await clearDraft(ctx.uid, i.path); return { path: i.path }; },
});
export const draftsList = defineCommand({
  name: "drafts.list", roles: ["admin", "member"], input: z.strictObject({}),
  description: "The caller's unsubmitted drafts (30-day expiry), newest first.",
  async run(ctx) {
    return { drafts: (await listDrafts(ctx.uid)).map((d) => ({ path: d.path, title: d.title, route: d.route, values: d.values, updatedAt: d.updatedAt.toMillis() })) };
  },
});

// ---------- "New" = create, then edit: the record is made at once, as a draft ----------

const kindIn = z.enum(DRAFT_KINDS);
const COLLECTION: Record<DraftKind, string> = { shows: "shows", songs: "songs", releases: "releases", tours: "tours", rehearsals: "rehearsals" };

export const draftsStart = defineCommand({
  name: "drafts.start", roles: ["admin"],
  description: "What the New button does: create a record straight away as a DRAFT (shows, songs, releases, tours, rehearsals) and return its id, so its page opens with the title focused. " +
    "A draft has no side effects (no pitch link, money, Bandsintown item or calendar event) and is left out of lists and totals until drafts.publish. For a show, pitchId starts it from that pitch (venue, who's playing) and date picks the day. " +
    "Not offered to Roadie or MCP: they create real records with shows.create, songs.create and the rest.",
  input: z.strictObject({
    kind: kindIn, pitchId: z.string().min(1).optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    /** songs: start in the Writing phase. */
    writing: z.boolean().optional(),
  }),
  async run(ctx, i) {
    const today = dateInZone(await zoneOf(ctx), ctx.now ?? new Date());
    await sweepUntouched(ctx).catch(() => undefined); // empty drafts left behind by closed tabs don't pile up
    return run(ctx, async (w) => {
      const artist = await artistFor(w);
      switch (i.kind) {
        case "shows": {
          const input = ShowCreateIn.parse({ ...(i.pitchId ? { pitchId: i.pitchId } : {}), date: i.date ?? today, status: "confirmed", kind: "venue" });
          return { id: await createShow(w, ctx, input, { draft: true }) };
        }
        case "songs": {
          const r = await w.create("songs", { title: DRAFT_TITLE.songs, status: i.writing ? "writing" : "learning" }, { draft: true });
          return { id: r.id };
        }
        case "releases": {
          const project = await w.create("projects", { kind: "release", name: DRAFT_TITLE.releases, status: "open" }, { draft: true });
          const r = await w.create("releases", { title: DRAFT_TITLE.releases, kind: "album", projectId: project.id }, { draft: true });
          return { id: r.id, projectId: project.id };
        }
        case "tours": {
          const projectId = await defaultProjectIdFor(w, artist.id);
          if (!projectId) throw new AppError("invalid_state", "There is no default project yet: create one with projects.create (isDefault) first", 409);
          const r = await w.create("tours", { name: DRAFT_TITLE.tours, status: "planning", projectId, personnel: [] }, { draft: true });
          return { id: r.id };
        }
        case "rehearsals": {
          const projectId = await defaultProjectIdFor(w, artist.id);
          // Where defaults to the place used last (most recent rehearsal that has one).
          const last = (await w.query("rehearsals")).filter((r) => (r.location as { address?: string } | undefined)?.address)
            .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0]?.location;
          const r = await w.create("rehearsals", { date: i.date ?? today, personnel: [], songs: [], ...(projectId ? { projectId } : {}), ...(last ? { location: last } : {}) }, { draft: true });
          return { id: r.id };
        }
      }
    });
  },
});

/** The draft, or not_found; a record that is already real is not_found here (publish and discard only touch drafts). */
async function requireDraft(w: Writer, kind: DraftKind, id: string): Promise<Doc> {
  const d = await w.get(COLLECTION[kind], id);
  if (!d || d.deletedAt || !d.draft) throw new AppError("not_found", "That draft isn't here (already added, or discarded)", 404);
  return d;
}

export const draftsPublish = defineCommand({
  name: "drafts.publish", roles: ["admin"],
  description: "Finish a draft (the page's \"Add show\", \"Add song\"... button): it becomes a real record and does what a real one does (a show gets its pitch linked and its Bandsintown to-do). " +
    "Refused with invalid_state, saying what is missing, until the draft has what it needs. Never done automatically.",
  input: z.strictObject({ kind: kindIn, id: z.string().min(1), /** shows: "Add as hold" or "Add confirmed" (a new show starts confirmed). */ status: z.enum(["hold", "confirmed"]).optional() }),
  async run(ctx, { kind, id, status }) {
    await run(ctx, async (w) => {
      const d = await requireDraft(w, kind, id);
      const missing = missingFor(kind, d);
      if (missing) throw new AppError("invalid_state", `Not ready to add: ${missing}`, 409);
      if (kind === "shows" && status && d.status !== status) {
        await w.update("shows", id, { status, statusHistory: [...((d.statusHistory as unknown[] | undefined) ?? []), { status, by: ctx.uid, at: w.now.toDate().toISOString() }] });
      }
      await w.publish(COLLECTION[kind], id);
      if (kind === "shows") {
        await w.publish("showDeals", id);
        const deal = await w.get("showDeals", id);
        const pitchId = deal?.pitchId as string | undefined;
        const pitch = pitchId ? await w.get("pitches", pitchId) : null;
        if (pitchId && pitch && !pitch.deletedAt && !(pitch.showIds as string[]).includes(id)) await linkPitch(w, pitch, pitchId, id, d.date as string);
      }
      if (kind === "releases" && d.projectId) await w.publish("projects", d.projectId as string);
    });
    if (kind === "shows") await ensureBandsintownItem(ctx, id);
    return { id };
  },
});

/** Soft-delete a draft (and what travels with it). */
async function dropDraft(w: Writer, kind: DraftKind, d: Doc) {
  await w.softDelete(COLLECTION[kind], d.id);
  if (kind === "shows" && (await w.get("showDeals", d.id))) await w.softDelete("showDeals", d.id);
  if (kind === "releases" && d.projectId) await w.softDelete("projects", d.projectId as string);
}

/** Nothing has been typed into it since "New" made it (its first save is rev 1). */
export const isUntouched = (d: Doc) => !!d.draft && ((d.rev as number | undefined) ?? 1) <= 1;

export const draftsDiscard = defineCommand({
  name: "drafts.discard", roles: ["admin"],
  description: "Throw away a draft record (the page's \"Discard draft\"). Only drafts: a real record is archived with its own remove command. Undo brings it back.",
  input: z.strictObject({ kind: kindIn, id: z.string().min(1) }),
  async run(ctx, { kind, id }) {
    await run(ctx, async (w) => { await dropDraft(w, kind, await requireDraft(w, kind, id)); });
    return { id };
  },
});

export const draftsDropUntouched = defineCommand({
  name: "drafts.dropUntouched", roles: ["admin"],
  description: "A draft page was left without anything typed into it: throw the draft away (no Undo, nothing was lost). A draft that has been edited is kept. Not offered to Roadie or MCP.",
  input: z.strictObject({ kind: kindIn, id: z.string().min(1) }),
  async run(ctx, { kind, id }) {
    return run(ctx, async (w) => {
      const d = await w.get(COLLECTION[kind], id);
      if (!d || d.deletedAt || !isUntouched(d) || d.createdBy !== ctx.uid) return { dropped: false };
      await dropDraft(w, kind, d);
      return { dropped: true };
    });
  },
});

/** The caller's untouched drafts of every kind older than `olderThanMs` (tabs closed before the page could clean up). */
export async function sweepUntouched(ctx: Ctx, olderThanMs = 60_000) {
  await run(ctx, async (w) => {
    const cutoff = (ctx.now ?? new Date()).getTime() - olderThanMs;
    for (const kind of DRAFT_KINDS) {
      const rows = await w.query(COLLECTION[kind], (q) => q.where("draft", "==", true).where("createdBy", "==", ctx.uid), { includeDrafts: true });
      for (const d of rows) {
        const made = (d.createdAt as { toMillis?(): number } | undefined)?.toMillis?.() ?? Infinity;
        if (isUntouched(d) && made < cutoff) await dropDraft(w, kind, d);
      }
    }
  });
}
export const draftCommands = [draftsSave, draftsClear, draftsList, draftsStart, draftsPublish, draftsDiscard, draftsDropUntouched];
