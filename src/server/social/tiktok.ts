/**
 * The band's TikTok (Content Posting API), one of two ways, the post's modes.tiktok:
 * - notify (scope video.upload): the video or photos go to the account's TikTok inbox; the person opens the notification in
 *   TikTok, adds a sound and posts. A video's caption can't be sent.
 * - direct (scope video.publish): straight to the profile, with who can see it and the rest chosen by the person (TiktokPost). Until
 *   TikTok audits the app, it only takes these for an account set to private, seen by nobody else.
 * TikTok fetches the files from our signed links, so the domain has to be verified on the TikTok app.
 */
import { AppError } from "../errors";
import type { TiktokPost } from "@/schema/posts";
import { appUrl } from "@/lib/app-url";
import { isVideo } from "@/lib/photos";
import { signMediaUrl } from "../meta/media";
import { envValue, PlatformError, until, type Job, type Sent } from "./common";

const SCOPES = ["user.info.basic", "video.upload", "video.publish"];
export const tiktokConfigured = () => !!envValue("TIKTOK_CLIENT_KEY") && !!envValue("TIKTOK_CLIENT_SECRET");
export const tiktokRedirectUri = () => `${appUrl()}/api/tiktok/callback`;
const api = () => (process.env.TIKTOK_API_URL ?? "https://open.tiktokapis.com").replace(/\/$/, "");

export function tiktokAuthUrl(state: string): string {
  const q = new URLSearchParams({ client_key: envValue("TIKTOK_CLIENT_KEY")!, scope: SCOPES.join(","), response_type: "code", redirect_uri: tiktokRedirectUri(), state, disable_auto_auth: "1" });
  return `${process.env.TIKTOK_AUTH_URL ?? "https://www.tiktok.com/v2/auth/authorize/"}?${q}`;
}

interface Tokens { access_token: string; expires_in: number; refresh_token: string; refresh_expires_in: number; open_id: string; scope: string }
async function tokens(params: Record<string, string>): Promise<Tokens> {
  const res = await fetch(`${api()}/v2/oauth/token/`, { method: "POST", body: new URLSearchParams({ client_key: envValue("TIKTOK_CLIENT_KEY")!, client_secret: envValue("TIKTOK_CLIENT_SECRET")!, ...params }) });
  const data = (await res.json().catch(() => ({}))) as Tokens & { error?: string; error_description?: string };
  if (res.status >= 500) throw new Error(`TikTok answered HTTP ${res.status}`);
  if (!res.ok || !data.access_token) throw new PlatformError(`TikTok said: ${data.error_description ?? data.error ?? `HTTP ${res.status}`}`);
  return data;
}
/** TikTok gives a new refresh token each time and the old one stops working: keep the newest. */
export const tiktokRefresh = async (refresh: string) => { const t = await tokens({ grant_type: "refresh_token", refresh_token: refresh }); return { access: t.access_token, refresh: t.refresh_token, expiresIn: t.expires_in }; };

