/**
 * An artist's Kit account at kitConnections/{artistId} (docs/designs/sites/forms-email.md): the API key and the webhook signing
 * secret, both AES-256-GCM encrypted with KIT_TOKEN_KEY, plus the forms Kit had when connected and which one confirms signups.
 * Server only like metaConnections: firestore.rules has no rule for it, so no client reads it, and nothing here returns the key.
 * Written with firebase-admin directly: a secret, not band data, so no history and no undo.
 */
import { Timestamp } from "firebase-admin/firestore";
import { firestore } from "../admin";
import { AppError } from "../errors";
import { sealWith, unsealWith } from "../google/grants";
import { IntegrationError } from "../integrations/http";
import { kitClient } from "../integrations/kit";
import { appUrl } from "@/lib/app-url";

/** The subscriber events Roadie applies to its fans (src/server/kit/webhook.ts). */
export const KIT_EVENTS = ["subscriber.activated", "subscriber.unsubscribed", "subscriber.bounced", "subscriber.complained"] as const;

const ref = (artistId: string) => firestore().doc(`kitConnections/${artistId}`);

function key(): Buffer {
  const raw = process.env.KIT_TOKEN_KEY;
  const k = raw ? Buffer.from(raw, "base64") : null;
  if (!k || k.length !== 32) throw new AppError("kit_not_configured", "KIT_TOKEN_KEY must be 32 bytes, base64", 503);
  return k;
}

interface ConnectionDoc {
  artistId: string;
  apiKey: string;
  account: string;
  forms: { id: number; name: string }[];
  /** The Kit form new signups are added through (it sends the confirmation email); null = none chosen yet, and signups wait in Roadie. */
  formId: number | null;
  webhook: { id: number; secret: string; url: string } | null;
  webhookError: string | null;
  connectedBy: string;
  connectedAt: Date;
  /** The last delivery from Kit that carried this connection's signature, and the last one that didn't. */
  lastDeliveryAt?: Timestamp;
  lastRefusedAt?: Timestamp;
  /** Unsubscribes Roadie has promised Kit but not yet sent, so an Undo inside the window never reaches Kit (src/server/kit/unsubscribe.ts). */
  pending?: PendingUnsubscribe[];
}

export interface PendingUnsubscribe { email: string; /** ISO: when the Undo window ends and Kit is told. */ due: string; /** Why the last try failed. */ error?: string }

/** What callers may see of the connection. */
export interface KitConnection {
  account: string;
  forms: { id: number; name: string }[];
  formId: number | null;
  webhooks: boolean;
  webhookError: string | null;
  /** When Kit last got an update through (ISO), else null: registered is not the same as working. */
  lastDeliveryAt: string | null;
  /** True when the newest delivery was refused (wrong signature): Kit and Roadie no longer share a secret. */
  refusing: boolean;
}

export const webhookUrlOf = (artistId: string) => `${appUrl()}/api/kit-webhooks/${encodeURIComponent(artistId)}`;

async function raw(artistId: string): Promise<ConnectionDoc | null> {
  const d = (await ref(artistId).get()).data() as ConnectionDoc | undefined;
  return d?.apiKey ? d : null;
}
const view = (d: ConnectionDoc): KitConnection => ({
  account: d.account, forms: d.forms, formId: d.formId, webhooks: !!d.webhook, webhookError: d.webhookError,
  lastDeliveryAt: d.lastDeliveryAt?.toDate().toISOString() ?? null,
  refusing: !!d.lastRefusedAt && d.lastRefusedAt.toMillis() > (d.lastDeliveryAt?.toMillis() ?? 0),
});

/** Note a delivery from Kit: accepted (signed with this connection's secret) or refused. Refusals are written at most once a minute. */
export async function noteDelivery(artistId: string, accepted: boolean) {
  try {
    if (accepted) { await ref(artistId).update({ lastDeliveryAt: Timestamp.now() }); return; }
    const d = await raw(artistId);
    if (d && Date.now() - (d.lastRefusedAt?.toMillis() ?? 0) > 60_000) await ref(artistId).update({ lastRefusedAt: Timestamp.now() });
  } catch (e) { console.warn(JSON.stringify({ event: "kit.deliveryNotNoted", artistId, error: (e as Error).message.slice(0, 200) })); }
}

export async function getKit(artistId: string): Promise<KitConnection | null> {
  const d = await raw(artistId);
  return d ? view(d) : null;
}

/** For the code that calls Kit: a client on the artist's own key, and the form signups go through. */
export async function kitFor(artistId: string) {
  const d = await raw(artistId);
  return d ? { client: kitClient(unsealWith(key(), d.apiKey)), formId: d.formId } : null;
}

export async function webhookSecretOf(artistId: string): Promise<string | null> {
  const d = await raw(artistId);
  return d?.webhook ? unsealWith(key(), d.webhook.secret) : null;
}

async function dropWebhook(d: ConnectionDoc) {
  if (!d.webhook) return;
  try { await kitClient(unsealWith(key(), d.apiKey)).deleteWebhook(d.webhook.id); } catch (e) {
    console.warn(JSON.stringify({ event: "kit.webhookNotRemoved", artistId: d.artistId, error: (e as Error).message.slice(0, 200) }));
  }
}

