/**
 * Kit's webhooks for one artist (docs/designs/sites/forms-email.md). Each artist's endpoint has its own signing secret, so only
 * that artist's Kit account can post to it: `X-Kit-Signature: t=<unix>,v1=<hex>`, HMAC-SHA256 of "<t>.<raw body>". An event
 * changes the matching fan's Kit state and nothing else; an address that isn't a fan is ignored. Applying twice changes nothing,
 * and an event older than what the fan already has is skipped, so Kit's retries and ordering don't matter.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { db, run } from "../db";
import { newRunId, type Ctx } from "../ctx";
import { fanId } from "../fans";
import type { KitState } from "../integrations/kit";
import { noteDelivery, webhookSecretOf } from "./connection";

const TOLERANCE_S = 300;
const STATES: Record<string, KitState> = {
  "subscriber.activated": "active", "subscriber.unsubscribed": "cancelled", "subscriber.bounced": "bounced", "subscriber.complained": "complained",
};

export const signKit = (secret: string, t: number, body: string) => createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");

export function validSignature(secret: string, header: string | null, body: string, now = Date.now()): boolean {
  const parts = (header ?? "").split(",").map((p) => p.trim().split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > TOLERANCE_S) return false;
  const want = Buffer.from(signKit(secret, t, body));
  // Two v1 entries while Kit rotates a secret: either will do.
  return parts.some(([k, v]) => { const got = Buffer.from(v ?? ""); return k === "v1" && got.length === want.length && timingSafeEqual(got, want); });
}

interface KitEvent { type?: string; created?: string; data?: { subscriber?: { id?: number; email_address?: string } } }

async function apply(ctx: Ctx, e: KitEvent): Promise<boolean> {
  const state = STATES[e.type ?? ""];
  const email = e.data?.subscriber?.email_address;
  if (!state || typeof email !== "string") return false;
  const id = fanId(ctx.artistId, email);
  const fan = await db.get(ctx, "fans", id);
  if (!fan || fan.deletedAt) return false;
  const stamp = Date.parse(e.created ?? "");
  const at = new Date(Number.isFinite(stamp) ? stamp : Date.now()).toISOString();
  return run(ctx, async (w) => {
    const cur = await w.get("fans", id);
    if (!cur || cur.deletedAt) return false;
    const had = cur.kit as { state?: string; at?: string; id?: number; error?: string } | undefined;
    if (had?.at && had.at > at) return false;
    if (had?.at === at && had.state === state && !had.error) return false;
    const kitId = e.data?.subscriber?.id ?? had?.id;
    // Active again (they confirmed, or someone put them back in Kit): a Roadie unsubscribe no longer stands.
    await w.update("fans", id, { kit: { state, at, ...(kitId ? { id: kitId } : {}), ...(state === "cancelled" && (had as { by?: string } | undefined)?.by ? { by: "roadie" } : {}) }, ...(state === "active" && cur.unsubscribed ? { unsubscribed: null } : {}), ...(cur.sentAt ? {} : { sentAt: w.now }) });
    return true;
  });
}

/** 404: this artist has no webhooks. 401: not signed with their secret. 200 with how many fans changed otherwise. */
export async function receive(artistId: string, signature: string | null, body: string): Promise<{ status: number; changed: number }> {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(artistId)) return { status: 404, changed: 0 };
  const secret = await webhookSecretOf(artistId);
  if (!secret) return { status: 404, changed: 0 };
  if (!validSignature(secret, signature, body)) { await noteDelivery(artistId, false); return { status: 401, changed: 0 }; }
  await noteDelivery(artistId, true);
  let events: KitEvent[];
  try {
    const parsed = JSON.parse(body) as { events?: unknown };
    if (!Array.isArray(parsed.events)) return { status: 400, changed: 0 };
    events = parsed.events as KitEvent[];
  } catch { return { status: 400, changed: 0 }; }
  const ctx: Ctx = { uid: "public:kit", role: "member", artistId, via: "app", runId: newRunId() };
  let changed = 0;
  for (const e of events.slice(0, 100)) if (await apply(ctx, e)) changed++;
  return { status: 200, changed };
}
