// Song writers: reading either stored shape, names as text, matching typed names to band members, merge (no emulator).
import { test } from "node:test";
import assert from "node:assert/strict";
import { combineWriters, joinNames, memberNamed, resolveWriters, songWriters, writerNames } from "@/lib/writers";
import { SongInput, SongRecord } from "@/schema";

const band = [
  { id: "i", name: "Ingrid Avison", active: true },
  { id: "j", name: "Jeff Dean", active: true },
  { id: "a", name: "Andy  Masterpiece", active: true },
  { id: "m", name: "Mike Lamitola", active: false, archivedAt: new Date() },
];

test("songWriters reads the list, nothing, or the old free-text string", () => {
  assert.deepEqual(songWriters(undefined), []);
  assert.deepEqual(songWriters(""), []);
  assert.deepEqual(songWriters("Ingrid Avison and Jeff Dean"), [{ name: "Ingrid Avison and Jeff Dean" }]);
  assert.deepEqual(songWriters([{ musicianId: "i" }, { name: "Neil Young" }, null, 3]), [{ musicianId: "i" }, { name: "Neil Young" }]);
});

test("writerNames and joinNames", () => {
  assert.deepEqual(writerNames([{ musicianId: "j" }, { name: "Neil Young" }, { musicianId: "gone" }], band), ["Jeff Dean", "Neil Young"]);
  assert.equal(joinNames([]), "");
  assert.equal(joinNames(["A"]), "A");
  assert.equal(joinNames(["A", "B"]), "A and B");
  assert.equal(joinNames(["A", "B", "C"]), "A, B and C");
});

test("memberNamed: full or first name, ignoring case and spacing; active band members only; a shared first name needs the full name", () => {
  assert.equal(memberNamed("ingrid", band)?.id, "i");
  assert.equal(memberNamed("Jeff Dean", band)?.id, "j");
  assert.equal(memberNamed("andy masterpiece", band)?.id, "a");
  assert.equal(memberNamed("Mike", band), undefined, "archived");
  assert.equal(memberNamed("Jef", band), undefined);
  const two = [...band, { id: "j2", name: "Jeff Tweedy", active: true }];
  assert.equal(memberNamed("Jeff", two), undefined);
  assert.equal(memberNamed("jeff tweedy", two)?.id, "j2");
});

test("resolveWriters links band members, keeps anyone else by name, drops repeats, and refuses only new unknown ids", () => {
  assert.deepEqual(resolveWriters(["Ingrid", { name: "jeff dean" }, "Neil  Young", { musicianId: "i" }, "neil young"], band, []),
    { writers: [{ musicianId: "i" }, { musicianId: "j" }, { name: "Neil Young" }] });
  assert.deepEqual(resolveWriters([{ musicianId: "nobody" }], band, []), { unknownId: "nobody", at: 0 });
  assert.deepEqual(resolveWriters([{ musicianId: "nobody" }], band, [{ musicianId: "nobody" }]), { writers: [{ musicianId: "nobody" }] }, "the song already had it");
  assert.deepEqual(resolveWriters([{ musicianId: "m" }], band, []), { writers: [{ musicianId: "m" }] }, "an archived musician is still a musician");
});

test("combineWriters: the kept song's first, then the others' new ones", () => {
  assert.deepEqual(combineWriters([[{ musicianId: "i" }], [{ musicianId: "i" }, { musicianId: "j" }], [{ name: "Neil Young" }]]),
    [{ musicianId: "i" }, { musicianId: "j" }, { name: "Neil Young" }]);
  assert.deepEqual(combineWriters([undefined, "Ingrid Avison"]), [{ name: "Ingrid Avison" }]);
});

test("schema: stored writers are chips (or the old string until the migration); commands take chips only", () => {
  const base = { artistId: "x", title: "T", status: "active" };
  assert.deepEqual(SongRecord.parse(base).writers, []);
  assert.ok(SongRecord.safeParse({ ...base, writers: [{ musicianId: "i" }, { name: "Neil Young" }] }).success);
  assert.ok(SongRecord.safeParse({ ...base, writers: "Ingrid Avison" }).success);
  assert.ok(!SongRecord.safeParse({ ...base, writers: ["Ingrid"] }).success, "plain names are never stored");
  assert.ok(!SongRecord.safeParse({ ...base, writers: [{ name: " " }] }).success);
  assert.ok(!SongInput.safeParse({ title: "T", status: "active", writers: "Ingrid" }).success, "commands never take the old string");
});