/**
 * Check the key with Kit, register the webhooks and keep both. Connecting again replaces the connection (and its webhook).
 * With one form in the account, signups go through that form; with several, the previous choice is kept, else an admin picks
 * (until then signups wait in Roadie: sendFanToKit).
 */
export async function connectKit(artistId: string, apiKey: string, uid: string): Promise<KitConnection> {
  const k = key();
  const client = kitClient(apiKey);
  let account: string, forms: { id: number; name: string }[];
  try {
    account = (await client.account()).name;
    forms = (await client.forms()).map((f) => ({ id: f.id, name: f.name }));
  } catch (e) {
    if (e instanceof IntegrationError && e.status === 401) throw new AppError("invalid_input", "Kit didn't accept that key. Copy a v4 API key from Kit: Settings › Developer.", 400);
    throw new AppError("kit_unavailable", `Kit didn't answer: ${(e as Error).message}`.slice(0, 300), 502);
  }
  const before = await raw(artistId);
  const formId = before && forms.some((f) => f.id === before.formId) ? before.formId : forms.length === 1 ? forms[0].id : null;

  const url = webhookUrlOf(artistId);
  let webhook: ConnectionDoc["webhook"] = null, webhookError: string | null = null;
  try {
    if (before) await dropWebhook(before);
    // An endpoint left from an earlier connection would post events signed with a secret Roadie no longer has. That includes the
    // one just dropped, when the old key was revoked and the drop above was refused.
    for (const w of await client.webhooks()) if (w.url === url) await client.deleteWebhook(w.id);
    const made = await client.createWebhook({ name: "Roadie", url, events: KIT_EVENTS });
    webhook = { id: made.id, secret: sealWith(k, made.secret), url };
  } catch (e) {
    webhookError = (e as Error).message.slice(0, 300);
    console.warn(JSON.stringify({ event: "kit.webhookNotAdded", artistId, error: webhookError }));
  }
  const doc: ConnectionDoc = { artistId, apiKey: sealWith(k, apiKey), account, forms, formId, webhook, webhookError, connectedBy: uid, connectedAt: new Date() };
  await ref(artistId).set(doc);
  return view(doc);
}

export async function setKitForm(artistId: string, formId: number): Promise<KitConnection> {
  const d = await raw(artistId);
  if (!d) throw new AppError("not_found", "Kit isn't connected", 404);
  if (!d.forms.some((f) => f.id === formId)) throw new AppError("invalid_input", "Kit has no such form. Connect again to reload the forms.", 400);
  await ref(artistId).update({ formId });
  return view({ ...d, formId });
}

/** Remove the webhooks from Kit (best effort) and forget the key. */
export async function disconnectKit(artistId: string): Promise<void> {
  const d = await raw(artistId);
  if (d) await dropWebhook(d);
  await ref(artistId).delete();
}

// ---------- unsubscribes waiting out their Undo window ----------

const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Promise Kit an unsubscribe at `due`. A second call for the same address replaces the first. */
export async function queueUnsubscribe(artistId: string, email: string, due: Date): Promise<void> {
  await firestore().runTransaction(async (tx) => {
    const d = (await tx.get(ref(artistId))).data() as ConnectionDoc | undefined;
    if (!d?.apiKey) return;
    tx.update(ref(artistId), { pending: [...(d.pending ?? []).filter((p) => !sameEmail(p.email, email)), { email: email.trim().toLowerCase(), due: due.toISOString() }] });
  });
}

/** Take an address off the queue: true when it was still waiting (Kit never heard of it), false when it wasn't queued (Kit may already have been told). */
export async function cancelQueuedUnsubscribe(artistId: string, email: string): Promise<boolean> {
  return firestore().runTransaction(async (tx) => {
    const d = (await tx.get(ref(artistId))).data() as ConnectionDoc | undefined;
    const rest = (d?.pending ?? []).filter((p) => !sameEmail(p.email, email));
    if (!d || rest.length === (d.pending ?? []).length) return false;
    tx.update(ref(artistId), { pending: rest });
    return true;
  });
}

/** Whether an address is queued and not yet due (an Undo still catches it). */
export async function queuedUnsubscribes(artistId: string): Promise<PendingUnsubscribe[]> {
  return ((await ref(artistId).get()).data() as ConnectionDoc | undefined)?.pending ?? [];
}

/** Record how a try went: done (leaves the queue) or failed (stays, with why). Another call that already cancelled it is left alone. */
export async function settleUnsubscribe(artistId: string, email: string, error?: string): Promise<void> {
  await firestore().runTransaction(async (tx) => {
    const d = (await tx.get(ref(artistId))).data() as ConnectionDoc | undefined;
    if (!d?.pending?.some((p) => sameEmail(p.email, email))) return;
    tx.update(ref(artistId), { pending: d.pending.flatMap((p) => (!sameEmail(p.email, email) ? [p] : error ? [{ ...p, error }] : [])) });
  });
}

/** The artists that have unsubscribes waiting. */
export async function artistsWithPending(): Promise<string[]> {
  const all = await firestore().collection("kitConnections").get();
  return all.docs.filter((d) => ((d.data() as ConnectionDoc).pending?.length ?? 0) > 0).map((d) => d.id);
}
