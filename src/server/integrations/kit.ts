/**
 * Kit's API v4 (https://developers.kit.com), with one artist's API key (src/server/kit/connection.ts). KIT_BASE_URL names another
 * server (fakes/fake-kit in dev and e2e); a process on the emulators never reaches the real Kit.
 */
import { IntegrationError } from "./http";

export type KitState = "inactive" | "active" | "cancelled" | "bounced" | "complained";
export interface KitSubscriber { id: number; email_address: string; first_name: string | null; state: KitState }
export interface KitForm { id: number; name: string; archived?: boolean }

const TIMEOUT_MS = 8_000;
const baseUrl = () => process.env.KIT_BASE_URL || (process.env.FIRESTORE_EMULATOR_HOST ? "http://127.0.0.1:3209" : "https://api.kit.com");

export function kitClient(apiKey: string) {
  const base = baseUrl().replace(/\/$/, "");
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${base}/v4${path}`, {
      method,
      headers: { "x-kit-api-key": apiKey, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    // Kit's 429 is plain text ("Retry later"), not JSON.
    let data: { errors?: string[] } | undefined;
    try { data = text ? JSON.parse(text) : undefined; } catch { data = undefined; }
    if (!res.ok) throw new IntegrationError("kit", res.status, (data?.errors?.join("; ") || text.slice(0, 200) || res.statusText).slice(0, 200));
    return data as T;
  }
  return {
    account: () => call<{ account: { name: string } }>("GET", "/account").then((r) => r.account),
    forms: () => call<{ forms: KitForm[] }>("GET", "/forms").then((r) => r.forms.filter((f) => !f.archived)),
    /** An upsert: an address Kit already has keeps its state. */
    createSubscriber: (s: { email_address: string; first_name?: string; state: "active" | "inactive" }) =>
      call<{ subscriber: KitSubscriber }>("POST", "/subscribers", s).then((r) => r.subscriber),
    /** For an `inactive` subscriber, a double opt-in form sends its confirmation email. */
    addToForm: (formId: number, subscriberId: number, referrer: string) => call("POST", `/forms/${formId}/subscribers/${subscriberId}`, { referrer }),
    webhooks: () => call<{ webhook_endpoints: { id: number; url: string }[] }>("GET", "/webhook_endpoints").then((r) => r.webhook_endpoints),
    /** The signing secret is returned here and never again. */
    createWebhook: (w: { name: string; url: string; events: readonly string[] }) =>
      call<{ webhook_endpoint: { id: number; secret: string } }>("POST", "/webhook_endpoints", w).then((r) => r.webhook_endpoint),
    /** Already gone is fine. */
    deleteWebhook: (id: number) => call("DELETE", `/webhook_endpoints/${id}`).catch((e) => { if (!(e instanceof IntegrationError && e.status === 404)) throw e; }),
    /** In any state, or null when Kit has no such address. */
    findSubscriber: (email: string) => call<{ subscribers: KitSubscriber[] }>("GET", `/subscribers?status=all&email_address=${encodeURIComponent(email)}`).then((r) => r.subscribers[0] ?? null),
    /** Kit keeps the record, as `cancelled`: it has no delete. */
    unsubscribe: (id: number) => call("POST", `/subscribers/${id}/unsubscribe`, {}),
  };
}
