import { createHmac } from "node:crypto";
import { defineFake, esc, HttpError, runIfMain, type FakeReq, type Route } from "../lib";

/**
 * Kit's API v4, as much of it as Roadie calls. Any key starting "kit_" is accepted; one account with one form. `POST /__fail`
 * {path, status} makes matching calls fail until {} clears it; `POST /__forms` {forms} replaces the forms.
 * `POST /__revoke` {key} makes Kit refuse that key; `POST /__state` {email, state} sets a subscriber's state.
 * `POST /__subscribers` {subscribers: [{email, first_name?, state?, fields?}]} adds people as Kit's own importer would.
 * `POST /__reactivate` {mode} sets what adding a cancelled subscriber to a form does (Kit's docs don't say): "inactive" (default: the form's confirmation email goes out),
 * "active" (a single opt-in form), or "never" (stays cancelled).
 * `POST /__event` {type, email, created?} delivers a signed event to every registered webhook, as Kit would.
 */
interface Sub { id: number; email_address: string; first_name: string | null; state: string; forms: number[]; created_at: string; fields: Record<string, string | null> }
interface State {
  subscribers: Sub[]; forms: { id: number; name: string; archived: boolean }[];
  webhooks: { id: number; name: string; url: string; events: string[]; secret: string }[];
  custom_fields: { id: number; name: string; key: string; label: string }[];
  fail: { path: string; status: number } | null; next: number;
  /** Keys Kit no longer accepts (`POST /__revoke` {key}). */
  revoked: string[];
  reactivate?: "inactive" | "active" | "never";
}

const keyOf = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const field = (id: number, label: string) => ({ id, name: `ck_field_${id}_${keyOf(label)}`, key: keyOf(label), label });
/** A subscriber as Kit returns it: every custom field, null when empty. */
const view = (s: State, { fields, ...x }: Sub) => ({ ...x, fields: Object.fromEntries(s.custom_fields.map((f) => [f.key, fields?.[f.key] ?? null])) });
/** Keys Kit doesn't know are ignored. */
const known = (s: State, fields: Record<string, string | null> | undefined) => Object.fromEntries(Object.entries(fields ?? {}).filter(([k]) => s.custom_fields.some((f) => f.key === k)));

const initial = (): State => ({ subscribers: [], forms: [{ id: 501, name: "Website signup", archived: false }], webhooks: [],
  custom_fields: [[33, "Notes"], [32, "Zip"], [31, "Last name"]].map(([id, label]) => field(Number(id), String(label))), fail: null, next: 1, revoked: [] });

/** Every v4 call: the key (checked by the header being sent, see below) and the injected failure. */
const v4 = (h: (req: FakeReq, s: State) => unknown) => (req: FakeReq, s: State) => {
  if (s.revoked?.includes(String(req.headers?.["x-kit-api-key"] ?? ""))) throw new HttpError(401, "The access token is invalid");
  if (s.fail && req.path.startsWith(s.fail.path)) throw new HttpError(s.fail.status, "Injected failure");
  return h(req, s);
};

