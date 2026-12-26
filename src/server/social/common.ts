/**
 * What the Facebook, YouTube and TikTok senders share: how they report a refusal or an unfinished upload, and the signed
 * `state` of their sign-ins. The state and the stored tokens (connection.ts) use META_TOKEN_KEY, the server's key for social
 * sign-ins.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { AppError } from "../errors";
import type { PostMedia, TiktokPost } from "@/schema/posts";
import { SOCIAL_PLATFORMS, type SocialPlatform } from "@/lib/platforms";

/** A platform said no: `message` is the whole sentence the post shows. Final, so the scheduler doesn't try again. */
export class PlatformError extends Error {}
/** The platform hadn't finished by the deadline; what to pick up is kept on the post. */
export class StillWorking extends Error {}

export interface Sent { id: string; permalink: string | null; /** A person has to finish it in the app. */ finish?: true }
/** One post going to one platform. */
export interface Job {
  artistId: string; postId: string; title: string; caption: string; media: PostMedia[];
  /** TikTok straight to the profile, with what the person chose (null: they haven't); missing: its inbox. */
  tiktok?: TiktokPost | null;
  /** ms: stop waiting then (StillWorking). */
  deadline: number; pollMs: number;
  /** What an earlier try left to pick up (a video id, a publish id, an upload address), when the post hasn't changed since. */
  resume?: string;
  keep(resume: string): Promise<unknown>;
}

/** A key's env value; "unset" is the placeholder a secret holds until the app on that platform exists. */
export const envValue = (name: string) => { const v = process.env[name]?.trim(); return v && v !== "unset" ? v : undefined; };

export function socialKey(): Buffer {
  const raw = process.env.META_TOKEN_KEY;
  const k = raw ? Buffer.from(raw, "base64") : null;
  if (!k || k.length !== 32) throw new AppError("social_not_configured", "META_TOKEN_KEY must be 32 bytes, base64", 503);
  return k;
}

/** Ask `check` every pollMs until it answers something, or StillWorking at the deadline. */
export async function until<T>(job: Pick<Job, "deadline" | "pollMs">, check: () => Promise<T | null>): Promise<T> {
  for (;;) {
    const r = await check();
    if (r !== null) return r;
    if (Date.now() + job.pollMs > job.deadline) throw new StillWorking();
    await new Promise((ok) => setTimeout(ok, job.pollMs));
  }
}

// ---------- state: who started the sign-in, for which band and platform ----------

export interface SocialState { uid: string; artistId: string; slug: string; platform: SocialPlatform; exp: number; n: string }
const PREFIX = "social";
const mac = (body: string) => createHmac("sha256", socialKey()).update(`social-state.${body}`).digest("base64url");

export function signSocialState(s: Omit<SocialState, "exp" | "n">, ttlMs = 15 * 60_000): string {
  const body = Buffer.from(JSON.stringify({ ...s, exp: Date.now() + ttlMs, n: randomBytes(9).toString("base64url") })).toString("base64url");
  return `${PREFIX}.${body}.${mac(body)}`;
}

/** Whether a callback's state is one of these (the Google and Meta callbacks take their own kinds too). */
export const isSocialState = (state: string | null) => !!state?.startsWith(`${PREFIX}.`);

/** The state's contents, or null when it's tampered with, malformed or expired. */
export function verifySocialState(state: string, now = Date.now()): SocialState | null {
  const [p, body, sig] = state.split(".");
  if (p !== PREFIX || !body || !sig) return null;
  const want = Buffer.from(mac(body)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SocialState;
    return s.exp > now && SOCIAL_PLATFORMS.includes(s.platform) ? s : null;
  } catch { return null; }
}
