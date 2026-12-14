/** The Email list page (admins, person only): the artist's Kit list, live. See src/server/kit/list.ts. */
import { z } from "zod";
import { defineCommand } from "./types";
import { loadFans, requireFanAdmin } from "../fans";
import { needsKit } from "../kit/signup";
import { addColumn, addPerson, readList, unsubscribePerson, updatePerson } from "../kit/list";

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
    const [list, fans] = await Promise.all([readList(ctx), loadFans(ctx)]);
    if (!list) return { connected: false as const };
    return { connected: true as const, ...list, waiting: fans.filter((f) => needsKit(f) && !IN_KIT.includes(f.kit?.state)).length };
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
  description: "Unsubscribe someone in Kit (admins, person only). Only they can sign up again.",
  async run(ctx, { id }) { await requireFanAdmin(ctx); await unsubscribePerson(ctx, id); return { id, unsubscribed: true }; },
});

export const emailListAddColumn = defineCommand({
  name: "emailList.addColumn", roles: [...PERSON], input: z.strictObject({ label: z.string().trim().min(1, "Give the column a name").max(60) }),
  description: "Add a custom field to the band's Kit account: a new column on the Email list page (admins, person only).",
  async run(ctx, { label }) { await requireFanAdmin(ctx); return addColumn(ctx, label); },
});

export const emailListCommands = [emailListGet, emailListAdd, emailListUpdate, emailListUnsubscribe, emailListAddColumn];
