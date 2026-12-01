// A rehearsal's agenda: songs and text items in any order (src/lib/rehearsalAgenda.ts, no emulator).
import { test } from "node:test";
import assert from "node:assert/strict";
import { agendaRows, entriesOf, reslot, storedAgenda } from "@/lib/rehearsalAgenda";

const songs = (...ids: string[]) => ids.map((songId) => ({ songId }));

test("agendaRows: no agenda is the songs in order; an agenda places them among text items", () => {
  assert.deepEqual(entriesOf(agendaRows(songs("a", "b"))), [{ songId: "a" }, { songId: "b" }]);
  const agenda = [{ id: "t1", text: "Warm up" }, { songId: "b" }, { id: "t2", text: "Talk about the show" }, { songId: "a" }];
  assert.deepEqual(entriesOf(agendaRows(songs("a", "b"), agenda)), agenda);
});

test("agendaRows: songs the agenda doesn't place go at the end; gone songs and repeats are skipped", () => {
  const agenda = [{ songId: "x" }, { id: "t1", text: "Warm up" }, { songId: "b" }, { songId: "b" }];
  assert.deepEqual(entriesOf(agendaRows(songs("a", "b"), agenda)), [{ id: "t1", text: "Warm up" }, { songId: "b" }, { songId: "a" }]);
  assert.deepEqual(agendaRows(songs("a"), [{ id: "t1", text: "Hi" }]).map((r) => r.key), ["t:t1", "s:a"]);
});

test("reslot: text items keep their places when only the songs change", () => {
  const agenda = [{ id: "t1", text: "Warm up" }, { songId: "a" }, { id: "t2", text: "Break" }, { songId: "b" }];
  assert.deepEqual(reslot(agenda, ["b", "a"]), [{ id: "t1", text: "Warm up" }, { songId: "b" }, { id: "t2", text: "Break" }, { songId: "a" }]);
  assert.deepEqual(reslot(agenda, ["b", "a", "c"]).at(-1), { songId: "c" });
  assert.deepEqual(reslot(agenda, ["a"]), [{ id: "t1", text: "Warm up" }, { songId: "a" }, { id: "t2", text: "Break" }]);
});

test("storedAgenda: cleared when it has no text item", () => {
  assert.equal(storedAgenda([{ songId: "a" }]), null);
  assert.deepEqual(storedAgenda([{ id: "t", text: "x" }]), [{ id: "t", text: "x" }]);
});
