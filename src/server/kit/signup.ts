/**
 * Send a website signup on to the artist's Kit account. The fan is already saved; this only records how Kit took it: on success
 * `sentAt` (never offered for export again) and Kit's state, on failure `kit.error` (still in the export, and retryable).
 * Never throws: a signup is never lost, or refused, because of Kit.
 */
import { db, run, type Doc } from "../db";
import type { Ctx } from "../ctx";
import { kitFor } from "./connection";

export type KitOutcome = { connected: false } | { connected: true; ok: boolean; confirm: boolean };

export async function sendFanToKit(ctx: Ctx, fanId: string, referrer?: string): Promise<KitOutcome> {
  let confirm = false;
  try {
    const kit = await kitFor(ctx.artistId);
    if (!kit) return { connected: false };
    confirm = kit.formId !== null;
    const fan = await db.get(ctx, "fans", fanId);
    if (!fan || fan.deletedAt) return { connected: true, ok: false, confirm };
    const started = new Date().toISOString();
    const s = await kit.client.createSubscriber({
      email_address: fan.email as string, ...(fan.firstName ? { first_name: fan.firstName as string } : {}), state: confirm ? "inactive" : "active",
    });
    if (kit.formId !== null) await kit.client.addToForm(kit.formId, s.id, referrer || (fan.consent as { page?: string } | undefined)?.page || "https://app.myroadie.online");
    await run(ctx, async (w) => {
      const cur = await w.get("fans", fanId);
      if (!cur || cur.deletedAt) return;
      const had = cur.kit as Doc["kit"];
      // A webhook that arrived while we were talking to Kit knows better than the answer we got.
      const newer = had?.at && had.at > started;
      await w.update("fans", fanId, {
        kit: newer ? { state: had.state, id: had.id ?? s.id, at: had.at } : { state: s.state, id: s.id, at: started },
        ...(cur.sentAt ? {} : { sentAt: w.now }),
      });
    });
    return { connected: true, ok: true, confirm: confirm && s.state !== "active" };
  } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    console.warn(JSON.stringify({ event: "kit.signupFailed", artistId: ctx.artistId, fanId, error }));
    try {
      await run(ctx, async (w) => {
        const cur = await w.get("fans", fanId);
        if (cur && !cur.deletedAt) await w.update("fans", fanId, { kit: { ...(cur.kit ?? {}), error } });
      });
    } catch (again) { console.error(again); }
    return { connected: true, ok: false, confirm };
  }
}
