/** The connected accounts a post can go to, their sign-ins, and sending to one of the platforms that aren't Instagram (posts.ts does that one). */
import { freshToken, getConnection } from "../meta/connection";
import { SOCIAL_PLATFORMS, type Platform, type SocialPlatform } from "@/lib/platforms";
import { freshSocial, getSocial } from "./connection";
import type { Job, Sent } from "./common";
import { sendFacebook } from "./facebook";
import { sendYoutube } from "./youtube";
import { sendTiktok } from "./tiktok";

export interface PostAccount { platform: Platform; name: string }

/** What's connected, without asking the platforms whether the sign-in still works. */
export async function accountsOf(artistId: string): Promise<PostAccount[]> {
  const [ig, ...rest] = await Promise.all([getConnection(artistId), ...SOCIAL_PLATFORMS.map((p) => getSocial(artistId, p))]);
  return [
    ...(ig ? [{ platform: "instagram" as const, name: `@${ig.instagram.username}` }] : []),
    ...rest.flatMap((c, i) => (c ? [{ platform: SOCIAL_PLATFORMS[i], name: c.account.name }] : [])),
  ];
}
export const connectedPlatforms = async (artistId: string) => (await accountsOf(artistId)).map((a) => a.platform);

/** A working token for the platform, or an AppError saying it isn't connected or needs signing in again. */
export const signedIn = (artistId: string, p: Platform) => (p === "instagram" ? freshToken(artistId) : freshSocial(artistId, p));

const SEND: Record<SocialPlatform, (job: Job, auth: { id: string; token: string }) => Promise<Sent>> = { facebook: sendFacebook, youtube: sendYoutube, tiktok: sendTiktok };
export const sendSocial = (p: SocialPlatform, job: Job, auth: { id: string; token: string }) => SEND[p](job, auth);
