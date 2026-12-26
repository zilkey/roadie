/**
 * The other platforms Posts sends to, served by fake-meta so they need no port of their own: the band's Facebook Page (Graph, at the
 * root, like Instagram's), YouTube and Google's sign-in under /yt, TikTok under /tt. Each sign-in answers at once with a code.
 * POST /__scenario { social: {...} } merges into SocialState.set:
 * - pages: how many Pages the person ticks (default 1). fbFail / ytFail / ttFail: refuse the next posts with this message.
 *   fbPolls / ttPolls: how many status checks answer "processing" first (default 0). ytDrop: this many upload pieces answer 503 after
 *   YouTube has kept them. ytExpire / ttExpire: access tokens made so far stop working. ytRevoked: a refresh is refused.
 *   ttAudited: direct TikTok posts may be public. ttNoDirect: the sign-in lacks video.publish.
 * Every file is fetched from the link given, like the real ones do. GET /__social lists what arrived.
 */
import type { Route } from "../lib";
import type { MetaState } from "./server";

export interface SocialState {
  set: { pages?: number; fbFail?: string; fbPolls?: number; ytFail?: string; ytDrop?: number; ytRevoked?: boolean; ttFail?: string; ttPolls?: number; ttAudited?: boolean; ttNoDirect?: boolean; cancel?: boolean };
  seq: number;
  /** Valid access tokens by platform, and TikTok's one live refresh token (it changes at each refresh). */
  yt: string[]; tt: string[]; ttRefresh?: string;
  photos: { id: string; url: string; caption: string; alt?: string; published: boolean }[];
  videos: { id: string; kind: "reel" | "video"; url: string; title?: string; caption: string; live: boolean; polls: number }[];
  feed: { id: string; message: string; photos: string[]; alts: (string | null)[] }[];
  uploads: { id: string; title: string; description: string; privacy: string; type: string; total: number; got: number; done: boolean }[];
  inbox: { id: string; kind: "video" | "photo"; urls: string[]; title?: string; description?: string; polls: number; direct?: Record<string, unknown> }[];
}
export const initialSocial = (): SocialState => ({ set: {}, seq: 0, yt: [], tt: [], photos: [], videos: [], feed: [], uploads: [], inbox: [] });

const PAGE = "page-1", PAGE_TOKEN = "EAApage-1";
const no = (message: string, status = 400) => ({ status, json: { error: { message, type: "OAuthException", code: 100 } } });
const fetched = async (url: string, type: string) => {
  const res = await fetch(url).catch(() => null);
  return !!res?.ok && !!res.headers.get("content-type")?.startsWith(type) && (await res.arrayBuffer()).byteLength > 0;
};
const back = (redirect: string | null, state: string | null, s: MetaState, code: string) => {
  const u = new URL(redirect ?? "");
  u.searchParams.set("state", state ?? "");
  if (s.social.set.cancel) u.searchParams.set("error", "access_denied"); else u.searchParams.set("code", code);
  return { redirect: u.toString() };
};
const bearer = (h?: Record<string, string | string[] | undefined>) => String(h?.authorization ?? "").replace(/^Bearer /, "");
const pageOk = (t: unknown) => t === PAGE_TOKEN;

