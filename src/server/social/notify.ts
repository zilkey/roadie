/**
 * "Notify me" for Instagram: Roadie doesn't post, it emails an admin that the post is ready to finish by hand. Instagram gives apps no way
 * to add a song to photos or a carousel, so the person saves the photos on their phone from the link, picks the song in Instagram and
 * posts. The email goes from the band's booking mailbox, else the sender's own Gmail (like a scheduled post's failure).
 */
import { db } from "../db";
import type { Ctx } from "../ctx";
import { gmailClient } from "../integrations";
import { accountOf } from "../commands/email";
import { roleIn } from "@/schema";
import { appUrl } from "@/lib/app-url";
import { artistPath } from "@/lib/routes";
import { PlatformError } from "./common";

export interface Finisher { uid: string; name: string }

/** The band's admins with an email address: who a post can be handed to. */
export async function finishers(ctx: Ctx): Promise<(Finisher & { email: string })[]> {
  const users = await db.list(ctx, "users", (q) => q.where("artistIds", "array-contains", ctx.artistId));
  return users.filter((u) => !u.deletedAt && u.email && roleIn(u, ctx.artistId) === "admin")
    .map((u) => ({ uid: u.id as string, name: (u.name as string | undefined) || (u.email as string), email: u.email as string }));
}

export async function notifyToFinish(ctx: Ctx, post: { id: string; title?: string; caption?: string }, uid: string): Promise<Finisher> {
  const [who, artist] = await Promise.all([finishers(ctx).then((all) => all.find((f) => f.uid === uid)), db.get(ctx, "artists", ctx.artistId)]);
  if (!who) throw new PlatformError("Instagram: whoever was to finish it isn't an admin of the band any more. Pick someone else");
  const title = post.title ?? "Your post";
  const body = [
    `${title} is ready to go on Instagram.`, "",
    "On your phone, open it in Roadie, save the photos and copy the caption. Then make the post in Instagram, add a song and share it:",
    `${appUrl()}${artistPath(artist!.slug as string, `/posts/${post.id}`)}`,
    ...(post.caption ? ["", "Caption:", "", post.caption] : []),
  ].join("\n");
  try { await gmailClient().send({ account: await accountOf(ctx), to: [who.email], subject: `Ready for Instagram: ${title}`, body }); } catch (e) {
    throw new PlatformError(`Instagram: Roadie couldn't email ${who.name}: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { uid: who.uid, name: who.name };
}
