import { z } from "zod";
import { defineCommand } from "./types";
import { idInput, patchInput } from "./util";
import { db, run, type Doc, type Writer } from "../db";
import type { Ctx } from "../ctx";
import { AppError } from "../errors";
import { driveClient, type DriveFile } from "../integrations";
import { FOLDER_MIME } from "../integrations/drive";
import { IntegrationError } from "../integrations/http";
import { calendarLink, calendarPreview, calendarRemove, calendarSend, deleteEvent } from "../calendarSync";
import { assertInBandFolder, bandFolders, bandmates, inspect, sharingOf, type Bandmate } from "../music";
import { readDocText } from "../docText";
import { driveIdFromUrl, guessKey, guessKind, hasTransition, isAttachable, isGoogleDoc, providerFor, setlistTotal, transitionOf } from "@/lib/music";
import { canonical, cleanPlays, removedInstruments, type PartMusician } from "@/lib/parts";
import { showName, type ShowPlaceLike } from "@/lib/shows";
import { resolveWriters, writerNames } from "@/lib/writers";
import { SongInput, SongPart, type SongWriter, dateStr, timeStr, rehearsalLocation, agendaEntry } from "@/schema";
import { agendaRows, entriesOf, reslot, storedAgenda, type AgendaEntry } from "@/lib/rehearsalAgenda";
import { artistFor, defaultProjectIdFor, requireOpenProject } from "./projects";

const kindEnum = z.enum(["chart", "demo", "rehearsal", "recording", "reference", "lyrics", "stems", "other"]);
// Exactly one of driveFileId (looked up in Drive) or url (a Spotify/YouTube/web link, no lookup; provider is guessed from the url unless given).
const AttachDrive = z.strictObject({ driveFileId: z.string().min(1), kind: kindEnum.optional(), key: z.string().optional(), title: z.string().optional() });
const AttachLink = z.strictObject({ url: z.string().url(), provider: z.enum(["spotify", "youtube", "web"]).optional(), kind: kindEnum.optional(), title: z.string().optional(), description: z.string().optional() });
const AttachFile = z.union([AttachDrive, AttachLink]);
type Attach = z.infer<typeof AttachFile>;

// ---------- files ----------

async function buildFileDocs(ctx: Ctx, files: Attach[], parent: { songId?: string; rehearsalId?: string }, defaultKind?: z.infer<typeof kindEnum>) {
  const [mates, { all: folder }] = await Promise.all([bandmates(ctx), bandFolders(ctx.artistId)]);
  const drive = driveClient({ artistId: ctx.artistId });
  const out: Record<string, unknown>[] = [];
  for (const a of files) {
    if (!("driveFileId" in a)) {
      // A link: built from what we were told, with NO network call and no Drive fields (see schema/files.ts).
      const p = a.provider ?? providerFor(a.url);
      if (p === "drive") throw new AppError("invalid_input", "Attach Drive files by driveFileId, not url", 400);
      const title = a.title?.trim() || a.url;
      out.push({ kind: a.kind ?? defaultKind ?? guessKind(title, undefined, p), title, ...parent, ...(a.description?.trim() ? { description: a.description.trim() } : {}), provider: p, url: a.url, checkedAt: new Date() });
      continue;
    }
    const f = await assertInBandFolder(ctx, a.driveFileId, drive);
    const ins = await inspect(f, mates, folder, drive);
    const kind = a.kind ?? defaultKind ?? guessKind(f.name, f.mimeType);
    const key = a.key ?? (kind === "chart" ? guessKey(f.name) : undefined);
    out.push({
      kind, title: a.title?.trim() || f.name, ...parent, ...(key ? { key } : {}),
      driveFileId: f.id, provider: "drive", url: f.webViewLink, mimeType: f.mimeType, ownerEmail: f.ownerEmail,
      inBandFolder: ins.inBandFolder, sharing: sharingOf(ins.missing), checkedAt: new Date(),
    });
  }
  return out;
}

/** Create file docs, skipping ones already attached to the same song/rehearsal. */
async function writeFiles(w: Writer, docs: Record<string, unknown>[]) {
  const ids: string[] = [];
  let skipped = 0;
  for (const d of docs) {
    // Links have no driveFileId (and where(..., undefined) is rejected), so they dedupe on url instead.
    const same = d.driveFileId
      ? await w.query("files", (q) => q.where("driveFileId", "==", d.driveFileId))
      : await w.query("files", (q) => q.where("url", "==", d.url));
    if (same.some((s) => s.songId === d.songId && s.rehearsalId === d.rehearsalId)) { skipped++; continue; }
    ids.push((await w.create("files", d)).id);
  }
  return { ids, skipped };
}

export const driveSearch = defineCommand({
  name: "drive.search",
  roles: ["admin", "mcp"],
  description: "Search Drive for audio, video, Docs, Word and PDF files matching a song title (all:true: any kind of file but folders, for release artwork and the like). q can also be a Drive or Docs link: that one file comes back, whatever its type. Each hit says which band members can't open it and whether it is in the band folder.",
  input: z.strictObject({ q: z.string().min(1), all: z.boolean().optional() }),
  async run(ctx, { q, all }) {
    const drive = driveClient({ artistId: ctx.artistId });
    // A pasted link names the file outright, so it isn't filtered by type (a folder still isn't a file).
    const linked = driveIdFromUrl(q);
    const [hits, mates, { all: folder }] = await Promise.all([linked ? linkedFile(drive, linked) : drive.search({ q }), bandmates(ctx), bandFolders(ctx.artistId)]);
    const out = [];
    for (const f of hits.filter((h) => (all || linked ? h.mimeType !== FOLDER_MIME : isAttachable(h.mimeType)))) {
      const ins = await inspect(f, mates, folder, drive);
      const kind = guessKind(f.name, f.mimeType);
      out.push({
        driveFileId: f.id, name: f.name, mimeType: f.mimeType, url: f.webViewLink, ownerEmail: f.ownerEmail,
        inBandFolder: ins.inBandFolder, missing: ins.missing, kind, key: kind === "chart" ? guessKey(f.name) ?? null : null,
      });
    }
    return { files: out, bandmates: mates };
  },
});

