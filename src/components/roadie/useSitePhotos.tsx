"use client";
import { useEffect, useMemo, useState } from "react";
import { isImageFile, uploadSitePhoto } from "@/lib/site-photos";
import { Icon } from "@/components/ui/icons";

/** At most this many photos go with one message. */
const MAX = 6;
interface Attached { id: number; file: File; url: string; path?: string }
let next = 1;

/**
 * Photos waiting to go onto the website with the next message. Nothing is uploaded until Send; then each is added to the
 * website's draft and Roadie is told where. Off (`on` false) for artists without a website.
 */
export function useSitePhotos(on: boolean) {
  const [attached, setAttached] = useState<Attached[]>([]);
  const [offered, setOffered] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => { setAttached((a) => { a.forEach((x) => URL.revokeObjectURL(x.url)); return []; }); }, []);

  const attach = (files: File[]) => {
    const images = files.filter(isImageFile);
    setOffered(null);
    if (!on || !images.length) return;
    setError(attached.length + images.length > MAX ? `${MAX} photos at a time: send these, then add the rest.` : null);
    setAttached((a) => [...a, ...images.slice(0, MAX - a.length).map((file) => ({ id: next++, file, url: URL.createObjectURL(file) }))]);
  };
  const drop = (id: number) => setAttached((a) => a.filter((x) => { if (x.id === id) URL.revokeObjectURL(x.url); return x.id !== id; }));

  /** Upload what isn't up yet. The draft paths, or null when one failed (it stays, with the reason shown). */
  const upload = async (): Promise<string[] | null> => {
    setUploading(true); setError(null);
    const done = [...attached];
    try {
      for (let i = 0; i < done.length; i++) if (!done[i].path) done[i] = { ...done[i], path: (await uploadSitePhoto(done[i].file)).path };
    } catch (e) {
      setAttached(done); setError((e as Error).message);
      return null;
    } finally { setUploading(false); }
    done.forEach((x) => URL.revokeObjectURL(x.url));
    setAttached([]);
    return done.map((x) => x.path!);
  };

  return useMemo(() => ({
    attached, offered, uploading, error, attach, drop, upload,
    offer: (file: File) => { if (on) setOffered(file); },
    forWebsite: () => on && /\/website\/?$/.test(window.location.pathname),
  }), [attached, offered, uploading, error, on]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function PhotoTray({ photos }: { photos: ReturnType<typeof useSitePhotos> }) {
  const { attached, offered, uploading, error } = photos;
  if (!attached.length && !offered && !error) return null;
  return (
    <div className="grid gap-2 pb-2" data-testid="roadie-site-photos">
      {!!attached.length && (
        <>
          <ul className="flex flex-wrap gap-2">
            {attached.map((p) => (
              <li key={p.id} className="relative" data-testid="roadie-site-photo">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={p.file.name} className="size-14 rounded-control border border-[var(--roadie-control-border)] object-cover" />
                <button type="button" aria-label={`Don't add ${p.file.name}`} disabled={uploading} onClick={() => photos.drop(p.id)} className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full border border-[var(--roadie-control-border)] bg-[var(--roadie-bubble)] text-xs text-[var(--ink)]"><Icon name="close" size={16} /></button>
              </li>
            ))}
          </ul>
          <div className="s pl-1" role="status">{uploading ? "Adding to the website…" : "For the website. Say where it goes, or just send."}</div>
        </>
      )}
      {offered && !attached.length && <button type="button" className="btn quiet justify-self-start" data-testid="roadie-use-on-site" onClick={() => photos.attach([offered])}>Use on the website</button>}
      {error && <div className="text-sm text-warn" role="alert">{error}</div>}
    </div>
  );
}
