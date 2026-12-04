/**
 * Who may release, add photos, or change a site's settings and links from anywhere, chat included: a person who is an admin of
 * this artist. The role on the ctx isn't enough: an MCP key has role "mcp" whoever holds it.
 */
import { db } from "../db";
import type { Ctx } from "../ctx";
import { AppError } from "../errors";
import { roleIn } from "@/schema/users";

export const ADMINS_ONLY = "Only this band's admins can do that on the website.";

export async function isArtistAdmin(ctx: Ctx): Promise<boolean> {
  const u = await db.get(ctx, "users", ctx.uid);
  return !!u && !u.deletedAt && roleIn(u as unknown as Parameters<typeof roleIn>[0], ctx.artistId) === "admin";
}

export async function requireArtistAdmin(ctx: Ctx): Promise<void> {
  if (!(await isArtistAdmin(ctx))) throw new AppError("forbidden", ADMINS_ONLY, 403);
}

/** A release or write coming from a chat rather than the app's own screens. */
export const chatSource = (ctx: Ctx): "claude" | "roadie" | undefined =>
  ctx.via === "assistant" ? "roadie" : ctx.via === "mcp" || ctx.role === "mcp" ? "claude" : undefined;
