/**
 * The band's Facebook Page, on the same Meta app as Instagram but with its own Facebook Login for Business configuration
 * (META_PAGE_CONFIG_ID), one that asks for Pages: pages_show_list, pages_read_engagement and pages_manage_posts. The sign-in
 * gives a token whose Pages come with their own Page tokens, which don't expire when the user token was a long-lived one.
 * Photos: one with its caption, or several uploaded unpublished then attached to one Page post. A vertical video of 3 to 90
 * seconds is a Page Reel, any other an ordinary Page video. Facebook fetches everything from our signed media links.
 */
import { AppError } from "../errors";
import { appUrl } from "@/lib/app-url";
import { isPageReel } from "@/lib/platforms";
import { isVideo } from "@/lib/photos";
import { graphUrl } from "../meta/graph";
import { signMediaUrl } from "../meta/media";
import { envValue, PlatformError, until, type Job, type Sent } from "./common";

const PERMISSIONS = ["pages_show_list", "pages_read_engagement", "pages_manage_posts"];
export const facebookConfigured = () => !!process.env.META_APP_ID && !!process.env.META_APP_SECRET && !!envValue("META_PAGE_CONFIG_ID");
const redirectUri = () => `${appUrl()}/api/meta/callback`;
const uploadUrl = () => (process.env.META_RUPLOAD_URL ?? "https://rupload.facebook.com").replace(/\/$/, "");

async function call<T>(method: "GET" | "POST", path: string, params: Record<string, string | undefined>, publishes = false): Promise<T> {
  const q = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined));
  // No answer to a call that publishes: it may have gone out, so say so rather than try again and post it twice.
  const unsure = () => new PlatformError("Facebook didn't answer, so this may have gone out. Look at the Page before you post it again");
  let res: Response;
  try { res = method === "GET" ? await fetch(`${graphUrl()}${path}?${q}`) : await fetch(`${graphUrl()}${path}`, { method, body: q }); } catch (e) { throw publishes ? unsure() : e; }
  const data = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (res.status >= 500 && !data.error) throw publishes ? unsure() : new Error(`Facebook answered HTTP ${res.status}`);
  if (!res.ok || data.error) throw new PlatformError(`Facebook said: ${data.error?.message ?? `HTTP ${res.status}`}`);
  return data;
}

export function facebookAuthUrl(state: string): string {
  const q = new URLSearchParams({ client_id: process.env.META_APP_ID!, config_id: envValue("META_PAGE_CONFIG_ID")!, redirect_uri: redirectUri(), response_type: "code", override_default_response_type: "true", state });
  return `${process.env.META_DIALOG_URL || "https://www.facebook.com/dialog/oauth"}?${q}`;
}

/** The one Page the person picked, with its own token. */
export async function facebookFinish(code: string): Promise<{ account: { id: string; name: string }; access: string }> {
  const creds = { client_id: process.env.META_APP_ID!, client_secret: process.env.META_APP_SECRET! };
  const got = await call<{ access_token: string }>("GET", "/oauth/access_token", { ...creds, redirect_uri: redirectUri(), code });
  const debug = await call<{ data: { scopes?: string[] } }>("GET", "/debug_token", { input_token: got.access_token, access_token: `${creds.client_id}|${creds.client_secret}` });
  const missing = PERMISSIONS.filter((p) => debug.data.scopes && !debug.data.scopes.includes(p));
  if (missing.length) throw new AppError("social_declined", `Facebook didn't let Roadie post to the Page (${missing.join(", ")}). Press Connect again and leave everything switched on.`, 400);
  // A user token lasts an hour or two, and so would its Page tokens: trade it for a long-lived one first. A system-user token doesn't need it.
  const long = await call<{ access_token: string }>("GET", "/oauth/access_token", { ...creds, grant_type: "fb_exchange_token", fb_exchange_token: got.access_token }).catch(() => got);
  const pages = (await call<{ data: { id: string; name: string; access_token?: string }[] }>("GET", "/me/accounts", { fields: "id,name,access_token", access_token: long.access_token })).data.filter((p) => p.access_token);
  if (!pages.length) throw new AppError("social_no_account", "Facebook didn't give Roadie a Page. Press Connect again and tick the band's Page; you need full control of it.", 400);
  if (pages.length > 1) throw new AppError("social_several_accounts", `Facebook gave Roadie ${pages.length} Pages (${pages.map((p) => p.name).join(", ")}). Press Connect again and tick only the band's.`, 400);
  return { account: { id: pages[0].id, name: pages[0].name }, access: pages[0].access_token! };
}

