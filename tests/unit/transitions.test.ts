import { test } from "node:test";
import assert from "node:assert/strict";
import { fieldChanges, fmtChange, transitionAt, type TransitionItem, type TransitionSong } from "@/lib/transitions";
import { buildSheets, type SheetRow } from "@/lib/printSheets";
import type { SongField } from "@/schema";

const fields: SongField[] = [
  { id: "ingrid-plays", label: "Ingrid Plays", inSetlists: true },
  { id: "capo", label: "Capo (Eb)", setlistLabel: "Capo", inSetlists: true },
  { id: "h90", label: "H90 Bank" }, // not In setlists: never compared
];
const song = (id: string, vals: Record<string, string>): TransitionSong => ({ id, fields: Object.entries(vals).map(([fieldId, value]) => ({ fieldId, value })) });
const songs = [
  song("a", { "ingrid-plays": "Acoustic", capo: "5", h90: "1" }),
  song("b", { "ingrid-plays": "Acoustic", capo: "6", h90: "2" }),
  song("c", { h90: "2" }),
  song("d", { "ingrid-plays": "Acoustic", capo: "6" }),
];

test("fieldChanges: only In setlists fields that differ, by their setlist label; empty reads as nothing", () => {
  assert.deepEqual(fieldChanges(songs[0], songs[1], fields).map(fmtChange), ["Capo: 5 → 6"]);
  assert.deepEqual(fieldChanges(songs[1], songs[2], fields).map(fmtChange), ["Ingrid Plays: Acoustic → nothing", "Capo: 6 → nothing"]);
  assert.deepEqual(fieldChanges(songs[1], songs[3], fields), [], "same values, and h90 is not In setlists");
  assert.deepEqual(fieldChanges(undefined, songs[1], fields), [], "an off-library song has nothing to compare");
});

test("transitionAt: none on the first item or a break; notes only after a break; the note lives on the lower song", () => {
  const items: TransitionItem[] = [
    { type: "song", songId: "a", transitionNote: "ignored: first song" },
    { type: "song", songId: "b", transitionNote: "  Eric counts in  " },
    { type: "break" },
    { type: "song", songId: "c", transitionNote: "Jeff starts" },
    { type: "song", title: "Cover" } as TransitionItem,
  ];
  assert.equal(transitionAt(items, 0, songs, fields), null);
  assert.deepEqual(transitionAt(items, 1, songs, fields), { changes: [{ fieldId: "capo", label: "Capo", from: "5", to: "6" }], afterBreak: false, note: "Eric counts in" });
  assert.equal(transitionAt(items, 2, songs, fields), null);
  assert.deepEqual(transitionAt(items, 3, songs, fields), { changes: [], afterBreak: true, note: "Jeff starts" });
  assert.deepEqual(transitionAt(items, 4, songs, fields), { changes: [], afterBreak: false, note: "" });
});

test("buildSheets: the transitions field prints the changes and notes above each song but the first", () => {
  const items = [
    { type: "song" as const, songId: "a", title: "A" },
    { type: "song" as const, songId: "b", title: "B", transitionNote: "Eric counts in" },
    { type: "break" as const, title: "Break", lengthSec: 600 },
    { type: "song" as const, songId: "d", title: "D", transitionNote: "Jeff starts" },
    { type: "song" as const, songId: "c", title: "C" },
  ];
  const run = (picked: string[]) => buildSheets({
    items, songs: songs.map((s) => ({ ...s, title: s.id })), songFields: fields.filter((f) => f.inSetlists),
    options: { copy: "band", sheets: "one", fields: picked, titles: "wrap", header: true, transitions: true, paper: "letter" }, bandName: "Band",
  }).sheets.flatMap((s) => s.sets.flatMap((st) => st.rows)).flatMap((r: SheetRow) => (r.kind === "song" ? [r.transition] : []));
  assert.deepEqual(run(["transitions"]), [undefined, "Capo: 5 → 6 · Eric counts in", "Jeff starts", "Ingrid Plays: Acoustic → nothing · Capo: 6 → nothing"]);
  assert.deepEqual(run([]), [undefined, undefined, undefined, undefined], "off unless picked");
});

// Who plays what (Song.parts, SetlistItem.plays) -------------------------------------------------------------------
import { cleanPlays, partsAt, removedInstruments, shortNames, type PartMusician } from "@/lib/parts";