const WORDS: Record<string, string> = {
  unaudited_client_can_only_post_to_private_accounts: "Until TikTok has audited Roadie's app, it only takes direct posts for a private account, seen only by you. Send it to the inbox instead.",
  scope_not_authorized: "TikTok hasn't let Roadie post directly. Connect TikTok again in Settings › Integrations with everything switched on, or send it to the inbox.",
  reached_active_user_cap: "TikTok says Roadie has posted for too many accounts today. Try again tomorrow, or send it to the inbox.",
  privacy_level_option_mismatch: "TikTok doesn't allow that choice of who can see it for this account. Pick another.",
  url_ownership_unverified: "TikTok hasn't verified Roadie's web address. Verify it on the TikTok app (URL properties).",
  spam_risk_too_many_pending_share: "TikTok takes at most 5 unfinished posts a day. Finish or delete the ones in your TikTok inbox first.",
  spam_risk_too_many_posts: "TikTok says this account has posted too much today. Try again tomorrow.",
  spam_risk_user_banned_from_posting: "TikTok has stopped this account from posting.",
  app_version_check_failed: "Update the TikTok app on your phone, then try again.",
  duration_check_failed: "TikTok won't take a video of that length.",
  file_format_check_failed: "TikTok can't read that file.",
  frame_rate_check_failed: "TikTok takes videos of 23 to 60 frames a second.",
  picture_size_check_failed: "TikTok won't take a picture of that size.",
  video_pull_failed: "TikTok couldn't fetch the video from Roadie. Try again.",
  photo_pull_failed: "TikTok couldn't fetch the photos from Roadie. Try again.",
};
async function call<T>(method: "GET" | "POST", path: string, token: string, body?: unknown): Promise<T> {
  const res = await fetch(`${api()}${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json; charset=UTF-8" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  // TikTok's post ids are bigger than JavaScript's numbers hold exactly: read them as text.
  const text = (await res.text()).replace(/([[,:]\s*)(\d{16,})(?=\s*[,\]}])/g, '$1"$2"');
  let data: { data?: T; error?: { code?: string; message?: string } } = {};
  try { data = JSON.parse(text); } catch { /* the status says it */ }
  const code = data.error?.code;
  if (res.status >= 500) throw new Error(`TikTok answered HTTP ${res.status}`);
  if (!res.ok || (code && code !== "ok")) throw new PlatformError(WORDS[code ?? ""] ?? `TikTok said: ${data.error?.message || code || `HTTP ${res.status}`}`);
  return data.data as T;
}
const me = async (token: string) => (await call<{ user: { open_id: string; display_name: string } }>("GET", "/v2/user/info/?fields=open_id,display_name", token)).user;
export const tiktokCheck = async (token: string) => { await me(token); };

export async function tiktokFinish(code: string): Promise<{ account: { id: string; name: string }; access: string; refresh: string; expiresIn: number }> {
  const t = await tokens({ grant_type: "authorization_code", code, redirect_uri: tiktokRedirectUri() });
  if (!t.scope.split(",").includes("video.upload")) throw new AppError("social_declined", "TikTok didn't let Roadie send posts. Press Connect again and leave everything switched on.", 400);
  const user = await me(t.access_token);
  return { account: { id: t.open_id, name: user.display_name }, access: t.access_token, refresh: t.refresh_token, expiresIn: t.expires_in };
}

export interface TiktokOptions { direct: boolean; name?: string; privacy: TiktokPost["privacy"][]; commentsOff: boolean; duetOff: boolean; stitchOff: boolean; maxSeconds?: number }
interface CreatorInfo { creator_username: string; creator_nickname: string; privacy_level_options: TiktokPost["privacy"][]; comment_disabled: boolean; duet_disabled: boolean; stitch_disabled: boolean; max_video_post_duration_sec: number }
const creator = (token: string) => call<CreatorInfo>("POST", "/v2/post/publish/creator_info/query/", token, {});

/** What this account may choose for a direct post, asked of TikTok each time (its rules). */
export async function tiktokOptions(token: string): Promise<TiktokOptions> {
  let c: CreatorInfo;
  try { c = await creator(token); } catch (e) {
    if (e instanceof PlatformError && e.message === WORDS.scope_not_authorized) return { direct: false, privacy: [], commentsOff: true, duetOff: true, stitchOff: true };
    if (e instanceof PlatformError) throw new AppError("social_error", e.message, 502);
    throw e;
  }
  return { direct: true, name: c.creator_nickname, privacy: c.privacy_level_options, commentsOff: c.comment_disabled, duetOff: c.duet_disabled, stitchOff: c.stitch_disabled, maxSeconds: c.max_video_post_duration_sec };
}

export async function sendTiktok(job: Job, auth: { token: string }): Promise<Sent> {
  const m = job.media[0], video = isVideo(m.mimeType), direct = job.tiktok !== undefined;
  const source_info = video ? { source: "PULL_FROM_URL", video_url: signMediaUrl(job.artistId, job.postId, 0) }
    : { source: "PULL_FROM_URL", photo_cover_index: 0, photo_images: job.media.map((_, i) => signMediaUrl(job.artistId, job.postId, i)) };
  const title = job.title.slice(0, 90); // photos only
  let id = job.resume, username: string | undefined;
  if (direct) {
    const c = await creator(auth.token), t = job.tiktok;
    username = c.creator_username;
    if (!id) {
      if (!t) throw new PlatformError("Pick who can see it on TikTok first");
      if (!c.privacy_level_options.includes(t.privacy)) throw new PlatformError(WORDS.privacy_level_option_mismatch);
      if (t.paidPartnership && t.privacy === "SELF_ONLY") throw new PlatformError("TikTok doesn't take a paid partnership that only you can see");
      if (video && m.durationMs !== undefined && m.durationMs > c.max_video_post_duration_sec * 1000) throw new PlatformError(WORDS.duration_check_failed);
      const post_info = {
        privacy_level: t.privacy, disable_comment: c.comment_disabled || !t.comments, brand_organic_toggle: t.ownBrand, brand_content_toggle: t.paidPartnership,
        ...(video ? { title: job.caption.slice(0, 2200), disable_duet: c.duet_disabled || !t.duet, disable_stitch: c.stitch_disabled || !t.stitch } : { title, description: job.caption, auto_add_music: false }),
      };
      try {
        id = (video ? await call<{ publish_id: string }>("POST", "/v2/post/publish/video/init/", auth.token, { post_info, source_info })
          : await call<{ publish_id: string }>("POST", "/v2/post/publish/content/init/", auth.token, { media_type: "PHOTO", post_mode: "DIRECT_POST", post_info, source_info })).publish_id;
      } catch (e) {
        // No answer: it may have gone out, so say so rather than try again and post it twice.
        if (!(e instanceof PlatformError)) throw new PlatformError("TikTok didn't answer, so this may have gone out. Look at the profile before you post it again");
        throw e;
      }
    }
  } else {
    id ??= (video ? await call<{ publish_id: string }>("POST", "/v2/post/publish/inbox/video/init/", auth.token, { source_info })
      : await call<{ publish_id: string }>("POST", "/v2/post/publish/content/init/", auth.token, { media_type: "PHOTO", post_mode: "MEDIA_UPLOAD", post_info: { title, description: job.caption }, source_info })).publish_id;
  }
  if (id !== job.resume) await job.keep(id);
  const publish_id = id;
  const s = await until(job, async () => {
    const r = await call<{ status: string; fail_reason?: string; publicaly_available_post_id?: string[] }>("POST", "/v2/post/publish/status/fetch/", auth.token, { publish_id });
    if (r.status === "FAILED") throw new PlatformError(WORDS[r.fail_reason ?? ""] ?? `TikTok couldn't take it: ${r.fail_reason ?? "no reason given"}`);
    return r.status === "SEND_TO_USER_INBOX" || r.status === "PUBLISH_COMPLETE" ? r : null;
  });
  // The public id comes only once TikTok has checked the post, so there's often no link yet.
  const at = s.publicaly_available_post_id?.[0];
  return { id: publish_id, permalink: at && username ? `https://www.tiktok.com/@${username}/${video ? "video" : "photo"}/${at}` : null, ...(s.status === "SEND_TO_USER_INBOX" ? { finish: true as const } : {}) };
}
