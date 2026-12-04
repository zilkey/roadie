import { authenticate, ARTIST_HEADER } from "@/server/commands/dispatch";
import { AppError } from "@/server/errors";
import { requireArtistAdmin } from "@/server/sites/admin";
import { addPhoto } from "@/server/sites/photoStore";
import { PHOTO_MAX_BYTES } from "@/server/sites/photos";
import { requireSite } from "@/server/sites/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Add a photo to the website's draft (docs/designs/sites/mcp-site-editing.md): multipart form with `file` (JPEG, PNG or WebP,
 * at most 25 MB) and optionally `replace` (a draft photo's path), `Authorization: Bearer <ID token>` and `x-artist-id`.
 * Admins only. The photo is re-encoded (which drops its location); nothing is public until the site is published.
 * Answers {path, width, height, size}.
 */
export async function POST(req: Request) {
  try {
    const ctx = await authenticate(req.headers.get("authorization"), req.headers.get(ARTIST_HEADER));
    // Who they are first, then how big it says it is, before any of the body is read.
    await requireArtistAdmin(ctx);
    await requireSite(ctx);
    const length = Number(req.headers.get("content-length") ?? NaN);
    if (!Number.isFinite(length) || length > PHOTO_MAX_BYTES + 100_000) throw new AppError("too_large", "That photo is over 25 MB", 413);
    const form = await req.formData().catch(() => { throw new AppError("invalid_input", "Send the photo as a form upload", 400); });
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) throw new AppError("invalid_input", "Choose a photo", 400);
    const replace = form.get("replace");
    const out = await addPhoto(ctx, { input: Buffer.from(await file.arrayBuffer()), name: file.name || "photo", ...(typeof replace === "string" && replace ? { replace } : {}) });
    return Response.json(out);
  } catch (e) {
    if (e instanceof AppError) return Response.json(e.toJSON(), { status: e.status });
    console.error(e);
    return Response.json({ error: { code: "internal", message: "Something went wrong" } }, { status: 500 });
  }
}
