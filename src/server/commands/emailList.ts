/** The Email list page (admins, person only): the artist's Kit list, live. See src/server/kit/list.ts. */
import { z } from "zod";
import { defineCommand } from "./types";
import { fanId, loadAllFans, loadFans, requireFanAdmin } from "../fans";
import { queuedUnsubscribes } from "../kit/connection";
import { sweepPending } from "../kit/unsubscribe";
import { needsKit } from "../kit/signup";
import { addColumn, addPerson, readList, resubscribePerson, unsubscribePerson, updatePerson } from "../kit/list";

const PERSON = ["admin"] as const;
const email = z.string().trim().toLowerCase().max(254).pipe(z.string().email("Enter a valid email address"));
const firstName = z.string().trim().max(100);
const fields = z.record(z.string().min(1).max(200), z.string().trim().max(2000));
/** Kit has them and won't take them back: they're on the list, with that status. */
const IN_KIT = ["cancelled", "bounced", "complained"];
const id = z.number().int().positive();

export const emailListGet = defineCommand({
  name: "emailList.get", roles: [...PERSON], input: z.strictObject({}),
  description: "Everyone on the band's email list in Kit, with its custom fields (admins, person only). {connected: false} without Kit. waiting: people in Roadie's fan list who aren't in Kit yet.",
  async run(ctx) {
    await requireFanAdmin(ctx);
    // Unsubscribes whose Undo window has passed are told to Kit now, so the list below is current (the scheduler does the same every minute).
    await sweepPending(ctx.artistId).catch(() => undefined);
    const [list, all] = await Promise.all([readList(ctx), loadAllFans(ctx)]);
    if (!list) return { connected: false as const };
    const fans = await loadFans(ctx);
    const byId = new Map(all.map((f) => [f.id, f]));
    // Someone unsubscribed here whom Kit hasn't been told about yet already reads as unsubscribed.
    const queued = new Set((await queuedUnsubscribes(ctx.artistId)).map((q) => q.email));
    const people = list.people.map((p) => {
      const waiting = queued.has(p.email.toLowerCase()) && (p.state === "active" || p.state === "inactive");
      const u = p.state === "cancelled" || waiting ? byId.get(fanId(ctx.artistId, p.email))?.unsubscribed : null;
      const shown = waiting ? { ...p, state: "cancelled" as const } : p;
      return u ? { ...shown, unsubscribedBy: { name: (u.byName as string | undefined) ?? null, at: u.at as string } }
        : waiting ? { ...shown, unsubscribedBy: { name: null, at: new Date().toISOString() } } : p;
    });
    return { connected: true as const, ...list, people, waiting: fans.filter((f) => needsKit(f) && !IN_KIT.includes(f.kit?.state)).length };
  },
});

export const emailListAdd = defineCommand({
  name: "emailList.add", roles: [...PERSON], input: z.strictObject({ email, firstName: firstName.optional(), fields: fields.optional() }),
  description: "Add someone to the band's email list in Kit, subscribed right away (admins, person only). Someone already there is left as they are: added is false.",
  async run(ctx, i) { await requireFanAdmin(ctx); return addPerson(ctx, i); },
});

export const emailListUpdate = defineCommand({
  name: "emailList.update", roles: [...PERSON],
  input: z.strictObject({ id, patch: z.strictObject({ email: email.optional(), firstName: firstName.optional(), fields: fields.optional() }).refine((p) => Object.keys(p).length > 0, "Nothing to change") }),
  description: "Change someone's address, first name or custom fields in Kit (admins, person only). \"\" clears a name or field; what isn't sent is kept.",
  async run(ctx, { id, patch }) { await requireFanAdmin(ctx); return updatePerson(ctx, id, patch); },
});

export const emailListUnsubscribe = defineCommand({
  name: "emailList.unsubscribe", roles: [...PERSON], input: z.strictObject({ id }),
  description: "Unsubscribe someone in Kit (admins, person only). They stay on the list, marked unsubscribed by whoever did it. Kit is told about a minute later, so emailList.resubscribe inside that minute undoes it without Kit hearing of it; after that it needs confirmEmail.",
  async run(ctx, { id }) { await requireFanAdmin(ctx); await unsubscribePerson(ctx, id); return { id, unsubscribed: true }; },
});

export const emailListResubscribe = defineCommand({
  name: "emailList.resubscribe", roles: [...PERSON], input: z.strictObject({ id, confirmEmail: z.boolean().optional() }),
  description: "Put someone Kit has as unsubscribed back on the list (admins, person only). Inside the minute after unsubscribing this just undoes it. After that Kit emails them a link to confirm, which needs confirmEmail true (an admin agreed to that email being sent): ask first.",
  async run(ctx, { id, confirmEmail }) { await requireFanAdmin(ctx); return resubscribePerson(ctx, id, !!confirmEmail); },
});

export const emailListAddColumn = defineCommand({
  name: "emailList.addColumn", roles: [...PERSON], input: z.strictObject({ label: z.string().trim().min(1, "Give the column a name").max(60) }),
  description: "Add a custom field to the band's Kit account: a new column on the Email list page (admins, person only).",
  async run(ctx, { label }) { await requireFanAdmin(ctx); return addColumn(ctx, label); },
});

export const emailListCommands = [emailListGet, emailListAdd, emailListUpdate, emailListUnsubscribe, emailListResubscribe, emailListAddColumn];
