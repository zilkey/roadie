/**
 * The artist's email list, which lives in Kit: the Email list page reads and writes it here, live. Roadie keeps no copy, so what
 * Kit shows and what Roadie shows are the same list. Kit's account, its errors and its own names stay behind this file.
 * Kit has no history to undo from; the page undoes an edit by writing the old value back.
 */
import { db, run } from "../db";
import { fanId } from "../fans";
import { resubscribeInKit } from "./resubscribe";
import type { Ctx } from "../ctx";
import { AppError } from "../errors";
import { IntegrationError } from "../integrations/http";
import type { KitState, KitSubscriber } from "../integrations/kit";
import { cancelQueuedUnsubscribe, kitFor, queueUnsubscribe } from "./connection";
import { UNSUBSCRIBE_WINDOW_MS } from "./unsubscribe";

export interface Person {
  id: number; email: string; firstName: string; state: KitState; addedAt: string | null; fields: Record<string, string>;
  /** Who unsubscribed them, when a band member did it in Roadie (read by emailList.get); null for anyone else, who unsubscribed themselves. */
  unsubscribedBy?: { name: string | null; at: string } | null;
}
export interface Column { key: string; label: string }

const person = (s: KitSubscriber): Person => ({
  id: s.id, email: s.email_address, firstName: s.first_name ?? "", state: s.state, addedAt: s.created_at ?? null,
  fields: Object.fromEntries(Object.entries(s.fields ?? {}).flatMap(([k, v]) => (v ? [[k, v]] : []))),
});

/** Run a Kit call, saying what went wrong in words the page can show. */
async function ask<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if (e instanceof AppError) throw e;
    if (!(e instanceof IntegrationError)) throw new AppError("kit_unavailable", "Kit didn't answer. Try again.", 502);
    if (e.status === 401 || e.status === 403) throw new AppError("kit_refused", "Kit didn't accept Roadie's key. Connect Kit again in Website › Forms.", 502);
    if (e.status === 404) throw new AppError("not_found", "Kit doesn't have that person any more. Reload the page.", 404);
    if (e.status === 429) throw new AppError("kit_busy", "Kit is busy. Wait a minute and try again.", 503);
    if (e.status === 422) throw new AppError("invalid_input", /taken/i.test(e.message) ? "Someone else on the list has that address" : /email/i.test(e.message) ? "Kit says that isn't a valid address" : "Kit didn't accept that", 400);
    throw new AppError("kit_unavailable", "Kit isn't working right now. Try again.", 502);
  }
}

async function client(ctx: Ctx) {
  const kit = await kitFor(ctx.artistId);
  if (!kit) throw new AppError("invalid_input", "Kit isn't connected (Website › Forms).", 400);
  return kit.client;
}

/** Everyone in Kit, in any state, and the custom fields in the order they were made; null when Kit isn't connected. */
export async function readList(ctx: Ctx): Promise<{ columns: Column[]; people: Person[] } | null> {
  const kit = await kitFor(ctx.artistId);
  if (!kit) return null;
  return ask(async () => {
    const [fields, subs] = await Promise.all([kit.client.customFields(), kit.client.allSubscribers()]);
    return { columns: fields.sort((a, b) => a.id - b.id).map(({ key, label }) => ({ key, label })), people: subs.map(person) };
  });
}

export interface NewPerson { email: string; firstName?: string; fields?: Record<string, string> }
/**
 * Add someone, subscribed right away with no confirmation email: an admin typed them in because they asked. Someone Kit already
 * has is left exactly as they are (`added` false), so a second entry never overwrites what's there or revives an unsubscribe.
 */
export async function addPerson(ctx: Ctx, p: NewPerson): Promise<{ added: boolean; person: Person }> {
  const kit = await client(ctx);
  return ask(async () => {
    const had = await kit.findSubscriber(p.email);
    if (had) return { added: false, person: person(had) };
    const fields = Object.fromEntries(Object.entries(p.fields ?? {}).filter(([, v]) => v));
    const s = await kit.createSubscriber({ email_address: p.email, ...(p.firstName ? { first_name: p.firstName } : {}), state: "active", ...(Object.keys(fields).length ? { fields } : {}) });
    return { added: true, person: person({ created_at: new Date().toISOString(), ...s }) };
  });
}

export interface PersonPatch { email?: string; firstName?: string; fields?: Record<string, string> }
/** Change what's in `patch` and nothing else; "" clears a name or field. */
export async function updatePerson(ctx: Ctx, id: number, patch: PersonPatch): Promise<Person> {
  const kit = await client(ctx);
  return ask(async () => {
    // Kit wants the address on every update; the page's may be out of date.
    const email = patch.email ?? (await kit.subscriber(id)).email_address;
    const s = await kit.updateSubscriber(id, {
      email_address: email,
      ...(patch.firstName !== undefined ? { first_name: patch.firstName || null } : {}),
      ...(patch.fields ? { fields: Object.fromEntries(Object.entries(patch.fields).map(([k, v]) => [k, v || null])) } : {}),
    });
    const now = person(s);
    // Kit ignores a field it doesn't know instead of refusing it.
    for (const [k, v] of Object.entries(patch.fields ?? {})) if ((now.fields[k] ?? "") !== v) throw new AppError("invalid_input", "Kit didn't save that. Reload the page: its columns may have changed.", 400);
    return now;
  });
}

