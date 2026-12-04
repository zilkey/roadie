/**
 * Website photos (docs/designs/sites/mcp-site-editing.md): one processing function for every way in (the upload route, the
 * drop box in Claude, Drive, scripts/sites.ts). Every photo is turned upright and re-encoded, which strips EXIF (GPS
 * included); nothing is stored as received.
 */
import sharp from "sharp";
import { AppError } from "../errors";

export const PHOTO_MAX_BYTES = 25_000_000;
/** A decoded image bigger than this is refused before it is unpacked (a small file can claim a huge canvas). */
export const PHOTO_MAX_PIXELS = 50_000_000;
export const PHOTO_LONG_SIDE = 2000;
/** siteAssets holds one image per document: stay under Firestore's limit. */
export const PHOTO_TARGET_BYTES = 900_000;
export const MAX_SITE_IMAGES = 200;

const ACCEPTED = new Set(["jpeg", "png", "webp"]);
export const NOT_A_PHOTO = "Use a JPEG, PNG or WebP photo";
export const HEIC_HELP = "That's an iPhone HEIC photo, which only works from Drive. Save it as a JPEG, or put it in the Socials folder in Drive.";

export type PhotoExt = "jpg" | "png" | "webp";
export interface Photo { bytes: Buffer; type: "image/jpeg" | "image/png" | "image/webp"; ext: PhotoExt; width: number; height: number }

/** The format a path's extension promises: Hosting serves a file by its extension, so the bytes must match it. */
export const extOfPath = (path: string): PhotoExt | undefined => (/\.jpe?g$/.test(path) ? "jpg" : /\.png$/.test(path) ? "png" : /\.webp$/.test(path) ? "webp" : undefined);

const isHeic = (b: Buffer) => b.length > 12 && b.toString("ascii", 4, 8) === "ftyp" && /^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(b.toString("ascii", 8, 12));

/** Upright, re-encoded, at most PHOTO_LONG_SIDE on the long edge and PHOTO_TARGET_BYTES. `as` fixes the format (saving over a path). */
export async function processPhoto(input: Buffer, as?: PhotoExt): Promise<Photo> {
  if (!input.length) throw new AppError("invalid_input", NOT_A_PHOTO, 400);
  if (input.length > PHOTO_MAX_BYTES) throw new AppError("too_large", "That photo is over 25 MB", 413);
  if (isHeic(input)) throw new AppError("invalid_input", HEIC_HELP, 400);
  const open = () => sharp(input, { limitInputPixels: PHOTO_MAX_PIXELS, failOn: "error" });
  let meta;
  try { meta = await open().metadata(); } catch { throw new AppError("invalid_input", NOT_A_PHOTO, 400); }
  if (!meta.format || !ACCEPTED.has(meta.format)) throw new AppError("invalid_input", NOT_A_PHOTO, 400);
  // One frame only: an animation would be flattened to its first, and every frame costs memory.
  if ((meta.pages ?? 1) > 1) throw new AppError("invalid_input", "That's an animated image. Use a still photo.", 400);
  if ((meta.width ?? 0) * (meta.height ?? 0) > PHOTO_MAX_PIXELS) throw new AppError("too_large", "That photo has too many pixels (over 50 megapixels)", 413);
  // Transparency is kept only when some pixel really is see-through.
  let alpha = false;
  try { alpha = !!meta.hasAlpha && !(await open().stats()).isOpaque; } catch { throw new AppError("invalid_input", NOT_A_PHOTO, 400); }
  const ext: PhotoExt = as ?? (alpha ? "png" : "jpg");
  for (const side of [PHOTO_LONG_SIDE, 1600, 1200, 900, 600]) {
    for (const quality of ext === "png" ? [90] : [84, 74, 62]) {
      const img = open().rotate().resize({ width: side, height: side, fit: "inside", withoutEnlargement: true }).toColourspace("srgb");
      const out = ext === "png" ? img.png({ compressionLevel: 9, palette: side < PHOTO_LONG_SIDE }) : ext === "webp" ? img.webp({ quality }) : img.flatten({ background: "#ffffff" }).jpeg({ quality, mozjpeg: true });
      const { data, info } = await out.toBuffer({ resolveWithObject: true });
      if (data.length <= PHOTO_TARGET_BYTES) {
        return { bytes: data, type: ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg", ext, width: info.width, height: info.height };
      }
    }
  }
  throw new AppError("too_large", "That photo can't be made small enough", 413);
}

/** A small JPEG a model can look at. */
export async function preview(bytes: Buffer, side = 768): Promise<Buffer> {
  return sharp(bytes, { limitInputPixels: PHOTO_MAX_PIXELS }).resize({ width: side, height: side, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" }).jpeg({ quality: 70 }).toBuffer();
}

/** "Band on the Porch!.HEIC" → "band-on-the-porch". */
export function photoStem(name: string): string {
  const base = name.replace(/^.*[\\/]/, "").replace(/\.[A-Za-z0-9]{1,5}$/, "");
  const s = base.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  return s || "photo";
}
