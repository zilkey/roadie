"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorBox, useCommand } from "@/components/ui";
import { runCommand } from "@/lib/commands";
import { isImageFile, uploadSitePhoto } from "@/lib/site-photos";

interface Photo { path: string; width: number | null; height: number | null; usedBy: string[]; url?: string }

/** Website › Photos: the draft's photos. Pick or drag new ones in, replace one, or remove one nothing uses. */
export function SitePhotos({ onDraftChange }: { onDraftChange: () => void }) {
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const replacer = useRef<HTMLInputElement>(null);
  const replacing = useRef<string | null>(null);
  const section = useRef<HTMLElement>(null);
  const cmd = useCommand();

  const load = useCallback(async () => {
    try { setPhotos((await runCommand<{ photos: Photo[] }>("site.photos.list", {})).photos); } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // The link Claude hands out ends in #photos; the section only exists once the page has loaded.
  useEffect(() => { if (window.location.hash === "#photos") section.current?.scrollIntoView(); }, []);

  async function add(files: File[], replace?: string) {
    const images = files.filter(isImageFile);
    if (!images.length) { if (files.length) setError("That isn't a photo."); return; }
    setError(null);
    const failed: string[] = [];
    for (let i = 0; i < images.length; i++) {
      setStatus(`Adding ${images.length > 1 ? `${i + 1} of ${images.length}` : images[i].name}…`);
      try { await uploadSitePhoto(images[i], replace); } catch (e) { failed.push(`${images[i].name}: ${(e as Error).message}`); }
    }
    setStatus(null);
    if (failed.length) setError(failed.join(" "));
    await load(); onDraftChange();
  }
  async function remove(path: string) {
    if (await cmd.call("site.remove", { path })) { await load(); onDraftChange(); }
  }

  return (
    <section ref={section} id="photos" className={`card grid gap-3 p-4 ${over ? "outline-2 outline-dashed outline-[var(--accent)]" : ""}`} data-testid="site-photos"
      onDragOver={(e) => { if (!Array.from(e.dataTransfer.types).includes("Files")) return; e.preventDefault(); setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => { e.preventDefault(); setOver(false); void add(Array.from(e.dataTransfer.files)); }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-lg font-bold">Photos</h2>
        <button type="button" className="btn ghost" data-testid="site-photo-add" disabled={!!status} onClick={() => picker.current?.click()}>+ New photo</button>
      </div>
      <p className="s">Drag photos here or pick them. They&apos;re in the draft: a photo goes public when a page uses it and you publish.</p>
      <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple hidden data-testid="site-photo-input"
        onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; void add(f); }} />
      <input ref={replacer} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden data-testid="site-photo-replace-input"
        onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (replacing.current) void add(f.slice(0, 1), replacing.current); }} />
      {status && <div className="s" role="status" data-testid="site-photo-status">{status}</div>}
      {error && <div className="err" role="alert" data-testid="site-photo-error">{error}</div>}
      <ErrorBox error={cmd.error} />
      {photos && !photos.length && <p className="s" data-testid="site-photos-empty">No photos yet.</p>}
      {!!photos?.length && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {photos.map((p) => (
            <li key={p.path} className="grid content-start gap-1 text-sm" data-testid={`site-photo-${p.path.slice(4)}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {p.url && <img src={p.url} alt={p.path.slice(4)} loading="lazy" className="aspect-square w-full rounded-lg border border-border object-cover" />}
              <span className="break-all">{p.path.slice(4)}</span>
              <span className="text-muted">{p.usedBy.length ? "On the site" : "Not used yet"}</span>
              <span className="flex gap-2">
                {/\.(jpe?g|png|webp)$/.test(p.path) && <button type="button" className="btn text" disabled={!!status} onClick={() => { replacing.current = p.path; replacer.current?.click(); }}>Replace</button>}
                {!p.usedBy.length && <button type="button" className="btn text" disabled={cmd.busy} onClick={() => void remove(p.path)}>Remove</button>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