const facebook: Route<MetaState>[] = [
  ["GET", "/me/accounts", (_r, s) => ({ data: Array.from({ length: s.social.set.pages ?? 1 }, (_, i) => ({ id: `page-${i + 1}`, name: i ? `Page ${i + 1}` : "Nora Quill Band", access_token: `EAApage-${i + 1}` })) })],
  ["GET", `/${PAGE}`, ({ query }, s) => (pageOk(query.get("access_token")) && !s.revoked ? { id: PAGE, name: "Nora Quill Band" } : no("Error validating access token"))],
  ["POST", `/${PAGE}/photos`, async ({ body }, { social: s }) => {
    if (!pageOk(body.access_token)) return no("Invalid OAuth access token");
    if (s.set.fbFail) return no(s.set.fbFail);
    if (!(await fetched(body.url, "image/jpeg"))) return no("Missing or invalid image file");
    const id = `fbphoto-${++s.seq}`;
    s.photos.push({ id, url: body.url, caption: body.caption ?? "", ...(body.alt_text_custom ? { alt: body.alt_text_custom } : {}), published: body.published !== "false" });
    return { id, ...(body.published !== "false" ? { post_id: `${PAGE}_${s.seq}` } : {}) };
  }],
  ["POST", `/${PAGE}/feed`, ({ body }, { social: s }) => {
    if (!pageOk(body.access_token)) return no("Invalid OAuth access token");
    const ids = Object.keys(body).filter((k) => k.startsWith("attached_media[")).map((k) => JSON.parse(body[k]).media_fbid as string);
    const photos = ids.map((id) => s.photos.find((p) => p.id === id && !p.published));
    if (!ids.length || photos.some((p) => !p)) return no("Invalid attached_media");
    const id = `${PAGE}_${++s.seq}`;
    s.feed.push({ id, message: body.message ?? "", photos: photos.map((p) => p!.url), alts: photos.map((p) => p!.alt ?? null) });
    return { id };
  }],
  ["POST", `/${PAGE}/videos`, async ({ body }, { social: s }) => {
    if (!pageOk(body.access_token)) return no("Invalid OAuth access token");
    if (s.set.fbFail) return no(s.set.fbFail);
    if (!(await fetched(body.file_url, "video/"))) return no("Unable to fetch video file from URL.");
    const id = `fbvideo-${++s.seq}`;
    s.videos.push({ id, kind: "video", url: body.file_url, title: body.title, caption: body.description ?? "", live: true, polls: s.set.fbPolls ?? 0 });
    return { id };
  }],
  ["POST", `/${PAGE}/video_reels`, ({ body }, { social: s }) => {
    if (!pageOk(body.access_token)) return no("Invalid OAuth access token");
    if (s.set.fbFail) return no(s.set.fbFail);
    if (body.upload_phase === "start") {
      const id = `fbvideo-${++s.seq}`;
      s.videos.push({ id, kind: "reel", url: "", caption: "", live: false, polls: s.set.fbPolls ?? 0 });
      return { video_id: id, upload_url: `https://rupload.facebook.com/video-upload/v26.0/${id}` };
    }
    const v = s.videos.find((x) => x.id === body.video_id);
    if (!v?.url || body.video_state !== "PUBLISHED") return no("The video hasn't been uploaded");
    Object.assign(v, { title: body.title, caption: body.description ?? "", live: true });
    return { success: true };
  }],
  ["POST", "/video-upload/:version/:id", async ({ params, headers }, { social: s }) => {
    const v = s.videos.find((x) => x.id === params.id), url = String(headers?.file_url ?? "");
    if (!v || headers?.authorization !== `OAuth ${PAGE_TOKEN}`) return no("Not allowed", 401);
    if (!(await fetched(url, "video/"))) return no("Unable to fetch video file from URL.");
    v.url = url;
    return { success: true };
  }],
  ["GET", "/fbvideo-:n", ({ params, query }, { social: s }) => {
    const v = s.videos.find((x) => x.id === `fbvideo-${params.n}`);
    if (!v) return no("Unsupported get request.");
    if (query.get("fields") === "permalink_url") return { id: v.id, permalink_url: `/reel/${params.n}/` };
    if (v.polls > 0) { v.polls--; return { id: v.id, status: { video_status: "processing" } }; }
    return { id: v.id, status: { video_status: "ready" } };
  }],
];

