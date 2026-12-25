/**
 * Pictures attached to a Roadie message (pasted, dropped or picked). The file is kept exactly as it was sent, for a month, so
 * Roadie can put it where the person says (a show's posters, the website), now or later in the conversation. The model is shown a
 * small copy. Nothing reads the words out of it here (that is readImage.ts, on a tap).
 *
 * The upload route is photosRoute.ts: it needs the command registry, whose commands need this file.
 *
 * Server-only collections, outside history and undo: `chatPhotos/{id}` (what it is, plus the small copy) and `chatPhotoParts`
 * (the bytes, cut to fit Firestore's document limit). A TTL policy deletes both (firestore.indexes.json).
 */
import sharp from "sharp";
import { Timestamp } from "firebase-admin/firestore";
import { firestore } from "../admin";
import type { Ctx } from "../ctx";
import { AppError } from "../errors";
import { PHOTO_MAX_PIXELS, preview } from "../sites/photos";
import { spend } from "../usage";
import { cleanPhotoName, type ChatPhotoRef } from "@/lib/chat-photos";

const PART_BYTES = 900_000;
const KEEP_MS = 30 * 24 * 3600 * 1000;
const FORMATS: Record<string, { type: string; ext: string }> = {
  jpeg: { type: "image/jpeg", ext: "jpg" }, png: { type: "image/png", ext: "png" }, webp: { type: "image/webp", ext: "webp" }, gif: { type: "image/gif", ext: "gif" },
};
export const NOT_A_PICTURE = "I can't open that picture. Send a JPEG, PNG, WebP or GIF (an iPhone HEIC photo has to be saved as a JPEG first).";

const photos = () => firestore().collection("chatPhotos");
const parts = () => firestore().collection("chatPhotoParts");

export interface ChatPhoto extends ChatPhotoRef { mimeType: string; ext: string; size: number; parts: number; small: Buffer }

export async function saveChatPhoto(ctx: Ctx, input: Buffer, name: string, now = new Date()): Promise<ChatPhotoRef> {
  let format: { type: string; ext: string } | undefined;
  let small: Buffer;
  try {
    format = FORMATS[(await sharp(input, { limitInputPixels: PHOTO_MAX_PIXELS }).metadata()).format ?? ""];
    if (!format) throw new Error("not a picture format we take");
    // Upright first: the small copy loses the camera's rotation mark.
    small = await preview(await sharp(input, { limitInputPixels: PHOTO_MAX_PIXELS }).rotate().toBuffer());
  } catch { throw new AppError("invalid_input", NOT_A_PICTURE, 400); }
  await spend(ctx, "imageReads");
  const ref = photos().doc();
  const n = Math.ceil(input.length / PART_BYTES);
  const expiresAt = Timestamp.fromMillis(now.getTime() + KEEP_MS);
  await Promise.all(Array.from({ length: n }, (_, i) =>
    parts().doc(`${ref.id}_${i}`).set({ artistId: ctx.artistId, bytes: input.subarray(i * PART_BYTES, (i + 1) * PART_BYTES), expiresAt })));
  // Last, so a picture that can be found is whole.
  const clean = cleanPhotoName(name);
  await ref.set({ artistId: ctx.artistId, uid: ctx.uid, name: clean, mimeType: format.type, ext: format.ext, size: input.length, parts: n, small, at: Timestamp.fromDate(now), expiresAt });
  return { id: ref.id, name: clean };
}

/** The person's own pictures, in the order asked. Someone else's, another artist's or a deleted one is "not found". */
export async function chatPhotos(ctx: Ctx, ids: string[]): Promise<ChatPhoto[]> {
  return Promise.all(ids.map(async (id) => {
    const d = (await photos().doc(id).get()).data();
    if (!d || d.uid !== ctx.uid || d.artistId !== ctx.artistId) throw new AppError("not_found", "That picture isn't here any more. Attach it again.", 404);
    return { id, name: d.name as string, mimeType: d.mimeType as string, ext: d.ext as string, size: d.size as number, parts: d.parts as number, small: d.small as Buffer };
  }));
}

/** The file as it was sent. */
export async function chatPhotoBytes(p: ChatPhoto): Promise<Buffer> {
  const got = await Promise.all(Array.from({ length: p.parts }, async (_, i) => (await parts().doc(`${p.id}_${i}`).get()).data()?.bytes as Buffer | undefined));
  const all = Buffer.concat(got.map((b) => b ?? Buffer.alloc(0)));
  if (all.length !== p.size) throw new AppError("not_found", "That picture isn't here any more. Attach it again.", 404);
  return all;
}

/** A pasted picture arrives as "image.png": not a name worth keeping. */
export const isPastedName = (name: string) => /^(image|picture|photo|blob|unnamed|untitled)?[\s_-]*\d*(\.\w+)?$/i.test(name.trim());