/** The one file a pasted link names, or a plain error when the band's Google account can't see it. */
async function linkedFile(drive: ReturnType<typeof driveClient>, id: string): Promise<DriveFile[]> {
  try { return [await drive.get(id)]; } catch (e) {
    if (e instanceof IntegrationError && (e.status === 404 || e.status === 403)) {
      throw new AppError("not_found", "Roadie can't open that Drive link. Share the file with the band's Google account, or search by name.", 404);
    }
    throw e;
  }
}

export const filesAttach = defineCommand({
  name: "files.attach",
  roles: ["admin", "mcp"],
  description: "Attach Drive files (driveFileId) or links (url: Spotify, YouTube, any web page) to a song, a rehearsal, or both (a song's take at that rehearsal) as files docs. For Drive files kind, key, owner, inBandFolder and sharing are filled in from Drive; links get none of those.",
  input: z.strictObject({ songId: z.string().min(1).optional(), rehearsalId: z.string().min(1).optional(), files: z.array(AttachFile).min(1) })
    .refine((v) => !!v.songId || !!v.rehearsalId, "Give a songId, a rehearsalId or both"),
  async run(ctx, input) {
    const parent = { ...(input.songId ? { songId: input.songId } : {}), ...(input.rehearsalId ? { rehearsalId: input.rehearsalId } : {}) };
    const docs = await buildFileDocs(ctx, input.files, parent, input.rehearsalId ? "rehearsal" : undefined);
    return run(ctx, async (w) => {
      if (input.songId) { const s = await w.get("songs", input.songId); if (!s || s.deletedAt) throw new AppError("not_found", "Song not found", 404); }
      if (input.rehearsalId) { const r = await w.get("rehearsals", input.rehearsalId); if (!r || r.deletedAt) throw new AppError("not_found", "Rehearsal not found", 404); }
      return writeFiles(w, docs);
    });
  },
});

export const filesUpdate = defineCommand({
  name: "files.update",
  roles: ["admin", "mcp"],
  description: "Change a file's kind, key, title or description (links: what it is, e.g. a reference track; null clears it).",
  input: z.strictObject({ id: z.string().min(1), patch: z.strictObject({ kind: kindEnum.optional(), key: z.string().nullable().optional(), title: z.string().min(1).optional(), description: z.string().nullable().optional() }) }),
  run: (ctx, { id, patch }) => db.update(ctx, "files", id, patch),
});
export const filesRemove = defineCommand({
  name: "files.remove",
  roles: ["admin", "mcp"],
  description: "Detach a file from its song (the Drive file is untouched).",
  input: idInput,
  run: (ctx, { id }) => db.softDelete(ctx, "files", id),
});

async function liveFiles(ctx: Ctx, ids?: string[]): Promise<Doc[]> {
  // Only Drive files have anything to check or repair; links have no driveFileId, sharing or inBandFolder.
  const all = (await db.list(ctx, "files")).filter((f) => f.driveFileId);
  return ids ? all.filter((f) => ids.includes(f.id)) : all;
}

type Fix = "check" | "share" | "copy";

/** Apply a Drive-level fix to one file. "copy" puts a shared copy in the Charts folder, "share" adds the people who can't open it. */
export const NO_CHARTS_FOLDER = "You need to tell me where the lyrics and charts should go: choose the Charts folder on Settings > Google";
type Folders = Awaited<ReturnType<typeof bandFolders>>;

async function fixInDrive(ctx: Ctx, id: string, fix: Fix, mates: Bandmate[], folders: Folders) {
  const folder = folders.all;
  const drive = driveClient({ artistId: ctx.artistId });
  // Sharing or copying needs the file to be this artist's (tenancy plan D3); a check only reads it.
  let file = fix === "check" ? await drive.get(id) : await assertInBandFolder(ctx, id, drive);
  let ins = await inspect(file, mates, folder, drive);
  let fixed = false;
  if (fix === "copy" && !ins.inBandFolder) {
    if (!folders.charts) throw new AppError("no_charts_folder", NO_CHARTS_FOLDER, 400);
    const copy = await drive.copy(file.id, { parentId: folders.charts, name: file.name });
    // Share the copy with the band so it holds without relying on the folder's sharing.
    file = await drive.share(copy.id, mates.map((m) => m.email));
    ins = await inspect(file, mates, folder, drive);
    fixed = true;
  } else if (fix === "share" && ins.missing.length) {
    file = await drive.share(file.id, mates.filter((m) => ins.missing.includes(m.id)).map((m) => m.email));
    ins = await inspect(file, mates, folder, drive);
    fixed = true;
  }
  return { file, ins, fixed, moved: file.id !== id };
}

