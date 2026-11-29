import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { registry } from "@/server/commands/registry";
import { db } from "@/server/db";
import { newRunId, type Ctx } from "@/server/ctx";
import { resetEmulators, makeUser, TEST_ARTIST, SYS } from "./helpers";

// Networking (#82 S10): "We know them" is a band-private flag (weKnow) on contactNotes and actNotes, never on the shared record.
let ctx: Ctx;
const cmd = async (name: string, input: unknown) => {
  const x = registry[name];
  return (await x.run(ctx, x.input.parse(input))) as Record<string, any>;
};
const noteId = (id: string) => `${TEST_ARTIST}__${id}`;

beforeEach(async () => {
  await resetEmulators();
  const u = await makeUser("rudy@example.com", "admin");
  ctx = { uid: u.uid, role: "admin", via: "app", runId: newRunId(), artistId: TEST_ARTIST };
});

test("contacts.update weKnow sets the flag on the band's contactNote and false clears it; the contact doc never gets it", async () => {
  const c = await cmd("contacts.create", { name: "Kate Booker", emails: ["kate@example.com"] });
  await cmd("contacts.update", { id: c.id, patch: { weKnow: true } });
  assert.equal((await db.get(SYS, "contactNotes", noteId(c.id)))?.weKnow, true);
  assert.equal((await db.get(SYS, "contacts", c.id))?.weKnow, undefined);
  await cmd("contacts.update", { id: c.id, patch: { weKnow: false } });
  assert.ok(!(await db.get(SYS, "contactNotes", noteId(c.id)))?.weKnow);
});

test("contacts.create accepts weKnow", async () => {
  const c = await cmd("contacts.create", { name: "Sam Friend", weKnow: true });
  assert.equal((await db.get(SYS, "contactNotes", noteId(c.id)))?.weKnow, true);
});

test("acts.update weKnow sets the flag on the band's actNote, next to the shortlist, and false clears it", async () => {
  const a = await cmd("acts.create", { name: "The Haystack Ramblers", shortlist: true });
  await cmd("acts.update", { id: a.id, patch: { weKnow: true } });
  let n = await db.get(SYS, "actNotes", noteId(a.id));
  assert.equal(n?.weKnow, true);
  assert.equal(n?.shortlist, true);
  assert.equal((await db.get(SYS, "acts", a.id))?.weKnow, undefined);
  await cmd("acts.update", { id: a.id, patch: { weKnow: false } });
  n = await db.get(SYS, "actNotes", noteId(a.id));
  assert.ok(!n?.weKnow);
  assert.equal(n?.shortlist, true);
});

test("knownBy: who in the band knows a contact; naming someone marks them known, unmarking clears the names, and only band members count", async () => {
  const ingrid = await cmd("musicians.create", { name: "Ingrid", instruments: ["vocals"] });
  const jeff = await cmd("musicians.create", { name: "Jeff", instruments: ["bass"] });
  const c = await cmd("contacts.create", { name: "Kate Booker", knownBy: [ingrid.id] });
  let n = await db.get(SYS, "contactNotes", noteId(c.id));
  assert.deepEqual(n?.knownBy, [ingrid.id]);
  assert.equal(n?.weKnow, true);
  await cmd("contacts.update", { id: c.id, patch: { knownBy: [ingrid.id, jeff.id, jeff.id] } });
  assert.deepEqual((await db.get(SYS, "contactNotes", noteId(c.id)))?.knownBy, [ingrid.id, jeff.id]);
  await assert.rejects(cmd("contacts.update", { id: c.id, patch: { knownBy: ["nobody"] } }), (e: { code?: string }) => e.code === "invalid_input");
  await cmd("contacts.update", { id: c.id, patch: { weKnow: false } });
  n = await db.get(SYS, "contactNotes", noteId(c.id));
  assert.ok(!n?.weKnow);
  assert.ok(!n?.knownBy?.length);
  assert.equal((await db.get(SYS, "contacts", c.id))?.knownBy, undefined);
});

test("knownBy on an act sits on its actNote next to weKnow", async () => {
  const jeff = await cmd("musicians.create", { name: "Jeff", instruments: ["bass"] });
  const a = await cmd("acts.create", { name: "Wheelwright" });
  await cmd("acts.update", { id: a.id, patch: { knownBy: [jeff.id] } });
  const n = await db.get(SYS, "actNotes", noteId(a.id));
  assert.deepEqual(n?.knownBy, [jeff.id]);
  assert.equal(n?.weKnow, true);
});
