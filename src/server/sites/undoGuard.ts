/**
 * A chat's history.undoRun can't be a way round the website's rules (docs/designs/sites/mcp-site-editing.md): undoing a run
 * may not change a locked part of site.json, and undoing settings, photos, the script or links takes an admin, like making the change.
 */
import { db } from "../db";
import type { Ctx } from "../ctx";
import { AppError } from "../errors";
import { historyOfRun } from "../undo";
import { requireArtistAdmin } from "./admin";
import { lockedPart } from "./config";
import { pageIdOf, readSite } from "./store";

export async function assertChatMayUndoSite(ctx: Ctx, runId: string): Promise<void> {
  if (ctx.via === "app" && ctx.role !== "mcp") return;
  if (!(await readSite(ctx.artistId))) return;
  const configId = pageIdOf("site.json");
  const pages = `sites/${ctx.artistId}/sitePages`;
  let needsAdmin = false;
  for (const e of await historyOfRun(runId)) {
    if (e.artistId && e.artistId !== ctx.artistId) continue;
    const kind = e.entity?.kind as string, id = e.entity?.id as string;
    const diff = (e.diff ?? {}) as Record<string, { before?: unknown; after?: unknown }>;
    // The fan list and merch switches reach the live site (its signup form): only the Settings page changes them.
    if (kind === "artists" && diff.features) throw new AppError("forbidden", "That run changed the band's features, which a chat can't change on a band with a website. Undo it on the Settings or History page in the app.", 403);
    if (kind === "artists" && diff.links) {
      // In Roadie a link change takes a Yes card, so putting one back takes the person's own tap too.
      if (ctx.via === "assistant") throw new AppError("forbidden", "That changed the band's links. Tap Undo on that line, or ask me to set the link you want.", 403);
      needsAdmin = true;
    }
    // History names a subcollection by its whole path.
    if (kind !== pages) continue;
    const doc = await db.get(ctx, pages, id);
    if (doc?.kind === "image" || doc?.kind === "script") needsAdmin = true;
    if (id !== configId) continue;
    needsAdmin = true;
    // An edit says what the body was; a create, removal or restore swaps the whole file in or out.
    const [a, b] = diff.body && e.op === "update" ? [diff.body.before, diff.body.after] : [doc?.body, undefined];
    if (lockedPart(a as string | undefined) !== lockedPart(b as string | undefined)) {
      throw new AppError("forbidden", "That run changed the website's domain, signup form or redirects, which only a person can change. Undo it in the app.", 403);
    }
  }
  if (needsAdmin) await requireArtistAdmin(ctx);
}
