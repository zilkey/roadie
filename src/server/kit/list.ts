/**
 * The artist's email list, which lives in Kit: the Email list page reads and writes it here, live. Roadie keeps no copy, so what
 * Kit shows and what Roadie shows are the same list. Kit's account, its errors and its own names stay behind this file.
 * Kit has no history to undo from; the page undoes an edit by writing the old value back.
 */
import { db, run } from "../db";
import type { Ctx } from "../ctx";
import { AppError } from "../errors";
import { IntegrationError } from "../integrations/http";
import type { KitState, KitSubscriber } from "../integrations/kit";
import { kitFor } from "./connection";

export interface Person { id: number; email: string; firstName: string; state: KitState; addedAt: string | null; fields: Record<string, string> }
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

export async function unsubscribePerson(ctx: Ctx, id: number): Promise<void> {
  const kit = await client(ctx);
  await ask(() => kit.unsubscribe(id));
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
