/**
 * The website's photos: adding one (the upload route, the drop box in Claude, Drive), listing them, and small copies a model
 * can look at. Every way in goes through processPhoto.
 */
import { AppError } from "../errors";
import type { Ctx } from "../ctx";
import { spend } from "../usage";
import { socialsOf } from "../postFolder";
import { HEIC_PREVIEW, fromPreview, noPreview } from "../postPhoto";
import { driveClient, IntegrationError, type DriveFile, type DriveService } from "../integrations";
import { FOLDER_MIME } from "../integrations/drive";
import { MAX_SITE_IMAGES, PHOTO_MAX_BYTES, extOfPath, photoStem, preview, processPhoto, type Photo, type PhotoExt } from "./photos";
import { assetMeta, createImage, draftFile, draftFiles, loadAssets, saveAsset, writeDraft } from "./store";

export interface AddedPhoto { path: string; width: number; height: number; size: number; replaced: boolean; alreadyThere: boolean }

/** One decode at a time per server: a 50-megapixel photo takes a few hundred megabytes while it's open. */
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

/** Add a photo to the draft (or put it in place of `replace`, keeping that path). The caller checks admin and that there's a site. */
export async function addPhoto(ctx: Ctx, a: { input: Buffer; name: string; replace?: string }): Promise<AddedPhoto> {
  const images = (await draftFiles(ctx)).filter((f) => f.kind === "image");
  let as: PhotoExt | undefined;
  if (a.replace) {
    if (!images.some((f) => f.path === a.replace)) throw new AppError("not_found", `No draft photo ${a.replace}`, 404);
    as = extOfPath(a.replace);
    if (!as) throw new AppError("invalid_input", `${a.replace} can't be replaced with a photo. Add the new one and change the page to use it.`, 400);
  } else if (images.length >= MAX_SITE_IMAGES) {
    throw new AppError("limit_reached", `This website already has ${MAX_SITE_IMAGES} images. Remove some that aren't used.`, 429);
  }
  const photo: Photo = await oneAtATime(() => processPhoto(a.input, as));
  await spend(ctx, "sitePhotos", 1, { always: true });
  const sha = await saveAsset(ctx.artistId, photo.bytes, photo.type, a.name.slice(0, 200), ctx.uid, ctx.runId, photo);
  const out = { width: photo.width, height: photo.height, size: photo.bytes.length };
  if (a.replace) {
    await writeDraft(ctx, { path: a.replace, kind: "image", body: sha });
    return { path: a.replace, ...out, replaced: true, alreadyThere: false };
  }
  const made = await createImage(ctx, photoStem(a.name), photo.ext, sha);
  return { path: made.path, ...out, replaced: false, alreadyThere: !made.added };
}

/** Is this Drive file somewhere under the Socials folder? */
async function underFolder(drive: DriveService, file: DriveFile, folderId: string): Promise<boolean> {
  let parents = file.parents;
  for (let depth = 0; depth < 8 && parents.length; depth++) {
    if (parents.includes(folderId)) return true;
    const next = await drive.get(parents[0]);
    if (next.trashed) return false;
    parents = next.parents;
  }
  return false;
}

/** A photo from the band's Socials folder in Drive. Nothing outside it can be published this way. */
export async function addFromDrive(ctx: Ctx, driveFileId: string, replace?: string): Promise<AddedPhoto> {
  const { socialsId } = await socialsOf(ctx);
  const drive = driveClient({ artistId: ctx.artistId });
  const outside = new AppError("not_found", "That photo isn't in the band's Socials folder. posts.photos lists what is.", 404);
  let file: DriveFile;
  try {
    file = await drive.get(driveFileId);
    if (file.trashed || file.mimeType === FOLDER_MIME || !(await underFolder(drive, file, socialsId))) throw outside;
  } catch (e) {
    if (e instanceof IntegrationError && (e.status === 404 || e.status === 403)) throw outside;
    throw e;
  }
  const heic = fromPreview(file.mimeType) || /\.(heic|heif)$/i.test(file.name);
  if (!heic && (file.size ?? 0) > PHOTO_MAX_BYTES) throw new AppError("too_large", "That photo is over 25 MB", 413);
  let res: Response;
  try {
    res = heic ? await drive.thumbnail(file.id, HEIC_PREVIEW) : await drive.download(file.id);
  } catch (e) {
    if (heic && e instanceof IntegrationError && e.status === 404) throw new AppError("not_ready", noPreview(file.name), 409);
    throw e;
  }
  if (!res.ok) throw new IntegrationError("drive", res.status, res.statusText || "Drive couldn't send the photo");
  return addPhoto(ctx, { input: Buffer.from(await res.arrayBuffer()), name: file.name, replace });
}

/** The draft's images, newest first: what each is, and which files use it. */
export async function listPhotos(ctx: Ctx) {
  const files = await draftFiles(ctx);
  const images = files.filter((f) => f.kind === "image");
  const meta = await assetMeta(ctx.artistId, images.map((f) => f.body));
  const text = files.filter((f) => f.kind !== "image");
  const usedBy = (path: string) => text.filter((f) => new RegExp(`${path.replace(/[.]/g, "\\.")}(?![a-z0-9._-])`).test(f.body)).map((f) => f.path);
  const when = (f: (typeof images)[number]) => (f.updatedAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
  return [...images].sort((a, b) => when(b) - when(a)).map((f) => ({
    path: f.path, sha: f.body, size: meta.get(f.body)?.size ?? null, width: meta.get(f.body)?.width ?? null, height: meta.get(f.body)?.height ?? null,
    added: when(f) ? new Date(when(f)).toISOString() : null, usedBy: f.path === "img/favicon.png" ? [...usedBy(f.path), "the browser tab icon"] : usedBy(f.path),
  }));
}

export interface ModelImage { path: string; mimeType: "image/jpeg"; data: string }

/** Small JPEGs of draft photos, for a model to look at. */
export async function smallCopies(ctx: Ctx, paths: string[], side = 768): Promise<ModelImage[]> {
  const out: ModelImage[] = [];
  for (const path of paths) {
    const f = await draftFile(ctx, path);
    if (!f || f.kind !== "image") throw new AppError("not_found", `No draft photo ${path}`, 404);
    if (path.endsWith(".svg")) throw new AppError("invalid_input", `${path} is a drawing, not a photo: it can't be shown`, 400);
    const asset = (await loadAssets(ctx.artistId, [f.body])).get(f.body)!;
    out.push({ path, mimeType: "image/jpeg", data: (await preview(asset.bytes, side)).toString("base64") });
  }
  return out;
}