const routes: Route<State>[] = [
  ["GET", "/v4/account", v4(() => ({ account: { name: "Fake Kit account" } }))],
  ["GET", "/v4/forms", v4((_r, s) => ({ forms: s.forms }))],
  ["POST", "/v4/subscribers", v4(({ body }, s) => {
    const email = String(body.email_address ?? "").toLowerCase();
    if (!email.includes("@")) throw new HttpError(422, "Email address is invalid");
    let sub = s.subscribers.find((x) => x.email_address === email);
    const created = !sub;
    if (!sub) { sub = { id: s.next++, email_address: email, first_name: body.first_name ?? null, state: body.state ?? "active", forms: [], created_at: new Date().toISOString(), fields: known(s, body.fields) }; s.subscribers.push(sub); }
    else if (body.first_name) sub.first_name = body.first_name;
    return { status: created ? 201 : 200, json: { subscriber: view(s, sub) } };
  })],
  ["GET", "/v4/subscribers", v4(({ query }, s) => {
    const email = String(query.get("email_address") ?? "").toLowerCase();
    const all = s.subscribers.filter((x) => (!email || x.email_address === email) && (query.get("status") === "all" || x.state === (query.get("status") ?? "active")));
    const from = Number(query.get("after") ?? 0), to = from + Number(query.get("per_page") ?? 500);
    return { subscribers: all.slice(from, to).map((x) => view(s, x)), pagination: { has_next_page: to < all.length, end_cursor: String(to) } };
  })],
  ["GET", "/v4/subscribers/:id", v4(({ params }, s) => {
    const sub = s.subscribers.find((x) => x.id === Number(params.id));
    if (!sub) throw new HttpError(404, "Not found");
    return { subscriber: view(s, sub) };
  })],
  ["PUT", "/v4/subscribers/:id", v4(({ params, body }, s) => {
    const sub = s.subscribers.find((x) => x.id === Number(params.id));
    if (!sub) throw new HttpError(404, "Not found");
    const email = String(body.email_address ?? "").toLowerCase();
    if (!email.includes("@")) throw new HttpError(422, "Email address is invalid");
    if (s.subscribers.some((x) => x !== sub && x.email_address === email)) throw new HttpError(422, "Email address has already been taken");
    sub.email_address = email;
    if (body.first_name !== undefined) sub.first_name = body.first_name;
    sub.fields = { ...sub.fields, ...known(s, body.fields) };
    return { subscriber: view(s, sub) };
  })],
  ["GET", "/v4/custom_fields", v4((_r, s) => ({ custom_fields: s.custom_fields }))],
  ["POST", "/v4/custom_fields", v4(({ body }, s) => {
    const label = String(body.label ?? "").trim();
    if (!label) throw new HttpError(422, "Label can't be blank");
    const had = s.custom_fields.find((f) => f.label === label);
    if (had) return { status: 200, json: { custom_field: had } };
    const f = field(100 + s.next++, label);
    s.custom_fields.unshift(f);
    return { status: 201, json: { custom_field: f } };
  })],
  ["POST", "/v4/subscribers/:id/unsubscribe", v4(({ params }, s) => {
    const sub = s.subscribers.find((x) => x.id === Number(params.id));
    if (!sub) throw new HttpError(404, "Not found");
    sub.state = "cancelled";
    return {}; // the real Kit answers 204 with no body
  })],
  ["POST", "/v4/forms/:form/subscribers/:id", v4(({ params }, s) => {
    const sub = s.subscribers.find((x) => x.id === Number(params.id));
    const form = s.forms.find((f) => f.id === Number(params.form));
    if (!sub) throw new HttpError(404, "Not found");
    if (!form) throw new HttpError(422, "Form is archived or deleted");
    if (!sub.forms.includes(form.id)) sub.forms.push(form.id);
    if (sub.state === "cancelled" && (s.reactivate ?? "inactive") !== "never") sub.state = s.reactivate ?? "inactive";
    return { status: 201, json: { subscriber: sub } };
  })],
  ["GET", "/v4/webhook_endpoints", v4((_r, s) => ({ webhook_endpoints: s.webhooks.map(({ secret: _secret, ...w }) => w) }))],
  ["POST", "/v4/webhook_endpoints", v4(({ body }, s) => {
    const id = s.next++;
    const w = { id, name: String(body.name ?? ""), url: String(body.url), events: body.events as string[], secret: `whsec_fake_${id}` };
    s.webhooks.push(w);
    return { status: 201, json: { webhook_endpoint: w } };
  })],
  ["DELETE", "/v4/webhook_endpoints/:id", v4(({ params }, s) => {
    s.webhooks = s.webhooks.filter((w) => w.id !== Number(params.id));
    return {};
  })],
  ["GET", "/__state", (_r, s) => s],
  ["POST", "/__fail", ({ body }, s) => { s.fail = body.path ? { path: body.path, status: Number(body.status ?? 500) } : null; return {}; }],
  ["POST", "/__revoke", ({ body }, s) => { s.revoked = [...(s.revoked ?? []), String(body.key)]; return {}; }],
  ["POST", "/__state", ({ body }, s) => { const sub = s.subscribers.find((x) => x.email_address === String(body.email).toLowerCase()); if (sub) sub.state = String(body.state); return {}; }],
  ["POST", "/__subscribers", ({ body }, s) => {
    for (const x of body.subscribers) s.subscribers.push({ id: s.next++, email_address: x.email, first_name: x.first_name ?? null, state: x.state ?? "active", forms: [], created_at: new Date().toISOString(), fields: x.fields ?? {} });
    return {};
  }],
  ["POST", "/__reactivate", ({ body }, s) => { s.reactivate = body.mode; return {}; }],
  ["POST", "/__forms", ({ body }, s) => { s.forms = body.forms; return {}; }],
  ["POST", "/__event", async ({ body }, s) => {
    const sub = s.subscribers.find((x) => x.email_address === String(body.email).toLowerCase());
    const raw = JSON.stringify({ delivery_id: s.next++, events: [{ id: `evt-${s.next++}`, type: body.type, created: body.created ?? new Date().toISOString(), data: { subscriber: { id: sub?.id ?? 0, email_address: body.email } } }] });
    const t = Math.floor(Date.now() / 1000);
    const statuses = [];
    for (const w of s.webhooks) {
      const res = await fetch(w.url, { method: "POST", body: raw, headers: { "content-type": "application/json", "x-kit-signature": `t=${t},v1=${createHmac("sha256", w.secret).update(`${t}.${raw}`).digest("hex")}` } });
      statuses.push(res.status);
    }
    return { statuses };
  }],
];

export const fakeKit = defineFake<State>({
  name: "fake-kit", defaultPort: 3209, initial, routes,
  page: (s) => `<h3>Subscribers</h3><table><tr><th>Email</th><th>State</th></tr>${s.subscribers.map((x) => `<tr><td>${esc(x.email_address)}</td><td>${esc(x.state)}</td></tr>`).join("")}</table>
<h3>Webhooks</h3><ul>${s.webhooks.map((w) => `<li>${esc(w.url)}</li>`).join("")}</ul>`,
});
runIfMain(import.meta, fakeKit);
