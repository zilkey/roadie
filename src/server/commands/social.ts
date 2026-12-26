/**
 * Connecting the band's Facebook Page, YouTube channel and TikTok (Settings › Integrations), for Posts. Each works like
 * Instagram's (meta.ts): social.connectUrl gives the platform's sign-in with a signed state (this admin, this band, this
 * platform); the platform's callback forwards to the Integrations page, which calls social.finishConnect as the signed-in admin.
 */
import { z } from "zod";
import { defineCommand } from "./types";
import { db } from "../db";
import { AppError } from "../errors";
import type { Ctx } from "../ctx";
import { PLATFORM_LABEL, SOCIAL_PLATFORMS, type SocialPlatform } from "@/lib/platforms";
import { PlatformError, signSocialState, verifySocialState } from "../social/common";
import { facebookAuthUrl, facebookCheck, facebookConfigured, facebookFinish } from "../social/facebook";
import { youtubeAuthUrl, youtubeConfigured, youtubeFinish } from "../social/youtube";
import { tiktokAuthUrl, tiktokCheck, tiktokConfigured, tiktokFinish } from "../social/tiktok";
import { freshSocial, getSocial, removeSocial, saveSocial, type NewSocial, type SocialConnection } from "../social/connection";

const platform = z.enum(SOCIAL_PLATFORMS);
const CONFIGURED: Record<SocialPlatform, () => boolean> = { facebook: facebookConfigured, youtube: youtubeConfigured, tiktok: tiktokConfigured };
const AUTH: Record<SocialPlatform, (state: string) => string> = { facebook: facebookAuthUrl, youtube: youtubeAuthUrl, tiktok: tiktokAuthUrl };
const FINISH: Record<SocialPlatform, (code: string) => Promise<NewSocial>> = { facebook: facebookFinish, youtube: youtubeFinish, tiktok: tiktokFinish };

export interface SocialStatus { platform: SocialPlatform; configured: boolean; connection: SocialConnection | null; /** Why it needs signing in again; null while it works. */ problem: string | null }

async function one(ctx: Ctx, p: SocialPlatform): Promise<SocialStatus> {
  const connection = await getSocial(ctx.artistId, p);
  let problem: string | null = null;
  if (connection) {
    try {
      const a = await freshSocial(ctx.artistId, p); // YouTube: a sign-in that renews is one that works
      if (p === "facebook") await facebookCheck(a.id, a.token);
      if (p === "tiktok") await tiktokCheck(a.token);
    } catch (e) {
      problem = e instanceof AppError ? ((e.data as { reason?: string } | undefined)?.reason ?? e.message) : e instanceof Error ? e.message : String(e);
    }
  }
  return { platform: p, configured: CONFIGURED[p](), connection, problem };
}
const status = async (ctx: Ctx) => ({ accounts: await Promise.all(SOCIAL_PLATFORMS.map((p) => one(ctx, p))) });

const configured = (p: SocialPlatform) => {
  if (!CONFIGURED[p]()) throw new AppError("social_not_configured", `${PLATFORM_LABEL[p]} isn't set up on this server yet (docs/SOCIAL-APPS.md)`, 503);
};

export const socialStatus = defineCommand({
  name: "social.status", roles: ["admin"], input: z.strictObject({}),
  description: "Read-only: for Facebook, YouTube and TikTok, whether each is set up on this server, the band's connected account, and why it needs signing in again if it does.",
  run: (ctx) => status(ctx),
});

export const socialConnectUrl = defineCommand({
  name: "social.connectUrl", roles: ["admin"], input: z.strictObject({ platform }),
  description: "The sign-in address for connecting the band's Facebook Page, YouTube channel or TikTok.",
  async run(ctx, { platform: p }) {
    configured(p);
    const artist = await db.get(ctx, "artists", ctx.artistId);
    if (!artist) throw new AppError("not_found", "Artist not found", 404);
    return { url: AUTH[p](signSocialState({ uid: ctx.uid, artistId: ctx.artistId, slug: artist.slug as string, platform: p })) };
  },
});

export const socialFinishConnect = defineCommand({
  name: "social.finishConnect", roles: ["admin"], input: z.strictObject({ code: z.string().min(1), state: z.string().min(1) }),
  description: "Finish connecting Facebook, YouTube or TikTok with the code it returned. The state must be one this admin started for this band.",
  async run(ctx, { code, state }) {
    const s = verifySocialState(state);
    if (!s || s.uid !== ctx.uid || s.artistId !== ctx.artistId) throw new AppError("invalid_state", "That sign-in link has expired or isn't yours. Press Connect again.", 400);
    configured(s.platform);
    let c: NewSocial;
    try { c = await FINISH[s.platform](code); } catch (e) {
      if (e instanceof PlatformError) throw new AppError("social_error", e.message, 502);
      throw e;
    }
    const user = await db.get(ctx, "users", ctx.uid);
    await saveSocial(ctx.artistId, s.platform, c, { uid: ctx.uid, name: (user?.name as string | undefined) ?? (user?.email as string | undefined) ?? "An admin" });
    return status(ctx);
  },
});

export const socialDisconnect = defineCommand({
  name: "social.disconnect", roles: ["admin"], input: z.strictObject({ platform }),
  description: "Disconnect the band's Facebook Page, YouTube channel or TikTok: forget the account and its sign-in. What's already posted stays.",
  async run(ctx, { platform: p }) { await removeSocial(ctx.artistId, p); return status(ctx); },
});

export const socialCommands = [socialStatus, socialConnectUrl, socialFinishConnect, socialDisconnect];