/** Re-reads Drive for each file (after an optional fix) and writes mimeType, sharing, inBandFolder and checkedAt. */
async function refresh(ctx: Ctx, files: Doc[], fix: Fix) {
  const [mates, folders] = await Promise.all([bandmates(ctx), bandFolders(ctx.artistId)]);
  if (fix === "copy" && !folders.charts) throw new AppError("no_charts_folder", NO_CHARTS_FOLDER, 400);
  const folder = folders.band;
  const updates: { id: string; patch: Record<string, unknown> }[] = [];
  const errors: { id: string; title: string; message: string }[] = [];
  let fixed = 0;
  for (const f of files) {
    try {
      const r = await fixInDrive(ctx, f.driveFileId, fix, mates, folders);
      if (r.fixed) fixed++;
      updates.push({ id: f.id, patch: {
        ...(r.moved ? { driveFileId: r.file.id, url: r.file.webViewLink, ownerEmail: r.file.ownerEmail } : {}),
        mimeType: r.file.mimeType, inBandFolder: r.ins.inBandFolder, sharing: sharingOf(r.ins.missing), checkedAt: new Date(),
      } });
    } catch (e) {
      errors.push({ id: f.id, title: f.title, message: (e as Error).message });
    }
  }
  await run(ctx, async (w) => { for (const u of updates) await w.update("files", u.id, u.patch); });
  const withGaps = updates.filter((u) => u.patch.sharing !== "ok").length;
  // Without a band folder nothing is in it, so "outside" means nothing: null, and bandFolder says why.
  const outsideBandFolder = folder ? updates.filter((u) => !u.patch.inBandFolder).length : null;
  return { checked: updates.length, fixed, withGaps, outsideBandFolder, bandFolder: !!folder, errors };
}

export const driveFix = defineCommand({
  name: "drive.fix",
  roles: ["admin", "mcp"],
  description: "Before attaching: copy Drive files into the band's Charts folder (lyrics, chord sheets...) or share them with the band. Returns each file's new id and state. Copy is refused until an admin chooses the Charts folder on Settings > Google.",
  input: z.strictObject({ driveFileIds: z.array(z.string().min(1)).min(1), fix: z.enum(["copy", "share"]) }),
  async run(ctx, { driveFileIds, fix }) {
    const [mates, folders] = await Promise.all([bandmates(ctx), bandFolders(ctx.artistId)]);
    if (fix === "copy" && !folders.charts) throw new AppError("no_charts_folder", NO_CHARTS_FOLDER, 400);
    const out = [];
    for (const id of driveFileIds) {
      const r = await fixInDrive(ctx, id, fix, mates, folders).catch((e) => { throw new AppError("drive_error", `${id}: ${(e as Error).message}`, 502); });
      out.push({ oldId: id, driveFileId: r.file.id, url: r.file.webViewLink, ownerEmail: r.file.ownerEmail, inBandFolder: r.ins.inBandFolder, missing: r.ins.missing });
    }
    return { files: out };
  },
});

const fileIds = z.strictObject({ ids: z.array(z.string().min(1)).min(1) });

export const filesDocText = defineCommand({
  name: "files.docText",
  roles: ["admin", "member"],
  description: "A Google Doc file's content (lyrics, a chord sheet: tabs, tables, bold and italic) for the song and rehearsal pages, and its plain text. Re-reads the doc only when it changed since the copy cached on the file; status noAccess when the band's Google account can't read it.",
  input: idInput,
  async run(ctx, { id }) {
    const f = await db.get(ctx, "files", id);
    if (!f || f.deletedAt) throw new AppError("not_found", "File not found", 404);
    if (!isGoogleDoc(f as { mimeType?: string; driveFileId?: string })) throw new AppError("invalid_input", "Only a Google Doc has text to show", 400);
    const r = await readDocText(driveClient({ artistId: ctx.artistId }), f as unknown as Parameters<typeof readDocText>[1]);
    if (r.status !== "ok") return r;
    if (r.changed) await db.update(ctx, "files", id, { docText: r.text, docContent: r.content, ...(r.modifiedTime ? { docModifiedTime: r.modifiedTime } : {}) });
    return { status: "ok", content: r.content, text: r.text };
  },
});

export const filesCheck = defineCommand({
  name: "files.check",
  roles: ["admin", "mcp"],
  description: "Run the sharing check: re-read Drive for every song file (or the given ids) and update mimeType, sharing, inBandFolder and checkedAt. Files imported without a mimeType get one here.",
  input: z.strictObject({ ids: z.array(z.string().min(1)).optional() }),
  async run(ctx, { ids }) { return refresh(ctx, await liveFiles(ctx, ids), "check"); },
});
export const filesShareWithBand = defineCommand({
  name: "files.shareWithBand",
  roles: ["admin", "mcp"],
  description: "Share files with every band member who can't open them yet.",
  input: fileIds,
  async run(ctx, { ids }) { return refresh(ctx, await liveFiles(ctx, ids), "share"); },
});
export const filesCopyToBand = defineCommand({
  name: "files.copyToBand",
  roles: ["admin", "mcp"],
  description: "Copy files outside the band folder into the band's Charts folder (lyrics, chord sheets...), shared with the band, and point the file at the copy. Refused until an admin chooses the Charts folder on Settings > Google.",
  input: fileIds,
  async run(ctx, { ids }) { return refresh(ctx, await liveFiles(ctx, ids), "copy"); },
});

// ---------- songs ----------

const WRITERS_HELP = "writers is who wrote it, in credit order: each a band member { musicianId } (context.now band) or anyone else { name } (\"Neil Young\"). " +
  "A { name } that is a band member's full or first name ({ name: \"Ingrid\" }) is linked to them; any other is kept as typed. The result lists the writers as saved, with names.";

