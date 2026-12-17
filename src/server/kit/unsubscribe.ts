/**
 * Unsubscribing a fan in Kit, after the Undo window. fans.unsubscribe marks the fan in Roadie at once and queues the Kit call
 * (connection.ts `pending`); Undo inside the window just takes it off the queue, so pressing Undo never emails anyone. The
 * Cloud Scheduler job that runs every minute (/api/cron/posts) calls `sweepPending`, and the Email list does when it loads.
 * Safe to run twice: an address already cancelled in Kit is just settled, and an entry that was undone meanwhile is skipped.
 */
import { newRunId, type Ctx } from "../ctx";
import { db, run, type Doc } from "../db";
import { fanId } from "../fans";
import { artistsWithPending, kitFor, queuedUnsubscribes, settleUnsubscribe } from "./connection";

/** How long after Unsubscribe Kit is told: past the Undo toast (8 seconds). The scheduler's minute comes on top. */
export const UNSUBSCRIBE_WINDOW_MS = 15_000;

export type KitUnsubscribe = { kit: "unsubscribed" | "not_in_kit" | "not_connected" | "still_subscribed"; kitNote?: string };

/** Tell Kit now, or say that Kit still has the address. */
export async function unsubscribeInKit(ctx: Ctx, email: string): Promise<KitUnsubscribe> {
  try {
    const kit = await kitFor(ctx.artistId);
    if (!kit) return { kit: "not_connected" };
    const sub = await kit.client.findSubscriber(email);
    if (!sub) return { kit: "not_in_kit" };
    if (sub.state !== "cancelled") await kit.client.unsubscribe(sub.id);
    return { kit: "unsubscribed", kitNote: "Also unsubscribed in Kit. Kit keeps its own record of the address, marked unsubscribed." };
  } catch (e) {
    console.warn(JSON.stringify({ event: "kit.unsubscribeFailed", artistId: ctx.artistId, error: (e as Error).message.slice(0, 200) }));
    return { kit: "still_subscribed", kitNote: `Unsubscribed in Roadie, but Kit couldn't be reached, so Kit still has ${email} and may email them. Roadie tries again every minute.` };
  }
}

const sweepCtx = (artistId: string): Ctx => ({ uid: "system:kit-unsubscribe", role: "member", artistId, via: "app", runId: newRunId() });

/** Carry out one band's due unsubscribes; returns how many Kit now has as unsubscribed, and how many are still waiting or failed. */
export async function sweepPending(artistId: string, now = new Date()): Promise<{ done: number; failed: number }> {
  let done = 0, failed = 0;
  for (const p of await queuedUnsubscribes(artistId)) {
    if (Date.parse(p.due) > now.getTime()) continue;
    const ctx = sweepCtx(artistId);
    const out = await unsubscribeInKit(ctx, p.email);
    const id = fanId(artistId, p.email);
    const fan: Doc | null = await db.get(ctx, "fans", id);
    if (out.kit === "still_subscribed") {
      failed++;
      await settleUnsubscribe(artistId, p.email, out.kitNote);
      if (fan && !fan.deletedAt) await run(ctx, async (w) => { await w.update("fans", id, { kit: { ...(fan.kit ?? {}), error: out.kitNote } }); });
      continue;
    }
    // Someone who was put back while Kit was being told (a resubscribe that cancelled the entry) is left alone.
    if (fan && !fan.deletedAt && fan.unsubscribed && out.kit === "unsubscribed") {
      const at = new Date().toISOString();
      const { error: _gone, ...kept } = (fan.kit ?? {}) as Record<string, unknown>;
      await run(ctx, async (w) => { await w.update("fans", id, { kit: { ...kept, state: "cancelled", by: "roadie", at } }); });
    }
    await settleUnsubscribe(artistId, p.email);
    done++;
  }
  return { done, failed };
}

/** Every band's due unsubscribes (the scheduler's minute). */
export async function sweepAllPending(now = new Date()): Promise<{ bands: number; done: number; failed: number }> {
  const bands = await artistsWithPending();
  let done = 0, failed = 0;
  for (const a of bands) { const r = await sweepPending(a, now).catch(() => ({ done: 0, failed: 1 })); done += r.done; failed += r.failed; }
  return { bands: bands.length, done, failed };
}
