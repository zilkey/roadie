/** The browser's side of adding website photos: shrink, then POST /api/sites/upload. */
import { artistHeaders } from "@/lib/commands";
import { clientAuth } from "@/lib/firebase-client";

const LONG_SIDE = 2400;
const AS_IS_BYTES = 3_000_000;

/**
 * Small enough to send quickly. The server re-encodes it either way. Safari can draw an iPhone's HEIC, so there it leaves as
 * a JPEG; a browser that can't sends it as it is, and the server says what to do.
 */
async function shrink(file: File): Promise<Blob> {
  if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size <= AS_IS_BYTES) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, LONG_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    // PNG keeps its see-through parts.
    const type = file.type === "image/png" || file.type === "image/webp" ? "image/png" : "image/jpeg";
    return (await new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, 0.85))) ?? file;
  } catch {
    return file;
  }
}

export async function uploadSitePhoto(file: File, replace?: string): Promise<{ path: string }> {
  const form = new FormData();
  form.append("file", await shrink(file), file.name || "photo.jpg");
  if (replace) form.append("replace", replace);
  const token = await clientAuth().currentUser?.getIdToken();
  const res = await fetch("/api/sites/upload", { method: "POST", headers: { authorization: `Bearer ${token}`, ...artistHeaders() }, body: form });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw new Error(json.error?.message ?? "The photo couldn't be added");
  return json as { path: string };
}

export const isImageFile = (f: File) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name);