/**
 * Unsubscribe someone: they read as unsubscribed at once, and Kit is told after the Undo window (unsubscribe.ts), so an Undo never
 * reaches Kit. If they are one of Roadie's fans, the fan is marked as unsubscribed by this person too.
 */
export async function unsubscribePerson(ctx: Ctx, id: number): Promise<{ by: string | null }> {
  const kit = await client(ctx);
  const sub = await ask(() => kit.subscriber(id));
  await queueUnsubscribe(ctx.artistId, sub.email_address, new Date(Date.now() + UNSUBSCRIBE_WINDOW_MS));
  const fid = fanId(ctx.artistId, sub.email_address);
  const fan = await db.get(ctx, "fans", fid);
  if (!fan || fan.deletedAt || fan.unsubscribed) return { by: null };
  const byName = ((await db.get(ctx, "users", ctx.uid))?.name as string | undefined)?.slice(0, 100);
  const at = new Date().toISOString();
  await run(ctx, async (w) => {
    await w.update("fans", fid, { unsubscribed: { at, by: ctx.uid, ...(byName ? { byName } : {}) } });
  });
  return { by: byName ?? ctx.uid };
}

/**
 * Put someone back. Inside the Undo window Kit was never told, so this just cancels the queued unsubscribe. Once Kit has them as
 * unsubscribed it goes through the signup form (resubscribe.ts), which makes Kit email them a link: `confirmEmail` must say the
 * admin agreed to that, for anyone, whether the band or they unsubscribed them.
 */
export async function resubscribePerson(ctx: Ctx, id: number, confirmEmail: boolean): Promise<{ resubscribed: boolean; kit: string; kitNote?: string; person: Person }> {
  const kit = await client(ctx);
  const sub = await ask(() => kit.subscriber(id));
  const fid = fanId(ctx.artistId, sub.email_address);
  const fan = await db.get(ctx, "fans", fid);
  if (await cancelQueuedUnsubscribe(ctx.artistId, sub.email_address)) {
    if (fan && !fan.deletedAt && fan.unsubscribed) await run(ctx, async (w) => { await w.update("fans", fid, { unsubscribed: null }); });
    return { resubscribed: true, kit: "not_told", person: person(sub) };
  }
  if (sub.state === "bounced" || sub.state === "complained") throw new AppError("invalid_input", sub.state === "bounced" ? "Emails to them bounced, so they can't be resubscribed. Check the address with them." : "They marked one of your emails as spam, so they can't be resubscribed. Only they can sign up again.", 400);
  if (sub.state !== "cancelled") return { resubscribed: true, kit: sub.state === "active" ? "active" : "confirm_sent", person: person(sub) };
  if (!confirmEmail) throw new AppError("invalid_input", "Kit has them as unsubscribed, so putting them back means Kit emails them a link to confirm. Send it only once an admin agrees (confirmEmail true).", 400);
  const out = await resubscribeInKit(ctx, sub.email_address, sub.first_name ?? undefined, true);
  if (out.kit === "not_reactivated" || out.kit === "not_connected" || out.kit === "needs_confirm") return { resubscribed: false, kit: "not_reactivated", kitNote: `Kit didn't put ${sub.email_address} back on the list. Resubscribe them in Kit.`, person: person(sub) };
  if (fan && !fan.deletedAt) {
    const at = new Date().toISOString();
    await run(ctx, async (w) => { await w.update("fans", fid, { unsubscribed: null, kit: { state: out.state, id, at } }); });
  }
  return {
    resubscribed: true, kit: out.kit, person: person({ ...sub, state: out.state }),
    ...(out.kit === "confirm_sent" ? { kitNote: `Kit emailed ${sub.email_address} a link to confirm. They're back on the list when they click it.` } : {}),
  };
}

export async function addColumn(ctx: Ctx, label: string): Promise<Column> {
  const kit = await client(ctx);
  const f = await ask(() => kit.createCustomField(label));
  return { key: f.key, label: f.label };
}

/**
 * A fan an admin added in Roadie (fans.add) goes on the Kit list too. The fan is already saved, so this never throws: it records
 * how Kit took it, as a website signup does. Undefined when Kit isn't connected.
 */
export async function putFanOnKitList(ctx: Ctx, fanId: string): Promise<"added" | "already_there" | "failed" | undefined> {
  if (!(await kitFor(ctx.artistId).catch(() => null))) return undefined;
  const fan = await db.get(ctx, "fans", fanId);
  if (!fan) return undefined;
  let out: { added: boolean; person: Person } | null = null, error = "";
  try { out = await addPerson(ctx, { email: fan.email as string, ...(fan.firstName ? { firstName: fan.firstName as string } : {}) }); } catch (e) { error = (e as Error).message.slice(0, 300); }
  await run(ctx, async (w) => {
    const cur = await w.get("fans", fanId);
    if (!cur || cur.deletedAt) return;
    await w.update("fans", fanId, out
      ? { kit: { state: out.person.state, id: out.person.id, at: new Date().toISOString() }, ...(cur.sentAt ? {} : { sentAt: w.now }) }
      : { kit: { ...(cur.kit ?? {}), error } });
  });
  return out ? (out.added ? "added" : "already_there") : "failed";
}