export const songsCreate = defineCommand({
  name: "songs.create",
  roles: ["admin", "mcp"],
  description: "Add a song, optionally attaching Drive files (see drive.search) or links (url) in the same step. " + WRITERS_HELP,
  input: SongInput.extend({ files: z.array(AttachFile).default([]) }),
  async run(ctx, { files, ...song }) {
    const docs = await buildFileDocs(ctx, files, {});
    return run(ctx, async (w) => {
      const musicians = song.writers.length ? await w.query("musicians") : [];
      const writers = checkWriters(song.writers, musicians, []);
      const { id } = await w.create("songs", { ...song, writers });
      const r = await writeFiles(w, docs.map((d) => ({ ...d, songId: id })));
      return { id, fileIds: r.ids, ...(writers.length ? { writers: named(writers, musicians) } : {}) };
    });
  },
});
export const songsUpdate = defineCommand({
  name: "songs.update",
  roles: ["admin", "mcp"],
  description: "Edit a song. Renames and key/length changes flow into setlists and rehearsals. defaultTransition is the band's usual way into the song; the setlist editor puts it on the song as its transition note when someone adds the song by hand (setlists already holding the song keep their own notes). " +
    "parts is who plays what: [{ musicianId, instruments }] (instruments from that musician's own list, context.now band; [] = sits the song out; leave a musician out = not set). It replaces the whole list: read the song first and resend every part you keep. " +
    WRITERS_HELP + " writers replaces the whole list too (null clears it).",
  input: patchInput(SongInput),
  run: (ctx, { id, patch }) => {
    const parts = patch.parts as SongPart[] | null | undefined;
    const writersIn = patch.writers as (SongWriter | string)[] | null | undefined;
    if (!parts?.length && !writersIn?.length) return db.update(ctx, "songs", id, patch as Record<string, unknown>);
    return run(ctx, async (w) => {
      const song = await w.get("songs", id);
      const musicians = await w.query("musicians");
      const next: Record<string, unknown> = { ...patch as Record<string, unknown> };
      if (parts?.length) next.parts = checkParts(parts, musicians, (song?.parts ?? []) as SongPart[]);
      let writers: SongWriter[] | undefined;
      if (writersIn?.length) next.writers = writers = checkWriters(writersIn, musicians, Array.isArray(song?.writers) ? song.writers as SongWriter[] : []);
      const r = await w.update("songs", id, next);
      return writers ? { ...r, writers: named(writers, musicians) } : r;
    });
  },
});

/** Writers as stored (see resolveWriters); an id that's no musician is refused so Roadie can correct itself. */
function checkWriters(input: (SongWriter | string)[], musicians: Doc[], before: SongWriter[]): SongWriter[] {
  const r = resolveWriters(input, musicians as unknown as { id: string; name: string }[], before);
  if ("unknownId" in r) throw new AppError("invalid_input", `writers[${r.at}]: no musician ${r.unknownId}`, 400);
  return r.writers;
}
/** The saved writers with each one's name, for the command's result. */
const named = (writers: SongWriter[], musicians: Doc[]) =>
  writers.map((w) => ("musicianId" in w ? { musicianId: w.musicianId, name: writerNames([w], musicians as unknown as { id: string; name: string }[])[0] ?? "Former member" } : w));

/**
 * A song's parts as stored: one per musician, each instrument one the musician has (their own spelling). Anything else is
 * refused with the choices, so Roadie can correct itself; except what the song already held (`before`), so a list read
 * back and resent still saves when it names a removed instrument or a musician who is gone.
 */
function checkParts(parts: SongPart[], musicians: Doc[], before: SongPart[]): SongPart[] {
  const out: SongPart[] = [];
  for (const [n, p] of parts.entries()) {
    if (out.some((x) => x.musicianId === p.musicianId)) throw new AppError("invalid_input", `parts[${n}]: ${p.musicianId} is listed twice`, 400);
    const had = before.find((x) => x.musicianId === p.musicianId);
    const m = musicians.find((x) => x.id === p.musicianId && !x.deletedAt);
    if (!m) {
      if (had && JSON.stringify(had.instruments) === JSON.stringify(p.instruments)) { out.push(had); continue; }
      throw new AppError("invalid_input", `parts[${n}]: no musician ${p.musicianId}`, 400);
    }
    const pm = { id: m.id, name: m.name as string, instruments: (m.instruments ?? []) as string[] };
    const kept = (had?.instruments ?? []).filter((i) => p.instruments.includes(i) && removedInstruments(pm, [i]).length);
    const missing = removedInstruments(pm, p.instruments).filter((i) => !kept.includes(i));
    if (missing.length) throw new AppError("invalid_input", `parts[${n}]: ${m.name} doesn't play ${missing.join(", ")} (their instruments: ${pm.instruments.join(", ") || "none"})`, 400);
    out.push({ musicianId: m.id, instruments: [...(canonical(pm, p.instruments) ?? []), ...kept] });
  }
  return out;
}
export const songsRemove = defineCommand({
  name: "songs.remove",
  roles: ["admin"],
  description: "Archive a song (soft delete).",
  input: idInput,
  run: (ctx, { id }) => db.softDelete(ctx, "songs", id),
});

// ---------- setlists ----------

/**
 * A song item is either a reference to a song in the library (songId, which fills title/length/key) or an off-library
 * one-off that carries its own title -- a cover nobody catalogued. A break needs neither. Without the title arm, a
 * setlist seeded from a template holding an off-library song could not be saved again from the show page.
 */
const ItemIn = z.strictObject({
  type: z.enum(["song", "break"]), songId: z.string().min(1).optional(), title: z.string().optional(),
  lengthSec: z.number().int().min(0).optional(), key: z.string().optional(), note: z.string().optional(),
  // Alternates pinned to a song: library songs only (title and key come from the song). Extra keys a stored copy carries
  // (title, key) are dropped, so a list read back with records.get can be resent as is.
  alts: z.array(z.object({ songId: z.string().min(1) })).optional(),
  // Song items: the band's notes on getting into this song from the item above. It belongs to the lower song and moves with it.
  transitionNote: z.string().optional(),
  // Library song items: this setlist's own parts (who plays what), overriding the song's. Ones equal to the song's part,
  // unknown musicians or instruments are dropped.
  plays: z.array(SongPart).optional(),
  // Song items: estimated seconds for the transition into this song (missing = the show's default). Dropped where there's no transition before it.
  transitionSec: z.number().int().min(0).max(900).optional(),
}).refine((i) => i.type === "break" || !!i.songId || !!i.title?.trim(), "A song item needs a songId or a title")
  .refine((i) => i.type === "song" || !i.alts?.length, "Only a song can have alternates");

