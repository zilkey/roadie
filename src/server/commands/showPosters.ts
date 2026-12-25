/**
 * A show's posters: files docs with showId (kind poster), uploaded through /api/shows/{id}/posters into the show's Drive
 * folder, "{date} {venue}" inside the Shows folder chosen on Settings > Google (made, and shared with the band, by the
 * first upload). Anyone in the band can add or take off a poster; the Drive file is never touched by a removal.
 */
import { z } from "zod";
import { defineCommand } from "./types";
import { db, run, type Doc, type Writer } from "../db";
import { AppError } from "../errors";
import type { Ctx } from "../ctx";
import { driveClient, type DriveFile } from "../integrations";
import { findOrMakeFolder } from "../driveFolders";
import { bandFolders, bandmates, inspect, sharingOf, showsFolderId } from "../music";
import { showName } from "@/lib/shows";
import { chatPhotoBytes, chatPhotos, isPastedName } from "../assistant/photos";

export const NO_SHOWS_FOLDER = "Choose the Shows folder on Settings > Google first: the show's folder goes inside it";

export interface FolderInfo { id: string; name: string; url: string }
const info = (f: DriveFile): FolderInfo => ({ id: f.id, name: f.name, url: f.webViewLink });
const id1 = z.string().min(1);

async function liveShow(ctx: Ctx, id: string): Promise<Doc> {
  const show = await db.get(ctx, "shows", id);
  if (!show || show.deletedAt) throw new AppError("not_found", "Show not found", 404);
  return show;
}
async function requireShow(w: Writer, id: string): Promise<Doc> {
  const show = await w.get("shows", id);
  if (!show || show.deletedAt) throw new AppError("not_found", "Show not found", 404);
  return show;
}

/** "{date} {venue}" (a house concert or festival edition reads as the show page's title does), Drive-safe: no slashes. */
export const showFolderName = (show: { date: string; venue?: { name: string }; kind?: string; hostName?: string; editionName?: string }) =>
  `${show.date} ${showName(show as never)}`.replace(/[/\\]/g, "-").trim();

/**
 * The show's Drive folder, "{date} {venue}" in the Shows folder, made (and shared with the band) if it isn't there yet and
 * remembered on the show: where posters land. Needs the Shows folder (Settings > Google).
 */
export async function ensureShowFolder(ctx: Ctx, showId: string): Promise<FolderInfo> {
  const show = await liveShow(ctx, showId);
  const drive = driveClient({ artistId: ctx.artistId });
  if (show.driveFolderId) {
    try { return info(await drive.get(show.driveFolderId as string)); } catch { /* gone from Drive: make it again */ }
  }
  const parent = await showsFolderId(ctx.artistId);
  if (!parent) throw new AppError("no_shows_folder", NO_SHOWS_FOLDER, 400);
  const { folder } = await findOrMakeFolder(drive, parent, showFolderName(show as never), { emails: (await bandmates(ctx)).map((m) => m.email) });
  await db.update(ctx, "shows", showId, { driveFolderId: folder.id, driveFolderName: folder.name });
  return info(folder);
}

export const showsFolder = defineCommand({
  name: "shows.folder", roles: ["admin", "member", "mcp"],
  description: "The show's Drive folder (\"{date} {venue}\" in the Shows folder from Settings > Google), made and shared with the band if it isn't there yet. Returns { id, name, url }.",
  input: z.strictObject({ id: id1 }),
  run: (ctx, { id }) => ensureShowFolder(ctx, id),
});

/** The folders a poster counts as "in the band folder" under: the band's, the Shows folder and the show's own. */
async function showFolders(artistId: string, show: Doc) {
  const [{ all }, shows] = await Promise.all([bandFolders(artistId), showsFolderId(artistId)]);
  return [...all, ...(shows ? [shows] : []), ...(show.driveFolderId ? [show.driveFolderId as string] : [])];
}