export const facebookCheck = async (pageId: string, token: string) => { await call("GET", `/${pageId}`, { fields: "name", access_token: token }); };

interface VideoStatus { status?: { video_status?: string; publishing_phase?: { status?: string; publish_status?: string }; processing_phase?: { status?: string; error?: { message?: string } } } }

export async function sendFacebook(job: Job, page: { id: string; token: string }): Promise<Sent> {
  const access_token = page.token;
  const url = (i: number) => signMediaUrl(job.artistId, job.postId, i);
  if (!isVideo(job.media[0].mimeType)) {
    if (job.media.length === 1) {
      const r = await call<{ id: string; post_id?: string }>("POST", `/${page.id}/photos`, { url: url(0), caption: job.caption, alt_text_custom: job.media[0].alt || undefined, access_token }, true);
      const id = r.post_id ?? r.id;
      return { id, permalink: `https://www.facebook.com/${id}` };
    }
    const ids: string[] = [];
    for (const [i, m] of job.media.entries()) {
      ids.push((await call<{ id: string }>("POST", `/${page.id}/photos`, { url: url(i), published: "false", alt_text_custom: m.alt || undefined, access_token })).id);
    }
    const r = await call<{ id: string }>("POST", `/${page.id}/feed`, {
      message: job.caption, ...Object.fromEntries(ids.map((id, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: id })])), access_token,
    }, true);
    return { id: r.id, permalink: `https://www.facebook.com/${r.id}` };
  }

  // Kept once Facebook has been told to publish, so a second try only waits for it and never posts twice.
  let id = job.resume;
  if (!id) {
    if (isPageReel(job.media[0])) {
      const start = await call<{ video_id: string }>("POST", `/${page.id}/video_reels`, { upload_phase: "start", access_token });
      const version = graphUrl().split("/").pop();
      const up = await fetch(`${uploadUrl()}/video-upload/${version}/${start.video_id}`, { method: "POST", headers: { authorization: `OAuth ${page.token}`, file_url: url(0) } });
      const done = (await up.json().catch(() => ({}))) as { success?: boolean; debug_info?: { message?: string }; error?: { message?: string } };
      if (!up.ok || !done.success) throw new PlatformError(`Facebook couldn't take the video: ${done.debug_info?.message ?? done.error?.message ?? `HTTP ${up.status}`}`);
      await call("POST", `/${page.id}/video_reels`, { upload_phase: "finish", video_id: start.video_id, video_state: "PUBLISHED", title: job.title, description: job.caption, access_token }, true);
      id = start.video_id;
    } else {
      id = (await call<{ id: string }>("POST", `/${page.id}/videos`, { file_url: url(0), title: job.title, description: job.caption, access_token }, true)).id;
    }
    await job.keep(id);
  }
  const video = id;
  await until(job, async () => {
    // It has the video by now: a refused status check isn't a refused post, so keep asking.
    const s = (await call<VideoStatus>("GET", `/${video}`, { fields: "status", access_token }).catch(() => ({ status: undefined }) as VideoStatus)).status;
    if (s?.video_status === "error" || s?.video_status === "upload_failed" || s?.video_status === "expired") {
      throw new PlatformError(`Facebook couldn't take the video: ${s.processing_phase?.error?.message ?? s.video_status}`);
    }
    return s?.video_status === "ready" || s?.publishing_phase?.publish_status === "published" ? true : null;
  });
  const link = await call<{ permalink_url?: string }>("GET", `/${video}`, { fields: "permalink_url", access_token }).catch(() => ({ permalink_url: undefined }));
  const permalink = link.permalink_url ? new URL(link.permalink_url, "https://www.facebook.com").toString() : `https://www.facebook.com/${video}`;
  return { id: video, permalink };
}