/** Ids of the library songs already on a stored list of items, alternates included. */
const songIdsOf = (items: unknown) => new Set(((items ?? []) as { songId?: string; alts?: { songId: string }[] }[])
  .flatMap((i) => [...(i.songId ? [i.songId] : []), ...(i.alts ?? []).map((a) => a.songId)]));

/**
 * Song items take title, length and key from the song; breaks default to 15:00 "Break". A song still in the Writing
 * phase can't go on a setlist: adding one is refused, except a song already on the list (`keep`), so a list holding a
 * song that moved back to Writing can still be saved. `skipWriting` drops them instead (seeding copies another list).
 */
async function resolveItems(w: Writer, items: z.infer<typeof ItemIn>[], opts: { keep?: Set<string>; skipWriting?: boolean } = {}) {
  /** The library song for a songId, or null when it's in Writing and `skipWriting` drops it. Same rules for alternates. */
  const song = async (songId: string) => {
    const s = await w.get("songs", songId);
    if (!s || s.deletedAt) throw new AppError("not_found", `Song ${songId} not found`, 404);
    if (s.status === "writing" && !opts.keep?.has(s.id)) {
      if (opts.skipWriting) return null;
      throw new AppError("invalid_input", `${s.title} is still being written. Move it to Learning or Playing to put it on a setlist.`, 400);
    }
    return s;
  };
  const alts = async (i: z.infer<typeof ItemIn>) => {
    const out: { songId: string; title: string; key?: string }[] = [];
    for (const a of i.alts ?? []) {
      if (a.songId === i.songId || out.some((x) => x.songId === a.songId)) continue;
      const s = await song(a.songId);
      if (s) out.push({ songId: s.id, title: s.title as string, ...(s.key ? { key: s.key as string } : {}) });
    }
    return out.length ? { alts: out } : {};
  };
  let band: PartMusician[] | null = null;
  const musicians = async () => (band ??= (await w.query("musicians")).filter((m) => !m.deletedAt).map((m) => ({ id: m.id, name: m.name as string, instruments: (m.instruments ?? []) as string[] })));
  const tn = (i: z.infer<typeof ItemIn>) => (i.transitionNote?.trim() ? { transitionNote: i.transitionNote.trim() } : {});
  // The seconds only where there is a transition into the item: a song right after a song in the list as given.
  const ts = (j: number) => (items[j].transitionSec != null && hasTransition(items, j) ? { transitionSec: items[j].transitionSec } : {});
  const out = [];
  for (const [j, i] of items.entries()) {
    if (i.type === "break") {
      out.push({ type: "break" as const, title: i.title?.trim() || "Break", lengthSec: i.lengthSec ?? 900, ...(i.note ? { note: i.note } : {}) });
      continue;
    }
    if (!i.songId) {
      // An off-library one-off: it has no song behind it, so its own title, length and key are all there is.
      out.push({
        type: "song" as const, title: i.title!.trim(),
        ...(i.lengthSec != null ? { lengthSec: i.lengthSec } : {}), ...(i.key ? { key: i.key } : {}), ...(i.note ? { note: i.note } : {}),
        ...await alts(i), ...tn(i), ...ts(j),
      });
      continue;
    }
    const s = await song(i.songId);
    if (!s) continue;
    const plays = i.plays?.length ? cleanPlays(i.plays, s.parts as SongPart[] | undefined, await musicians()) : undefined;
    out.push({
      type: "song" as const, songId: s.id, title: s.title as string,
      ...(s.lengthSec != null ? { lengthSec: s.lengthSec as number } : {}), ...(s.key ? { key: s.key as string } : {}), ...(i.note ? { note: i.note } : {}),
      ...await alts(i), ...tn(i), ...ts(j), ...(plays ? { plays } : {}),
    });
  }
  return out;
}

export const setlistTemplatesCreate = defineCommand({
  name: "setlistTemplates.create",
  roles: ["admin", "mcp"],
  description: "Create a reusable setlist template from songs and breaks, in order. A song item can carry alts: [{ songId }], alternate songs pinned to it (they don't count toward the time), transitionNote: what the band does to get into it from the item above, transitionSec: that transition's estimated seconds, and plays: [{ musicianId, instruments }], who plays what on this list when it differs from the song's parts. totalSec is computed. Seed a show's setlist from it with setlists.seed.",
  input: z.strictObject({ name: z.string().min(1), items: z.array(ItemIn).default([]) }),
  run: (ctx, { name, items }) => run(ctx, async (w) => w.create("setlistTemplates", { name, items: await resolveItems(w, items) })),
});
export const setlistTemplatesUpdate = defineCommand({
  name: "setlistTemplates.update",
  roles: ["admin", "mcp"],
  description: "Rename a setlist template or replace its items (the full ordered list; song items keep alts, transitionNote, transitionSec and plays only if you resend them).",
  input: z.strictObject({ id: z.string().min(1), patch: z.strictObject({ name: z.string().min(1).optional(), items: z.array(ItemIn).optional() }) }),
  run: (ctx, { id, patch }) => run(ctx, async (w) => {
    const p: Record<string, unknown> = {};
    if (patch.name) p.name = patch.name;
    if (patch.items) p.items = await resolveItems(w, patch.items, { keep: songIdsOf((await w.get("setlistTemplates", id))?.items) });
    return w.update("setlistTemplates", id, p);
  }),
});
export const setlistTemplatesRemove = defineCommand({
  name: "setlistTemplates.remove",
  roles: ["admin"],
  description: "Archive a setlist template. Shows seeded from it keep their own copy.",
  input: idInput,
  run: (ctx, { id }) => run(ctx, async (w) => w.softDelete("setlistTemplates", id)),
});

type SetlistSource = { kind: "template" | "show"; id: string; name?: string };

