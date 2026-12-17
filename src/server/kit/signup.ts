/**
 * Send a website signup on to the artist's Kit account. The fan is already saved; this only records how Kit took it: on success
 * `sentAt` (never offered for export again) and Kit's state, on failure `kit.error` (still in the export, and retryable).
 * Never throws: a signup is never lost, or refused, because of Kit.
 *
 * A public signup is only ever added through a Kit form, as `inactive`, so Kit emails the form's confirmation link and nobody
 * lands on the list because a stranger typed their address. With no form chosen nothing is sent to Kit: the fan waits.
 */
import { db, run, type Doc } from "../db";
import type { Ctx } from "../ctx";
import { appUrl } from "@/lib/app-url";
import { kitFor } from "./connection";

/** Who a website signup is written by (the fan's createdBy). */
export const PUBLIC_SITE = "public:site";

export type KitOutcome = { connected: false } | { connected: true; ok: boolean };

export const NO_FORM = "No Kit form is chosen, so this signup hasn't gone to Kit. Choose one in Website › Forms, then press Put them on the list on the Email list page.";
/** Kit never changes an existing subscriber's state from a signup: someone who unsubscribed, bounced or complained stays that way. */
const REFUSED: Record<string, string> = {
  cancelled: "Kit has this address as unsubscribed and didn't add it again. To resubscribe them, do it in Kit.",
  bounced: "Kit has this address as bounced, so it won't email it. Check the address with them.",
  complained: "Kit has this address as having marked an email as spam, so it won't email it.",
};

/** Someone who should be in Kit and isn't: Kit said no, the try never finished, or they signed up before Kit was connected (so there is no state, error or sentAt). */
export const needsKit = (f: Doc) => !f.deletedAt && !f.unsubscribed && (!!f.kit?.error || (!f.sentAt && !f.kit?.state));

export async function sendFanToKit(ctx: Ctx, fanId: string, referrer?: string): Promise<KitOutcome> {
  try {
    const kit = await kitFor(ctx.artistId);
    if (!kit) return { connected: false };
    const fan = await db.get(ctx, "fans", fanId);
    if (!fan || fan.deletedAt) return { connected: true, ok: false };
    if (kit.formId === null) throw new Error(NO_FORM);
    const started = new Date().toISOString();
    // The zip they typed goes along when the band's Kit has a Zip field.
    const zip = fan.zip && (await kit.client.customFields()).some((f) => f.key === "zip") ? { fields: { zip: fan.zip as string } } : {};
    const s = await kit.client.createSubscriber({ email_address: fan.email as string, ...(fan.firstName ? { first_name: fan.firstName as string } : {}), state: "inactive", ...zip });
    const refused = REFUSED[s.state];
    if (!refused) await kit.client.addToForm(kit.formId, s.id, referrer || (fan.consent as { page?: string } | undefined)?.page || appUrl());
    await run(ctx, async (w) => {
      const cur = await w.get("fans", fanId);
      if (!cur || cur.deletedAt) return;
      const had = cur.kit as Doc["kit"];
      // A webhook that arrived while we were talking to Kit knows better than the answer we got.
      const newer = had?.at && had.at > started;
      await w.update("fans", fanId, {
        kit: newer ? { state: had.state, id: had.id ?? s.id, at: had.at } : { state: s.state, id: s.id, at: started, ...(refused ? { error: refused } : {}) },
        // Kit has the address either way, so it is never offered for export.
        ...(cur.sentAt ? {} : { sentAt: w.now }),
      });
    });
    return { connected: true, ok: !refused };
  } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    console.warn(JSON.stringify({ event: "kit.signupFailed", artistId: ctx.artistId, fanId, error }));
    try {
      await run(ctx, async (w) => {
        const cur = await w.get("fans", fanId);
        if (cur && !cur.deletedAt) await w.update("fans", fanId, { kit: { ...(cur.kit ?? {}), error } });
      });
    } catch (again) { console.error(again); }
    return { connected: true, ok: false };
  }
}
