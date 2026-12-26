/**
 * The band's YouTube channel. It uses Roadie's Google OAuth client (the one behind Settings › Google) but its own sign-in, since
 * the channel often belongs to another Google account: youtube.upload to post, youtube.readonly to name the channel. The
 * video is copied from Drive to YouTube in pieces (a resumable upload), so a long one carries on at the next try. YouTube makes
 * a square or vertical video of up to 3 minutes a Short by itself.
 */
import { AppError } from "../errors";
import { appUrl } from "@/lib/app-url";
import { YT_TITLE_MAX } from "@/lib/platforms";
import { driveClient } from "../integrations";
import { sealWith, unsealWith } from "../google/grants";
import { PlatformError, socialKey, StillWorking, type Job, type Sent } from "./common";

const SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"];
const clientId = () => process.env.YOUTUBE_CLIENT_ID || process.env.GOOGLE_OAUTH_CLIENT_ID;
const clientSecret = () => process.env.YOUTUBE_CLIENT_SECRET || process.env.GOOGLE_OAUTH_CLIENT_SECRET;
export const youtubeConfigured = () => !!clientId() && !!clientSecret();
const redirectUri = () => `${appUrl()}/api/google/callback`;
const api = () => (process.env.YOUTUBE_API_URL ?? "https://www.googleapis.com").replace(/\/$/, "");

/** Pieces of 16 MiB (YouTube wants multiples of 256 KiB). */
export const youtubeChunk = { bytes: 16 * 1024 * 1024 };

export function youtubeAuthUrl(state: string): string {
  const q = new URLSearchParams({ client_id: clientId()!, redirect_uri: redirectUri(), response_type: "code", scope: SCOPES.join(" "), access_type: "offline", prompt: "consent select_account", state });
  return `${process.env.YOUTUBE_AUTH_URL ?? "https://accounts.google.com/o/oauth2/v2/auth"}?${q}`;
}

interface Tokens { access_token: string; expires_in: number; refresh_token?: string; scope?: string }
async function tokens(params: Record<string, string>): Promise<Tokens> {
  const res = await fetch(process.env.YOUTUBE_TOKEN_URL ?? "https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ client_id: clientId()!, client_secret: clientSecret()!, ...params }) });
  const data = (await res.json().catch(() => ({}))) as Tokens & { error?: string; error_description?: string };
  if (res.status >= 500) throw new Error(`Google answered HTTP ${res.status}`);
  if (!res.ok) throw new PlatformError(`Google said: ${data.error_description ?? data.error ?? `HTTP ${res.status}`}`);
  return data;
}
export const youtubeRefresh = async (refresh: string) => { const t = await tokens({ grant_type: "refresh_token", refresh_token: refresh }); return { access: t.access_token, expiresIn: t.expires_in }; };

const refusal = async (res: Response) => {
  const e = ((await res.json().catch(() => ({}))) as { error?: { message?: string } }).error;
  return new PlatformError(`YouTube said: ${(e?.message ?? `HTTP ${res.status}`).replace(/<[^>]+>/g, "")}`);
};

export async function youtubeFinish(code: string): Promise<{ account: { id: string; name: string }; access: string; refresh: string; expiresIn: number }> {
  const t = await tokens({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });
  if (t.scope && SCOPES.some((s) => !t.scope!.split(" ").includes(s))) throw new AppError("social_declined", "Google didn't let Roadie post to YouTube. Press Connect again and leave both boxes ticked.", 400);
  if (!t.refresh_token) throw new AppError("social_declined", "Google didn't send a lasting sign-in. Remove Roadie at myaccount.google.com/connections and connect again.", 400);
  const res = await fetch(`${api()}/youtube/v3/channels?part=snippet&mine=true`, { headers: { authorization: `Bearer ${t.access_token}` } });
  if (!res.ok) throw await refusal(res);
  const ch = ((await res.json()) as { items?: { id: string; snippet: { title: string } }[] }).items?.[0];
  if (!ch) throw new AppError("social_no_account", "That Google account has no YouTube channel. Press Connect again and pick the account or channel the band posts from.", 400);
  return { account: { id: ch.id, name: ch.snippet.title }, access: t.access_token, refresh: t.refresh_token, expiresIn: t.expires_in };
}

/** YouTube refuses < and > in titles and descriptions. */
const plain = (s: string) => s.replace(/</g, "‹").replace(/>/g, "›");

export async function sendYoutube(job: Job, auth: { token: string }): Promise<Sent> {
  const m = job.media[0], drive = driveClient({ artistId: job.artistId });
  const total = m.bytes ?? (await drive.get(m.driveFileId)).size;
  if (!total) throw new PlatformError("YouTube needs the video's size, and Drive doesn't say it yet. Try again in a few minutes.");
  const sent = (v: { id: string }): Sent => ({ id: v.id, permalink: `https://www.youtube.com/watch?v=${v.id}` });

  // The upload's own address: whoever has it can add to this video, so it's kept encrypted.
  let session = job.resume ? unsealWith(socialKey(), job.resume) : undefined;
  let at = 0;
  if (session) {
    const res = await fetch(session, { method: "PUT", headers: { "content-range": `bytes */${total}` } });
    if (res.ok) return sent((await res.json()) as { id: string });
    if (res.status === 308) at = next(res);
    else if (res.status === 404 || res.status === 410) session = undefined; // expired: start over, nothing was made
    else if (res.status >= 500) throw new StillWorking();
    else throw await refusal(res);
  }
  if (!session) {
    at = 0;
    const res = await fetch(`${api()}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
      method: "POST",
      headers: { authorization: `Bearer ${auth.token}`, "content-type": "application/json; charset=UTF-8", "x-upload-content-length": String(total), "x-upload-content-type": m.mimeType },
      body: JSON.stringify({
        snippet: { title: plain(job.title).slice(0, YT_TITLE_MAX), description: plain(job.caption), categoryId: "10" /* Music */ },
        status: { privacyStatus: "public", selfDeclaredMadeForKids: false },
      }),
    });
    if (res.status >= 500) throw new Error(`YouTube answered HTTP ${res.status}`);
    session = res.headers.get("location") ?? undefined;
    if (!res.ok || !session) throw await refusal(res);
    await job.keep(sealWith(socialKey(), session));
  }
  for (;;) {
    const end = Math.min(at + youtubeChunk.bytes, total) - 1;
    const from = await drive.download(m.driveFileId, `bytes=${at}-${end}`);
    const got = new Uint8Array(await from.arrayBuffer());
    const piece = from.status === 206 ? got : got.slice(at, end + 1); // a server that ignores Range sends the whole file
    if (piece.byteLength !== end - at + 1) throw new PlatformError("The video changed in Drive while it was going to YouTube. Take it out, add it again and post it again.");
    const res = await fetch(session, { method: "PUT", headers: { "content-type": m.mimeType, "content-range": `bytes ${at}-${end}/${total}` }, body: piece });
    if (res.ok) return sent((await res.json()) as { id: string });
    if (res.status >= 500) throw new StillWorking(); // the next try asks YouTube how much it has
    if (res.status !== 308) throw await refusal(res);
    at = next(res);
    if (Date.now() > job.deadline) throw new StillWorking();
  }
}
/** The first byte YouTube doesn't have yet, from a 308's Range header. */
const next = (res: Response) => { const m = /(\d+)$/.exec(res.headers.get("range") ?? ""); return m ? Number(m[1]) + 1 : 0; };
