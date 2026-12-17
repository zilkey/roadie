/**
 * Putting an unsubscribed fan back on the band's Kit list.
 *
 * Kit's v4 API has no "set state" call: updating a subscriber ignores `state`, and creating one never changes an existing
 * subscriber's state (https://developers.kit.com/api-reference/subscribers/create-a-subscriber). The one route Kit offers is the
 * one a person has: adding the subscriber to a form (POST /v4/forms/{id}/subscribers/{id}). Kit's docs don't say what that does to a
 * cancelled subscriber, so this asks Kit afterwards: the subscriber is only counted as back when Kit now says active or inactive.
 * A form with double opt-in leaves them `inactive` and emails them a link to confirm; they are on the list once they click it.
 * Kit's docs say to resubscribe someone "only with their explicit permission" (unsubscribe-subscriber): the callers decide that.
 */
import type { Ctx } from "../ctx";
import { AppError } from "../errors";
import { appUrl } from "@/lib/app-url";
import { kitFor } from "./connection";

export type ResubscribeOutcome =
  | { kit: "not_connected" }
  | { kit: "active" | "confirm_sent"; kitId: number; state: "active" | "inactive" }
  | { kit: "not_reactivated"; kitId: number }
  /** Kit has them cancelled and `confirmed` wasn't given: nothing was sent. */
  | { kit: "needs_confirm"; kitId: number };

export async function resubscribeInKit(ctx: Ctx, email: string, firstName?: string, confirmed = false): Promise<ResubscribeOutcome> {
  const kit = await kitFor(ctx.artistId);
  if (!kit) return { kit: "not_connected" };
  if (kit.formId === null) throw new AppError("invalid_input", "Choose the Kit form your signups go through (Website › Forms) first: it is how Kit takes someone back.", 400);
  try {
    let sub = await kit.client.findSubscriber(email);
    if (!sub) sub = await kit.client.createSubscriber({ email_address: email, ...(firstName ? { first_name: firstName } : {}), state: "inactive" });
    if (sub.state === "active" || sub.state === "inactive") return { kit: sub.state === "active" ? "active" : "confirm_sent", kitId: sub.id, state: sub.state };
    if (sub.state !== "cancelled") throw new AppError("invalid_input", `Kit has this address as ${sub.state === "bounced" ? "bounced" : "marked as spam"}, so it can't be set back.`, 400);
    // Adding a cancelled subscriber to the form is what makes Kit email them: only once the admin has agreed to that.
    if (!confirmed) return { kit: "needs_confirm", kitId: sub.id };
    await kit.client.addToForm(kit.formId, sub.id, appUrl());
    const now = await kit.client.subscriber(sub.id);
    if (now.state === "active" || now.state === "inactive") return { kit: now.state === "active" ? "active" : "confirm_sent", kitId: sub.id, state: now.state };
    return { kit: "not_reactivated", kitId: sub.id };
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError("kit_unavailable", `Kit didn't answer: ${(e as Error).message}`.slice(0, 300), 502);
  }
}