/** A show's setlist lives at setlists/{showId}: create it, or update it (restoring first if it was archived). */
async function upsertShowSetlist(w: Writer, showId: string, items: Record<string, unknown>[], source?: SetlistSource) {
  const show = await w.get("shows", showId);
  if (!show || show.deletedAt) throw new AppError("not_found", "Show not found", 404);
  const existing = await w.get("setlists", showId);
  if (!existing) {
    await w.create("setlists", { items, ...(source ? { source } : {}) }, { id: showId });
    return;
  }
  if (existing.deletedAt) await w.restore("setlists", showId);
  await w.update("setlists", showId, { items, ...(source ? { source } : {}) });
}

export const setlistsSetItems = defineCommand({
  name: "setlists.setItems",
  roles: ["admin", "mcp"],
  description: "Replaces the show's whole setlist with this ordered list of songs and breaks (creates it if the show has none): read records.get setlists (id = the show id) first and resend every item you keep.  Song items take title, length and key from the song; songs still in the Writing phase can't be added. A song item can carry alts: [{ songId }], alternate songs pinned to it, which move with it and don't count toward the time. A song item can also carry transitionNote: the band's plan for getting into this song from the item above it (who starts, a capo or guitar change, a segue); it lives on the lower song and moves with it, as do transitionSec (that transition's estimated seconds; missing = the show's default transitionSec) and plays: [{ musicianId, instruments }], who plays what on this show when it differs from the song's parts (instruments from the musician's own list; [] = sits it out; anyone not listed plays the song's part). totalSec is computed.",
  input: z.strictObject({ showId: z.string().min(1), items: z.array(ItemIn) }),
  run: (ctx, { showId, items }) => run(ctx, async (w) => {
    await upsertShowSetlist(w, showId, await resolveItems(w, items, { keep: songIdsOf((await w.get("setlists", showId))?.items) }));
    return { showId };
  }),
});
export const setlistsSeed = defineCommand({
  name: "setlists.seed",
  roles: ["admin", "mcp"],
  description: "Seed a show's setlist from a setlist template or from another show's setlist (copies, alternates, transition notes and times, and who-plays overrides included, with song titles, lengths and keys refreshed from the songs). " +
    'mode "replace" swaps the whole list (default), "append" adds to the end. Records where it came from; later edits to either side don\'t touch the other. Copying another show\'s setlist with mode "replace" also copies its default transition (transitionSec). ' +
    'Returns { showId, added, total (items), lengthSec (the full length: songs + breaks + transitions), transitionSec }.',
  input: z.strictObject({
    showId: z.string().min(1),
    from: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("template"), id: z.string().min(1) }),
      z.strictObject({ kind: z.literal("show"), id: z.string().min(1) }),
    ]),
    mode: z.enum(["append", "replace"]).default("replace"),
  }),
  run: (ctx, { showId, from, mode }): Promise<{ showId: string; added: number; total: number; lengthSec: number; transitionSec: number }> => run(ctx, async (w) => {
    let srcItems: z.infer<typeof ItemIn>[];
    let name: string | undefined;
    let srcShow: Doc | null = null;
    if (from.kind === "template") {
      const t = await w.get("setlistTemplates", from.id);
      if (!t || t.deletedAt) throw new AppError("not_found", "Setlist template not found", 404);
      srcItems = (t.items ?? []) as typeof srcItems;
      name = t.name as string;
    } else {
      const sl = await w.get("setlists", from.id);
      const src = await w.get("shows", from.id);
      srcShow = src;
      if (!sl || sl.deletedAt) throw new AppError("not_found", "That show has no setlist", 404);
      srcItems = (sl.items ?? []) as typeof srcItems;
      name = src ? showName(src as ShowPlaceLike) : undefined;
    }
    // Re-resolve through the songs so the copies are fresh at seed time (an off-library item keeps its own title). Songs
    // that have gone back to the Writing phase since are left out.
    const added: Record<string, unknown>[] = await resolveItems(w, srcItems, { skipWriting: true });
    const prior = mode === "append" ? await w.get("setlists", showId) : null;
    const current = (prior && !prior.deletedAt ? prior.items ?? [] : []) as Record<string, unknown>[];
    const items = [...current, ...added];
    await upsertShowSetlist(w, showId, items, { kind: from.kind, id: from.id, ...(name ? { name } : {}) });
    // A copy of another show's list takes its transition too, so the two add up the same. Appending keeps this show's own.
    let transitionSec = transitionOf((await w.get("shows", showId)) as { transitionSec?: number } | null ?? undefined);
    if (srcShow && mode === "replace" && transitionOf(srcShow as { transitionSec?: number }) !== transitionSec) {
      transitionSec = transitionOf(srcShow as { transitionSec?: number });
      await w.update("shows", showId, { transitionSec });
    }
    return { showId, added: added.length, total: items.length, lengthSec: setlistTotal(items, transitionSec), transitionSec };
  }),
});
export const setlistsRemove = defineCommand({
  name: "setlists.remove",
  roles: ["admin"],
  description: "Clear a show's setlist (archives it; setlists.setItems or setlists.seed brings it back).",
  input: z.strictObject({ showId: z.string().min(1) }),
  run: (ctx, { showId }) => run(ctx, async (w) => w.softDelete("setlists", showId)),
});

// ---------- rehearsals ----------

const RehSong = z.strictObject({ songId: z.string().min(1), note: z.string().optional() });
async function resolveSongs(w: Writer, songs: z.infer<typeof RehSong>[]) {
  const out = [];
  for (const s of songs) {
    const d = await w.get("songs", s.songId);
    if (!d || d.deletedAt) throw new AppError("not_found", `Song ${s.songId} not found`, 404);
    out.push({ songId: d.id, title: d.title as string, ...(s.note ? { note: s.note } : {}) });
  }
  return out;
}
type RehSongDoc = Awaited<ReturnType<typeof resolveSongs>>[number];
/**
 * The songs and agenda to store. With an agenda, the songs take its order (songs it doesn't place go at the end); with only
 * songs, an existing agenda's text items keep their places (reslot). The agenda is cleared when it has no text item.
 */
