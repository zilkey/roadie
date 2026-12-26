"use client";
import { useState } from "react";
import { PLATFORM_LABEL, type Platform } from "@/lib/platforms";

export interface Outcome { platform: Platform; state: "posted" | "failed" | "waiting"; permalink?: string | null; error?: string; finish?: true }

/**
 * How a post went on each platform: its link, or why it isn't there. `finish`: a person still has to finish it, from the TikTok
 * inbox (which takes no caption with a video, so that's here to copy) or by hand in Instagram. `here`: on the editor, where FinishIt has the buttons.
 */
export function WhereItWent({ results, caption, video, here }: { results: Outcome[]; caption: string; video: boolean; here?: boolean }) {
  const [copied, setCopied] = useState<string | null>(null);
  async function copy() {
    try { await navigator.clipboard.writeText(caption); setCopied("Copied"); } catch { setCopied("Couldn't copy it"); }
  }
  return (
    <ul className="m-0 grid list-none gap-2 p-0" data-testid="post-results">
      {results.map((r) => {
        const label = PLATFORM_LABEL[r.platform];
        return (
          <li key={r.platform} data-testid={`post-result-${r.platform}`}>
            {r.state !== "posted" ? <span className="err m-0"><b>{label}</b>: {r.error ?? "It didn't go out"}</span>
              : r.finish && r.platform === "instagram" ? <span><b>Instagram</b>: {here ? "emailed to be finished by hand." : "emailed, with the photos and caption to finish it in Instagram."}</span>
              : r.finish && here ? <span><b>{label}</b>: in your {label} inbox.</span>
              : r.finish ? (
                <span className="grid justify-items-start gap-1">
                  <span><b>TikTok</b>: it&apos;s in your TikTok inbox. Open the notification in the TikTok app, add a sound and tap Post.{video && caption ? " TikTok doesn't take the caption with a video, so paste it there." : ""}</span>
                  {video && caption && <button type="button" className="btn ghost sm" onClick={() => void copy()} data-testid="post-copy-caption">{copied ?? "Copy the caption"}</button>}
                </span>
              ) : r.permalink ? <a href={r.permalink} target="_blank" rel="noreferrer" className="underline">View on {label} ›</a>
              : <span>It&apos;s on {label}.</span>}
          </li>
        );
      })}
    </ul>
  );
}
