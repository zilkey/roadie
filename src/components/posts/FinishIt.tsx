"use client";
import { useEffect, useRef, useState } from "react";
import { ErrorBox, useCommand } from "@/components/ui";
import { runCommand } from "@/lib/commands";
import { toast } from "@/components/Toasts";

interface Saved { url: string; mimeType: string }

/**
 * A post handed to a person to finish in Instagram or TikTok: for Instagram, its photos as they'd be posted to save on the phone
 * (the phone's share sheet, else a link each), the caption to copy, and *It's posted* (posts.markFinished) once it's up.
 */
export function FinishIt({ id, platform, title, caption }: { id: string; platform: "instagram" | "tiktok"; title: string; caption: string }) {
  const { call, error, busy } = useCommand();
  const [saved, setSaved] = useState<Saved[]>([]);
  const [copied, setCopied] = useState<string | null>(null);
  const [getting, setGetting] = useState(false);
  const [canShare, setCanShare] = useState(false);
  const ready = useRef<File[] | null>(null);
  useEffect(() => {
    setCanShare(typeof navigator.canShare === "function" && !!window.matchMedia?.("(pointer: coarse)").matches);
    if (platform === "instagram") runCommand<{ files?: Saved[] }>("posts.get", { id }).then((r) => setSaved(r.files ?? []), () => undefined);
  }, [id, platform]);
  const name = (f: Saved, i: number) => `${title} ${i + 1}.${f.mimeType === "video/quicktime" ? "mov" : f.mimeType.startsWith("video/") ? "mp4" : "jpg"}`;

  /** Phones only open the share sheet right after a tap: when fetching took too long, the files are kept and the next tap opens it. */
  async function share() {
    setGetting(true);
    try {
      ready.current ??= await Promise.all(saved.map(async (f, i) => {
        const r = await fetch(f.url);
        if (!r.ok) throw new Error("Couldn't get them from Drive");
        return new File([await r.blob()], name(f, i), { type: f.mimeType });
      }));
      await navigator.share({ files: ready.current });
    } catch (e) {
      if ((e as Error).name === "NotAllowedError") toast({ key: `finish:${id}`, text: "They're ready: tap Save to your phone again" });
      else if ((e as Error).name !== "AbortError") toast({ key: `finish:${id}`, text: (e as Error).message });
    } finally { setGetting(false); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(caption); setCopied("Copied"); } catch { setCopied("Couldn't copy it"); }
  }

  return (
    <section className="grid justify-items-start gap-2 rounded-control border border-line bg-surface p-3" data-testid={`finish-${platform}`}>
      <b>{platform === "instagram" ? "Finish it in Instagram" : "Finish it in TikTok"}</b>
      <span>{platform === "instagram" ? "Save these on your phone and copy the caption. Then make the post in Instagram, add a song and share it."
        : "Open the notification in the TikTok app, add a sound and tap Post. For a video, paste the caption there."}</span>
      <div className="flex flex-wrap gap-2">
        {saved.length > 0 && (canShare
          ? <button type="button" className="btn sm" disabled={getting} onClick={() => void share()} data-testid="finish-share">{getting ? "Getting them ready…" : "Save to your phone"}</button>
          : saved.map((f, i) => <a key={f.url} href={f.url} download={name(f, i)} className="btn ghost sm" data-testid={`finish-file-${i}`}>Save {f.mimeType.startsWith("video/") ? "video" : "photo"} {i + 1}</a>))}
        {caption && <button type="button" className="btn ghost sm" onClick={() => void copy()} data-testid={`finish-copy-${platform}`}>{copied ?? "Copy the caption"}</button>}
        <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void call("posts.markFinished", { id, platform })} data-testid={`finish-done-${platform}`}>It&apos;s posted</button>
      </div>
      <ErrorBox error={error} />
    </section>
  );
}