function placeAgenda(songs: RehSongDoc[], agenda: AgendaEntry[] | undefined, current: AgendaEntry[] | undefined) {
  if (!agenda) return { songs, agenda: current ? storedAgenda(reslot(current, songs.map((s) => s.songId))) : undefined };
  const rows = agendaRows(songs, agenda);
  const byId = new Map(songs.map((s) => [s.songId, s]));
  return { songs: rows.flatMap((r) => (r.kind === "song" ? [byId.get(r.songId)!] : [])), agenda: storedAgenda(entriesOf(rows)) };
}
const AGENDA_HELP = "agenda (optional) is the rehearsal's running order: {songId} for a song of its songs, {id, text} for a text item " +
  "(\"Warm up\", \"Talk about the Dec 12 show\"; id: any short unique string, keep an existing item's id). Send it to add, edit, remove or move text items, or to put songs between them; " +
  "songs it leaves out go at the end. Without it, changing songs keeps the existing text items where they are.";
const RehFields = {
  date: dateStr, location: rehearsalLocation.optional(), venueId: z.string().min(1).optional(),
  startTime: timeStr.optional(), endTime: timeStr.optional(), personnel: z.array(z.string().min(1)).default([]),
  songs: z.array(RehSong).default([]), agenda: z.array(agendaEntry).optional(), notes: z.string().optional(),
};
/** A location saved from the address autocomplete: always has coordinates (unlike an old name-only one). */
const LocationIn = z.strictObject({ name: z.string().optional(), address: z.string().min(1), lat: z.number(), lng: z.number() });

export const rehearsalsCreate = defineCommand({
  name: "rehearsals.create",
  roles: ["admin", "mcp"],
  description: "Create a rehearsal: date, place, who's coming, the songs (with notes), projectId (the project its money goes on; an open one from context.now projects, default the default project). Recordings attach through files.attach with rehearsalId. " + AGENDA_HELP,
  input: z.strictObject({ ...RehFields, projectId: z.string().min(1).optional(), files: z.array(AttachFile).default([]) }),
  async run(ctx, { songs, agenda, files, projectId: pid, ...r }) {
    const docs = await buildFileDocs(ctx, files, {}, "rehearsal");
    return run(ctx, async (w) => {
      const projectId = pid ? (await requireOpenProject(w, pid)).id : await defaultProjectIdFor(w, (await artistFor(w)).id);
      const placed = placeAgenda(await resolveSongs(w, songs), agenda, undefined);
      const { id } = await w.create("rehearsals", { ...r, ...(projectId ? { projectId } : {}), songs: placed.songs, ...(placed.agenda ? { agenda: placed.agenda } : {}) });
      const res = await writeFiles(w, docs.map((d) => ({ ...d, rehearsalId: id })));
      return { id, fileIds: res.ids };
    });
  },
});
export const rehearsalsUpdate = defineCommand({
  name: "rehearsals.update",
  roles: ["admin", "mcp"],
  description: "Edit a rehearsal (date, start/end time, location, personnel, songs run, notes, projectId). Changing projectId (an open project) moves the rehearsal's expenses and payouts to that project too. " + AGENDA_HELP,
  input: z.strictObject({ id: z.string().min(1), patch: z.strictObject({
    date: dateStr.optional(), location: rehearsalLocation.nullable().optional(), venueId: z.string().min(1).nullable().optional(),
    startTime: timeStr.nullable().optional(), endTime: timeStr.nullable().optional(), personnel: z.array(z.string().min(1)).optional(),
    songs: z.array(RehSong).optional(), agenda: z.array(agendaEntry).optional(), notes: z.string().nullable().optional(), projectId: z.string().min(1).optional(),
  }) }),
  run: (ctx, { id, patch }) => run(ctx, async (w) => {
    const { songs, agenda, ...rest } = patch;
    if (patch.projectId) {
      await requireOpenProject(w, patch.projectId);
      // The rehearsal and its money never disagree about the project.
      for (const coll of ["expenses", "payouts"] as const) {
        for (const d of await w.query(coll, (q) => q.where("rehearsalId", "==", id))) {
          if (!d.deletedAt && d.projectId !== patch.projectId) await w.update(coll, d.id, { projectId: patch.projectId });
        }
      }
    }
    if (!songs && !agenda) return w.update("rehearsals", id, rest);
    const cur = await w.get("rehearsals", id);
    if (!cur || cur.deletedAt) throw new AppError("not_found", "Rehearsal not found", 404);
    const placed = placeAgenda(songs ? await resolveSongs(w, songs) : (cur.songs ?? []) as RehSongDoc[], agenda, cur.agenda as AgendaEntry[] | undefined);
    return w.update("rehearsals", id, { ...rest, songs: placed.songs, ...(placed.agenda !== undefined ? { agenda: placed.agenda } : {}) });
  }),
});
export const rehearsalsSetComing = defineCommand({
  name: "rehearsals.setComing",
  roles: ["admin", "member"],
  description: "Say whether you yourself are coming to a rehearsal (signed in): puts you on or takes you off its personnel. Only for the person asking; an admin changes anyone else with rehearsals.update.",
  input: z.strictObject({ id: z.string().min(1), coming: z.boolean() }),
  run: (ctx, { id, coming }) => run(ctx, async (w) => {
    const me = ctx.musicianId;
    if (!me) throw new AppError("forbidden", "Your login isn't linked to anyone in the band", 403);
    const cur = await w.get("rehearsals", id);
    if (!cur || cur.deletedAt) throw new AppError("not_found", "Rehearsal not found", 404);
    const others = ((cur.personnel ?? []) as string[]).filter((x) => x !== me);
    return w.update("rehearsals", id, { personnel: coming ? [...others, me] : others });
  }),
});
export const rehearsalsSetLocation = defineCommand({
  name: "rehearsals.setLocation",
  roles: ["admin", "mcp"],
  description: "Set where a rehearsal is (name, address and coordinates from the address autocomplete, see geo.autocomplete), so members get directions and one-tap gas. Pass location null to clear it.",
  input: z.strictObject({ id: z.string().min(1), location: LocationIn.nullable() }),
  run: (ctx, { id, location }) => db.update(ctx, "rehearsals", id, { location }),
});

