"use client";
import { useEffect, useMemo, useState } from "react";
import { artistHeaders } from "@/lib/commands";
import { clientAuth } from "@/lib/firebase-client";
import { isImageFile, uploadSitePhoto } from "@/lib/site-photos";
import type { ChatPhotoRef } from "@/lib/chat-photos";
import { MAX_CHAT_PHOTO_BYTES, type ChatPhotoResponse } from "@/schema/assistant";
import { Icon } from "@/components/ui/icons";

/** At most this many photos go with one message. */
const MAX = 6;
/** `site`: attached on the Website page, so it goes straight into the website's draft. */
interface Attached { id: number; file: File; url: string; site: boolean; path?: string; ref?: ChatPhotoRef }
let next = 1;

/** The file as it is, unless the server can't take it (an iPhone HEIC, or too big): then a JPEG of it, when the browser can draw it. */
async function sendable(file: File): Promise<File> {
  if (/^image\/(png|jpeg|webp|gif)$/.test(file.type) && file.size <= MAX_CHAT_PHOTO_BYTES) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 4000 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height); // JPEG has no see-through
    g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const out = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.92));
    return out ? new File([out], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

async function uploadChatPhoto(file: File): Promise<ChatPhotoRef> {
  const form = new FormData();
  form.append("image", await sendable(file));
  const token = await clientAuth().currentUser?.getIdToken();
  const res = await fetch("/api/assistant/photos", { method: "POST", headers: { authorization: `Bearer ${token}`, ...artistHeaders() }, body: form });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw new Error(json.error?.message ?? "The photo couldn't be sent");
  return json as ChatPhotoResponse;
}

/**
 * Photos waiting to go with the next message. Nothing is uploaded until Send, and nothing is read out of them: Roadie sees the
 * picture and does what the message says with it. On the Website page (`sites`: the artist has one) they join the website's draft.
 */
export function useChatPhotos(sites: boolean) {
  const [attached, setAttached] = useState<Attached[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => { setAttached((a) => { a.forEach((x) => URL.revokeObjectURL(x.url)); return []; }); }, []);

  const attach = (files: File[]) => {
    const images = files.filter(isImageFile);
    if (!images.length || uploading) return;
    const site = sites && /\/website\/?$/.test(window.location.pathname);
    setError(attached.length + images.length > MAX ? `${MAX} photos at a time: send these, then add the rest.` : null);
    setAttached((a) => [...a, ...images.slice(0, MAX - a.length).map((file) => ({ id: next++, file, site, url: URL.createObjectURL(file) }))]);
  };
  const drop = (id: number) => setAttached((a) => a.filter((x) => { if (x.id === id) URL.revokeObjectURL(x.url); return x.id !== id; }));

  /** Upload what isn't up yet. What to send with the message, or null when one failed (it stays, with the reason shown). */
  const upload = async (): Promise<{ photos: string[]; attachments: ChatPhotoRef[] } | null> => {
    setUploading(true); setError(null);
    const done = [...attached];
    try {
      for (let i = 0; i < done.length; i++) {
        const x = done[i];
        if (x.site && !x.path) done[i] = { ...x, path: (await uploadSitePhoto(x.file)).path };
        else if (!x.site && !x.ref) done[i] = { ...x, ref: await uploadChatPhoto(x.file) };
      }
    } catch (e) {
      setAttached(done); setError((e as Error).message);
      return null;
    } finally { setUploading(false); }
    done.forEach((x) => URL.revokeObjectURL(x.url));
    setAttached([]);
    return { photos: done.flatMap((x) => (x.path ? [x.path] : [])), attachments: done.flatMap((x) => (x.ref ? [x.ref] : [])) };
  };

  return useMemo(() => ({ attached, uploading, error, attach, drop, upload }), [attached, uploading, error, sites]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function PhotoTray({ photos, reading, onRead }: { photos: ReturnType<typeof useChatPhotos>; reading: boolean; onRead(file: File): void }) {
  const { attached, uploading, error } = photos;
  if (!attached.length && !error) return null;
  const forSite = attached.every((p) => p.site);
  return (
    <div className="grid gap-2 pb-2" data-testid="roadie-photos">
      {!!attached.length && (
        <>
          <ul className="flex flex-wrap gap-2">
            {attached.map((p) => (
              <li key={p.id} className="relative" data-testid="roadie-attached-photo">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={p.file.name} className="size-14 rounded-control border border-[var(--roadie-control-border)] object-cover" />
                <button type="button" aria-label={`Don't add ${p.file.name}`} disabled={uploading} onClick={() => photos.drop(p.id)} className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full border border-[var(--roadie-control-border)] bg-[var(--roadie-bubble)] text-xs text-[var(--ink)]"><Icon name="close" size={16} /></button>
              </li>
            ))}
          </ul>
          <div className="s pl-1" role="status">{uploading ? (forSite ? "Adding to the website…" : "Sending…") : forSite ? "For the website. Say where it goes, or just send." : "Say what it's for, like “add this poster to Friday's show”."}</div>
          {attached.length === 1 && !uploading && <button type="button" className="btn quiet justify-self-start" data-testid="roadie-read-words" disabled={reading} onClick={() => onRead(attached[0].file)}>Copy its words into the message</button>}
        </>
      )}
      {error && <div className="text-sm text-warn" role="alert">{error}</div>}
    </div>
  );
}
