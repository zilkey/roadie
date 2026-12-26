"use client";
import { useEffect, useState } from "react";
import { NativeSelect } from "@/components/ui";
import { runCommand } from "@/lib/commands";
import type { TiktokPost } from "@/schema/posts";

export type Mode = "direct" | "notify";
/** What a person has picked for a TikTok post so far; privacy starts empty, since TikTok has them pick it every time. */
export type TiktokDraft = Omit<TiktokPost, "privacy"> & { privacy?: TiktokPost["privacy"] };
export const TIKTOK_START: TiktokDraft = { comments: false, duet: false, stitch: false, ownBrand: false, paidPartnership: false };
/** TikTok takes a paid partnership only when others can see it. */
export const tiktokReady = (t: TiktokDraft, commercial: boolean): t is TiktokPost =>
  !!t.privacy && !(t.paidPartnership && t.privacy === "SELF_ONLY") && (!commercial || t.ownBrand || t.paidPartnership);

const PRIVACY: Record<TiktokPost["privacy"], string> = {
  PUBLIC_TO_EVERYONE: "Everyone", MUTUAL_FOLLOW_FRIENDS: "Friends", FOLLOWER_OF_CREATOR: "Followers", SELF_ONLY: "Only you",
};

function Pick({ platform, value, onChange, disabled }: { platform: "instagram" | "tiktok"; value: Mode; onChange(m: Mode): void; disabled: boolean }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={`How it goes to ${platform === "instagram" ? "Instagram" : "TikTok"}`}>
      {(["direct", "notify"] as const).map((m) => (
        <button key={m} type="button" className={`btn sm ${value === m ? "" : "ghost"}`} aria-pressed={value === m} disabled={disabled} onClick={() => onChange(m)} data-testid={`post-${platform}-${m}`}>
          {m === "direct" ? "Post directly" : platform === "instagram" ? "Notify to finish" : "Send to inbox"}
        </button>
      ))}
    </div>
  );
}

/** Instagram: Roadie posts it, or emails an admin who posts it from their phone, where they can add a song. */
export function InstagramHow({ mode, onMode, finisher, onFinisher, finishers, reel, disabled }: {
  mode: Mode; onMode(m: Mode): void; finisher?: string; onFinisher(uid: string): void; finishers: { uid: string; name: string }[]; reel: boolean; disabled: boolean;
}) {
  return (
    <div className="grid gap-1.5" data-testid="post-instagram-how">
      <Pick platform="instagram" value={mode} onChange={onMode} disabled={disabled} />
      {mode === "notify" ? (
        <label className="grid gap-1"><span className="s">Roadie emails them the {reel ? "video" : "photos"} and caption. They add a song in Instagram and share it.</span>
          <NativeSelect value={finisher ?? ""} disabled={disabled} onChange={(e) => onFinisher(e.target.value)} aria-label="Who finishes it" data-testid="post-finisher">
            {finishers.map((f) => <option key={f.uid} value={f.uid}>{f.name}</option>)}
          </NativeSelect></label>
      ) : !reel && <span className="s">Instagram doesn&apos;t let apps add a song to photos. Pick Notify to finish to add one.</span>}
    </div>
  );
}

interface Options { direct: boolean; name?: string; privacy: TiktokPost["privacy"][]; commentsOff: boolean; duetOff: boolean; stitchOff: boolean }

/** TikTok: its inbox, or straight to the profile with everything TikTok says a person has to choose (nothing chosen for them). */
export function TiktokHow({ mode, onMode, value, onChange, commercial, onCommercial, video, disabled }: {
  mode: Mode; onMode(m: Mode): void; value: TiktokDraft; onChange(t: TiktokDraft): void; commercial: boolean; onCommercial(on: boolean): void; video: boolean; disabled: boolean;
}) {
  const [opts, setOpts] = useState<Options | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (mode !== "direct") return;
    setError(null);
    runCommand<Options>("posts.tiktokOptions", {}).then(setOpts, (e: Error) => setError(e.message));
  }, [mode]);
  const box = (key: "comments" | "duet" | "stitch" | "ownBrand" | "paidPartnership", label: string, off = false) => (
    <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4" checked={!off && value[key]} disabled={disabled || off} onChange={(e) => onChange({ ...value, [key]: e.target.checked })} data-testid={`post-tiktok-${key}`} /> {label}</label>
  );
  return (
    <div className="grid gap-1.5" data-testid="post-tiktok-how">
      <Pick platform="tiktok" value={mode} onChange={onMode} disabled={disabled} />
      {mode === "notify" ? <span className="s">Goes to your TikTok inbox: you add a sound and post it from the TikTok app.</span>
        : error ? <span className="err m-0">{error}</span>
        : !opts ? <span className="s">Checking TikTok…</span>
        : !opts.direct ? <span className="err m-0" data-testid="post-tiktok-no-direct">TikTok hasn&apos;t let Roadie post directly. Connect TikTok again in Settings › Integrations, or send it to the inbox.</span>
        : (
          <div className="grid gap-2">
            <span className="s">Posts to {opts.name}. Until TikTok has audited Roadie&apos;s app, it only takes this for a private account, seen only by you.</span>
            <label className="grid gap-1"><span className="s">Who can see it</span>
              <NativeSelect value={value.privacy ?? ""} disabled={disabled} onChange={(e) => onChange({ ...value, privacy: (e.target.value || undefined) as TiktokDraft["privacy"] })} data-testid="post-tiktok-privacy">
                <option value="">Pick one</option>
                {opts.privacy.map((p) => <option key={p} value={p} disabled={p === "SELF_ONLY" && value.paidPartnership}>{PRIVACY[p]}</option>)}
              </NativeSelect></label>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {box("comments", "Allow comments", opts.commentsOff)}
              {video && box("duet", "Allow duets", opts.duetOff)}
              {video && box("stitch", "Allow stitches", opts.stitchOff)}
            </div>
            <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4" checked={commercial} disabled={disabled} data-testid="post-tiktok-commercial"
              onChange={(e) => { onCommercial(e.target.checked); if (!e.target.checked) onChange({ ...value, ownBrand: false, paidPartnership: false }); }} /> It promotes a brand, product or service</label>
            {commercial && (
              <div className="grid gap-1 pl-6">
                {box("ownBrand", "Your brand (labelled Promotional content)")}
                {box("paidPartnership", "Branded content (labelled Paid partnership)")}
                {!value.ownBrand && !value.paidPartnership && <span className="s">Pick one or both.</span>}
                {value.paidPartnership && value.privacy === "SELF_ONLY" && <span className="err m-0">Branded content can&apos;t be seen only by you.</span>}
              </div>
            )}
            <span className="s">By posting, you agree to TikTok&apos;s {value.paidPartnership && <><a className="underline" target="_blank" rel="noreferrer" href="https://www.tiktok.com/legal/page/global/bc-policy/en">Branded Content Policy</a> and </>}
              <a className="underline" target="_blank" rel="noreferrer" href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en">Music Usage Confirmation</a>. It can take a few minutes to show on the profile.</span>
          </div>
        )}
    </div>
  );
}