export const showsPostersAttach = defineCommand({
  name: "shows.posters.attach", roles: ["admin", "member", "mcp"],
  description: "Attach Drive files (driveFileId, see drive.search) to a show as its posters. A poster already on the show is skipped. Returns { ids, skipped }.",
  input: z.strictObject({ showId: id1, files: z.array(z.strictObject({ driveFileId: id1, title: z.string().optional() })).min(1) }),
  async run(ctx, i) {
    const show = await liveShow(ctx, i.showId);
    const [mates, folders] = await Promise.all([bandmates(ctx), showFolders(ctx.artistId, show)]);
    const drive = driveClient({ artistId: ctx.artistId });
    const docs: Record<string, unknown>[] = [];
    for (const a of i.files) {
      let f: DriveFile;
      try { f = await drive.get(a.driveFileId); } catch { throw new AppError("not_found", `Drive file ${a.driveFileId} not found`, 404); }
      const ins = await inspect(f, mates, folders, drive);
      docs.push({
        kind: "poster", title: a.title?.trim() || f.name, showId: show.id,
        driveFileId: f.id, provider: "drive", url: f.webViewLink, mimeType: f.mimeType, ownerEmail: f.ownerEmail,
        inBandFolder: ins.inBandFolder, sharing: sharingOf(ins.missing), checkedAt: new Date(),
      });
    }
    return run(ctx, async (w) => {
      await requireShow(w, i.showId);
      const have = await w.query("files", (q) => q.where("showId", "==", i.showId));
      const ids: string[] = [];
      let skipped = 0;
      for (const d of docs) {
        if (have.some((f) => f.driveFileId === d.driveFileId)) { skipped++; continue; }
        const r = await w.create("files", d);
        have.push({ ...d, id: r.id } as Doc);
        ids.push(r.id);
      }
      return { ids, skipped };
    });
  },
});

/** Put a picture or PDF in the show's Drive folder, shared with the band. Attach it with shows.posters.attach. */
export async function uploadToShowFolder(ctx: Ctx, showId: string, f: { name: string; mimeType: string; data: Blob }) {
  const folder = await ensureShowFolder(ctx, showId);
  const drive = driveClient({ artistId: ctx.artistId });
  const up = await drive.upload({ name: f.name, mimeType: f.mimeType, parentId: folder.id, data: f.data });
  // The folder is shared with the band already; share the file too so it holds without relying on inheritance.
  await drive.share(up.id, (await bandmates(ctx)).map((m) => m.email));
  return { up, folder };
}

export const showsPostersAddFromChat = defineCommand({
  name: "shows.posters.addFromChat", roles: ["admin"],
  description: "Add pictures the person attached to this chat to a show as its posters: photoIds are the ids in the message's \"[Attached picture: name (photo id)]\" line. The picture itself is saved, full size, in the show's Drive folder and shows on the show's Posters card. Returns { ids, skipped }.",
  input: z.strictObject({ showId: id1, photoIds: z.array(id1).min(1).max(6) }),
  async run(ctx, i) {
    const show = await liveShow(ctx, i.showId);
    const photos = await chatPhotos(ctx, [...new Set(i.photoIds)]);
    const files: { driveFileId: string }[] = [];
    for (const [n, p] of photos.entries()) {
      const name = isPastedName(p.name) ? `${showFolderName(show as never)} poster${photos.length > 1 ? ` ${n + 1}` : ""}.${p.ext}` : p.name;
      const { up } = await uploadToShowFolder(ctx, show.id, { name, mimeType: p.mimeType, data: new Blob([new Uint8Array(await chatPhotoBytes(p))], { type: p.mimeType }) });
      files.push({ driveFileId: up.id });
    }
    return showsPostersAttach.run(ctx, { showId: show.id, files });
  },
});

export const showsPostersRemove = defineCommand({
  name: "shows.posters.remove", roles: ["admin", "member", "mcp"],
  description: "Take a poster off its show (the Drive file is untouched).",
  input: z.strictObject({ id: id1 }),
  run: (ctx, { id }) => run(ctx, async (w) => {
    const f = await w.get("files", id);
    if (!f || f.deletedAt || !f.showId) throw new AppError("not_found", "Poster not found", 404);
    return w.softDelete("files", id);
  }),
});

export const showPosterCommands = [showsFolder, showsPostersAttach, showsPostersAddFromChat, showsPostersRemove];