export const rehearsalsImportSetlist = defineCommand({
  name: "rehearsals.importSetlist",
  roles: ["admin", "mcp"],
  description: "Copy songs from a setlist into a rehearsal (titles and song ids; breaks are skipped): a setlist template (templateId) or a show's own setlist (showId; the show's id is its setlist's id). Give exactly one. songIds picks which; " +
    'mode "append" adds them to the end (default), "replace" swaps the whole list. Sets fromSetlistId and fromSetlistKind; later edits to either side don\'t touch the other.',
  input: z.strictObject({
    id: z.string().min(1), templateId: z.string().min(1).optional(), showId: z.string().min(1).optional(),
    songIds: z.array(z.string().min(1)).min(1), mode: z.enum(["append", "replace"]).default("append"),
  }).refine((i) => !!i.templateId !== !!i.showId, { message: "Give a templateId or a showId, not both", path: ["templateId"] }),
  // Returns { id, added, total }: how many songs came in and how long the rehearsal's list is now.
  run: (ctx, { id, templateId, showId, songIds, mode }): Promise<{ id: string; added: number; total: number }> => run(ctx, async (w) => {
    const reh = await w.get("rehearsals", id);
    if (!reh || reh.deletedAt) throw new AppError("not_found", "Rehearsal not found", 404);
    const sl = showId ? await w.get("setlists", showId) : await w.get("setlistTemplates", templateId!);
    if (!sl || sl.deletedAt) throw new AppError("not_found", showId ? "Setlist not found" : "Setlist template not found", 404);
    const pick = new Set(songIds);
    const added = ((sl.items ?? []) as { type: string; songId?: string; title: string }[])
      .filter((x) => x.type === "song" && x.songId && pick.has(x.songId))
      .map((x) => ({ songId: x.songId as string, title: x.title }));
    const songs = mode === "replace" ? added : [...((reh.songs ?? []) as typeof added), ...added];
    await w.update("rehearsals", id, { songs, fromSetlistId: showId ?? templateId, fromSetlistKind: showId ? "show" : "template" });
    return { id, added: added.length, total: songs.length };
  }),
});

export const rehearsalsRemove = defineCommand({
  name: "rehearsals.remove",
  roles: ["admin"],
  description: "Archive a rehearsal and detach its recordings. Takes its event off the band calendar (history.undoRun puts it back); if the calendar can't be reached, nothing is removed.",
  input: idInput,
  async run(ctx, { id }) {
    // The event first; the rehearsal keeps calendarEventId so Undo can bring the event back.
    const before = await db.get(ctx, "rehearsals", id);
    if (before && !before.deletedAt) await deleteEvent(ctx, before);
    return run(ctx, async (w) => {
      for (const f of await w.query("files", (q) => q.where("rehearsalId", "==", id))) await w.softDelete("files", f.id);
      return w.softDelete("rehearsals", id);
    });
  },
});

export const rehearsalsCalendarPreview = defineCommand({
  name: "rehearsals.calendarPreview", roles: ["admin", "mcp"], input: idInput,
  description: "Read-only: the rehearsal's event as rehearsals.calendar would send it to the band calendar: title, start and end (all day without a start time), location, notes and songs, who is invited (and who has no email), and whether it creates or updates.",
  run: (ctx, { id }) => calendarPreview(ctx, "rehearsals", id),
});

export const rehearsalsCalendarLink = defineCommand({
  name: "rehearsals.calendarLink", roles: ["admin", "mcp"], input: z.strictObject({ id: z.string().min(1), eventId: z.string().min(1) }),
  description: "Link the rehearsal to an event someone already put on the band calendar (one of rehearsals.calendarPreview's `existing`) instead of adding a second one. " +
    "Sends nothing: the event stays as it is until rehearsals.calendar on:true updates it.",
  run: (ctx, i) => calendarLink(ctx, "rehearsals", i.id, i.eventId),
});

export const rehearsalsCalendar = defineCommand({
  name: "rehearsals.calendar", roles: ["admin", "mcp"], input: z.strictObject({ id: z.string().min(1), on: z.boolean(), restore: z.boolean().optional() }),
  description: "Send the rehearsal's event to the band's Google Calendar with invites to everyone coming (on:true: creates it, or updates the one there), or take it off (on:false). " +
    "Saving a rehearsal never does this: show the person rehearsals.calendarPreview first. Written with the caller's own Google account. " +
    "If someone deleted the event in Calendar (the preview's deleted), on:true fails unless restore:true: ask the person before putting it back.",
  run: (ctx, i) => (i.on ? calendarSend(ctx, "rehearsals", i.id, { restore: i.restore }) : calendarRemove(ctx, "rehearsals", i.id)),
});

export const musicCommands = [
  driveSearch, driveFix, filesAttach, filesUpdate, filesRemove, filesCheck, filesShareWithBand, filesCopyToBand, filesDocText,
  songsCreate, songsUpdate, songsRemove, setlistTemplatesCreate, setlistTemplatesUpdate, setlistTemplatesRemove, setlistsSetItems, setlistsSeed, setlistsRemove,
  rehearsalsCreate, rehearsalsUpdate, rehearsalsSetComing, rehearsalsSetLocation, rehearsalsImportSetlist, rehearsalsRemove, rehearsalsCalendarPreview, rehearsalsCalendar, rehearsalsCalendarLink,
];
export type { Bandmate };
