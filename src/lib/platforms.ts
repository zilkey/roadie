/**
 * Where a post can go, and what each platform takes. Shared by the server (posts.publish, posts.schedule) and the pages, so
 * both say the same thing. Instagram takes photos, a Reel and mixed carousels; a Facebook Page takes photos or one video;
 * YouTube takes one video; TikTok takes photos or one video, sent to the account's TikTok inbox to finish in the app.
 */
import { isVideo, videoProblem } from "./photos";

export const PLATFORMS = ["instagram", "facebook", "youtube", "tiktok"] as const;
export type Platform = (typeof PLATFORMS)[number];
/** The ones connected with social.connectUrl. Instagram has its own card and commands (meta.*). */
export const SOCIAL_PLATFORMS = ["facebook", "youtube", "tiktok"] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export const PLATFORM_LABEL: Record<Platform, string> = { instagram: "Instagram", facebook: "Facebook", youtube: "YouTube", tiktok: "TikTok" };

/** YouTube's title limit. */
export const YT_TITLE_MAX = 100;

interface Item { name?: string; mimeType: string; durationMs?: number; bytes?: number; width?: number; height?: number }

/** Why this platform can't take these photos and videos as one post, from what Drive knows of them; null when it can. */
export function cantTake(p: Platform, media: Item[]): string | null {
  const videos = media.filter((m) => isVideo(m.mimeType));
  if (p === "instagram") {
    for (const m of videos) { const why = videoProblem(m, media.length > 1); if (why) return why; }
    return null;
  }
  if (p === "youtube") return media.length === 1 && videos.length === 1 ? null : "YouTube takes one video, with no photos";
  if (videos.length && media.length > 1) return `${PLATFORM_LABEL[p]} takes photos or one video, not a mix`;
  if (p === "tiktok" && videos.length) {
    const v = videos[0];
    if (v.durationMs !== undefined && v.durationMs > 10 * 60_000) return "TikTok takes videos up to 10 minutes";
    if (v.bytes !== undefined && v.bytes > 4 * 1024 ** 3) return "TikTok takes videos up to 4 GB";
  }
  return null;
}

/** A Page Reel (vertical 9:16, 3 to 90 seconds); any other video goes on the Page as an ordinary video. */
export const isPageReel = (m: Item) =>
  !!m.width && !!m.height && m.width / m.height <= 0.6 && m.durationMs !== undefined && m.durationMs >= 3_000 && m.durationMs <= 90_000;

/** "Instagram, Facebook and YouTube". */
export const andList = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