const band: PartMusician[] = [
  { id: "ing", name: "Ingrid Avison", instruments: ["Vocals", "Acoustic", "Electric", "Keys"] },
  { id: "jef", name: "Jeff Dean", instruments: ["Keys", "Bass", "Electric"] },
  { id: "dav", name: "David M", instruments: ["Bass"] },
];
const ps = (id: string, parts: Record<string, string[]>): TransitionSong => ({ id, parts: Object.entries(parts).map(([musicianId, instruments]) => ({ musicianId, instruments })) });
const library = [
  ps("p1", { ing: ["Acoustic", "Vocals"], jef: ["Electric"], dav: ["Bass"] }),
  ps("p2", { ing: ["vocals", "acoustic"], jef: ["Keys"] }), // David not set; Ingrid same set, other case and order
  ps("p3", { ing: [], jef: ["Keys"], dav: ["Bass"] }),
];

test("partsAt: song parts with overrides on top, the musician's own spelling, limited to the lineup; removed names drop out", () => {
  const m = partsAt(library[1].parts, [{ musicianId: "jef", instruments: ["bass"] }], band);
  assert.deepEqual([...m], [["ing", ["Vocals", "Acoustic"]], ["jef", ["Bass"]]]);
  assert.deepEqual([...partsAt(library[0].parts, undefined, band, ["jef"])], [["jef", ["Electric"]]]);
  assert.deepEqual([...partsAt([{ musicianId: "jef", instruments: ["Tuba"] }], undefined, band)], [], "an instrument Jeff no longer has reads as not set");
  assert.deepEqual(removedInstruments(band[1], ["Tuba", "keys"]), ["Tuba"]);
});

test("transitionAt: part changes first (short names), skipped when either side is not set; overrides and lineup count", () => {
  const items: TransitionItem[] = [{ type: "song", songId: "p1" }, { type: "song", songId: "p2" }, { type: "song", songId: "p3" }];
  const people = { musicians: band };
  assert.deepEqual(transitionAt(items, 1, library, [], people)!.changes.map(fmtChange), ["Jeff: Electric → Keys"], "Ingrid's set is the same; David isn't set on p2");
  assert.deepEqual(transitionAt(items, 2, library, [], people)!.changes.map(fmtChange), ["Ingrid: Vocals + Acoustic → nothing"]);
  const over: TransitionItem[] = [items[0], { ...items[1], plays: [{ musicianId: "jef", instruments: ["Electric"] }] }];
  assert.deepEqual(transitionAt(over, 1, library, [], people)!.changes, [], "the setlist keeps Jeff on Electric");
  assert.deepEqual(transitionAt(items, 1, library, [], { musicians: band, lineup: ["ing", "dav"] })!.changes, [], "Jeff isn't on this show");
  assert.deepEqual(transitionAt(items, 1, library, [])!.changes, [], "no musicians given: parts aren't compared");
  const offLib: TransitionItem[] = [items[0], { type: "song", plays: [{ musicianId: "jef", instruments: ["Keys"] }] }];
  assert.deepEqual(transitionAt(offLib, 1, library, [], people)!.changes, [], "nothing is compared with an off-library song");
});

test("cleanPlays: drops overrides equal to the song's part, unknown musicians and instruments, repeats; keeps the musician's spelling", () => {
  assert.deepEqual(cleanPlays([
    { musicianId: "jef", instruments: ["electric"] }, // same as p1's part
    { musicianId: "ing", instruments: ["keys"] },
    { musicianId: "ing", instruments: ["Acoustic"] }, // a repeat
    { musicianId: "zed", instruments: ["Keys"] },
    { musicianId: "dav", instruments: ["Tuba"] },
  ], library[0].parts, band), [{ musicianId: "ing", instruments: ["Keys"] }]);
  assert.equal(cleanPlays([{ musicianId: "jef", instruments: ["Electric"] }], library[0].parts, band), undefined);
  assert.deepEqual(cleanPlays([{ musicianId: "dav", instruments: [] }], library[1].parts, band), [{ musicianId: "dav", instruments: [] }], "sitting out is an override");
});

test("shortNames: first names, full names when two share one", () => {
  const m = shortNames([...band, { id: "j2", name: "Jeff  Other", instruments: [] }]);
  assert.equal(m.get("ing"), "Ingrid");
  assert.equal(m.get("jef"), "Jeff Dean");
  assert.equal(m.get("j2"), "Jeff Other");
});