const youtube: Route<MetaState>[] = [
  ["GET", "/yt/auth", ({ query }, s) => {
    if (!query.get("scope")?.includes("youtube.upload") || query.get("access_type") !== "offline") return no("invalid_scope");
    return back(query.get("redirect_uri"), query.get("state"), s, `yt-code-${++s.social.seq}`);
  }],
  ["POST", "/yt/token", ({ body }, { social: s }) => {
    if (body.grant_type === "refresh_token" && (s.set.ytRevoked || body.refresh_token !== "yt-refresh")) return { status: 400, json: { error: "invalid_grant", error_description: "Token has been expired or revoked." } };
    const access_token = `yt-access-${++s.seq}`;
    s.yt.push(access_token);
    return { access_token, expires_in: 3600, ...(body.grant_type === "authorization_code" ? { refresh_token: "yt-refresh", scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly" } : {}) };
  }],
  ["GET", "/yt/youtube/v3/channels", ({ headers }, { social: s }) => (s.yt.includes(bearer(headers)) ? { items: [{ id: "UCnora", snippet: { title: "Nora Quill" } }] } : no("Invalid Credentials", 401))],
  ["POST", "/yt/upload/youtube/v3/videos", ({ headers, body }, { social: s }) => {
    if (!s.yt.includes(bearer(headers))) return no("Invalid Credentials", 401);
    if (s.set.ytFail) return no(s.set.ytFail, 403);
    if (!body.snippet?.title || /[<>]/.test(body.snippet.title + body.snippet.description)) return no("The request metadata specifies an invalid video title.");
    const id = `ytvideo-${++s.seq}`;
    s.uploads.push({ id, title: body.snippet.title, description: body.snippet.description, privacy: body.status.privacyStatus, type: String(headers?.["x-upload-content-type"]), total: Number(headers?.["x-upload-content-length"]), got: 0, done: false });
    return { json: {}, headers: { location: `http://${headers?.host}/yt/session/${id}` } };
  }],
  ["PUT", "/yt/session/:id", ({ params, headers, body }, { social: s }) => {
    const u = s.uploads.find((x) => x.id === params.id);
    if (!u) return no("Not found", 404);
    const m = /^bytes (?:(\d+)-(\d+)|\*)\/(\d+)$/.exec(String(headers?.["content-range"]));
    if (!m || Number(m[3]) !== u.total) return no("Invalid Content-Range");
    if (m[1] !== undefined) {
      if (Number(m[1]) !== u.got || (body as Buffer).length !== Number(m[2]) - Number(m[1]) + 1) return no("Failed to parse Content-Range header.");
      u.got = Number(m[2]) + 1;
      if (s.set.ytDrop) { s.set.ytDrop--; return no("Backend Error", 503); }
    }
    if (u.got < u.total) return { status: 308, json: {}, headers: u.got ? { range: `bytes=0-${u.got - 1}` } : {} };
    u.done = true;
    return { id: u.id };
  }],
];

const ttOk = { code: "ok", message: "" };
const ttNo = (code: string, message = "", status = 400) => ({ status, json: { data: {}, error: { code, message } } });
const tiktok: Route<MetaState>[] = [
  ["GET", "/tt/auth", ({ query }, s) => (query.get("client_key") && query.get("scope")?.includes("video.upload") ? back(query.get("redirect_uri"), query.get("state"), s, `tt-code-${++s.social.seq}`) : no("invalid_scope"))],
  ["POST", "/tt/v2/oauth/token/", ({ body }, { social: s }) => {
    if (body.grant_type === "refresh_token" && body.refresh_token !== s.ttRefresh) return { status: 400, json: { error: "invalid_grant", error_description: "Refresh token is invalid or expired." } };
    const access_token = `tt-access-${++s.seq}`;
    s.tt.push(access_token);
    s.ttRefresh = `tt-refresh-${s.seq}`;
    return { access_token, expires_in: 86400, refresh_token: s.ttRefresh, refresh_expires_in: 31536000, open_id: "tt-open-1", scope: "user.info.basic,video.upload", token_type: "Bearer" };
  }],
  ["GET", "/tt/v2/user/info/", ({ headers }, { social: s }) => (s.tt.includes(bearer(headers)) ? { data: { user: { open_id: "tt-open-1", display_name: "noraquill" } }, error: ttOk } : ttNo("access_token_invalid", "The access token is invalid.", 401))],
  ["POST", "/tt/v2/post/publish/inbox/video/init/", async ({ headers, body }, { social: s }) => {
    if (!s.tt.includes(bearer(headers))) return ttNo("access_token_invalid", "The access token is invalid.", 401);
    if (s.set.ttFail) return ttNo(s.set.ttFail, s.set.ttFail, 403);
    const url = body.source_info?.video_url;
    if (body.source_info?.source !== "PULL_FROM_URL" || !(await fetched(url, "video/"))) return ttNo("video_pull_failed");
    const id = `v_inbox_url~${++s.seq}`;
    s.inbox.push({ id, kind: "video", urls: [url], polls: s.set.ttPolls ?? 0 });
    return { data: { publish_id: id }, error: ttOk };
  }],
  ["POST", "/tt/v2/post/publish/creator_info/query/", ({ headers }, { social: s }) => {
    if (!s.tt.includes(bearer(headers))) return ttNo("access_token_invalid", "The access token is invalid.", 401);
    if (s.set.ttNoDirect) return ttNo("scope_not_authorized", "", 401);
    return { data: { creator_username: "noraquill", creator_nickname: "Nora Quill", privacy_level_options: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"], comment_disabled: false, duet_disabled: true, stitch_disabled: false, max_video_post_duration_sec: 600 }, error: ttOk };
  }],
  ["POST", "/tt/v2/post/publish/video/init/", async ({ headers, body }, { social: s }) => {
    if (!s.tt.includes(bearer(headers))) return ttNo("access_token_invalid", "The access token is invalid.", 401);
    if (s.set.ttFail) return ttNo(s.set.ttFail, s.set.ttFail, 403);
    const i = body.post_info;
    if (!i?.privacy_level || typeof i.brand_content_toggle !== "boolean" || typeof i.brand_organic_toggle !== "boolean") return ttNo("invalid_params");
    if (!s.set.ttAudited && i.privacy_level !== "SELF_ONLY") return ttNo("unaudited_client_can_only_post_to_private_accounts", "", 403);
    if (!(await fetched(body.source_info?.video_url, "video/"))) return ttNo("video_pull_failed");
    const id = `v_pub_url~${++s.seq}`;
    s.inbox.push({ id, kind: "video", urls: [body.source_info.video_url], polls: s.set.ttPolls ?? 0, direct: i });
    return { data: { publish_id: id }, error: ttOk };
  }],
  ["POST", "/tt/v2/post/publish/content/init/", async ({ headers, body }, { social: s }) => {
    if (!s.tt.includes(bearer(headers))) return ttNo("access_token_invalid", "The access token is invalid.", 401);
    if (s.set.ttFail) return ttNo(s.set.ttFail, s.set.ttFail, 403);
    if (body.media_type !== "PHOTO" || !["MEDIA_UPLOAD", "DIRECT_POST"].includes(body.post_mode)) return ttNo("invalid_params");
    const direct = body.post_mode === "DIRECT_POST";
    if (direct && !s.set.ttAudited && body.post_info?.privacy_level !== "SELF_ONLY") return ttNo("unaudited_client_can_only_post_to_private_accounts", "", 403);
    const urls = body.source_info?.photo_images as string[];
    for (const u of urls) if (!(await fetched(u, "image/jpeg"))) return ttNo("photo_pull_failed");
    const id = `p_inbox_url~${++s.seq}`;
    s.inbox.push({ id, kind: "photo", urls, title: body.post_info?.title, description: body.post_info?.description, polls: s.set.ttPolls ?? 0, ...(direct ? { direct: body.post_info } : {}) });
    return { data: { publish_id: id }, error: ttOk };
  }],
  ["POST", "/tt/v2/post/publish/status/fetch/", ({ body }, { social: s }) => {
    const i = s.inbox.find((x) => x.id === body.publish_id);
    if (!i) return ttNo("invalid_publish_id");
    if (i.polls > 0) { i.polls--; return { data: { status: "PROCESSING_DOWNLOAD" }, error: ttOk }; }
    if (i.direct) return { type: "application/json", bytes: Buffer.from(`{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[${i.direct.privacy_level === "PUBLIC_TO_EVERYONE" ? "7512345678901234567" : ""}]},"error":{"code":"ok"}}`) };
    return { data: { status: "SEND_TO_USER_INBOX" }, error: ttOk };
  }],
];

export const socialRoutes: Route<MetaState>[] = [
  ...facebook, ...youtube, ...tiktok,
  ["GET", "/__social", (_r, s) => ({ json: s.social })],
];
/** What /__scenario { social } does. */
export function setSocial(s: SocialState, body: Record<string, unknown>) {
  const { ytExpire, ttExpire, ...set } = body;
  if (ytExpire) s.yt = [];
  if (ttExpire) s.tt = [];
  Object.assign(s.set, set);
}
