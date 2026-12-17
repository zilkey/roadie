/** The campaign sheet's save queue (src/lib/campaignSheet/saves.ts) and its columns (columns.ts), and which view a page opens in (view.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { SaveQueue, cellKey, type SaveJob } from "@/lib/campaignSheet/saves";
import { CommandError, type CommandMeta } from "@/lib/commands";
import { DEFAULT_SHEET_COLUMNS, columnDefs, sheetColumns, moveSheetColumn } from "@/lib/campaignSheet/columns";
import { sheetColumn } from "@/schema/campaigns";
import { pickView, switchedSearch } from "@/lib/campaignSheet/view";

const job = (col: string, patch: Record<string, unknown>, cmd: SaveJob["cmd"] = "pitches.update"): SaveJob =>
  ({ pitchId: "p1", col, cmd, input: { id: "p1", patch }, patch, label: col, name: "Wibby" });

test("two edits on one pitch go one at a time and chain baseRev from the replies", async () => {
  const sent: { cmd: string; meta: CommandMeta }[] = [];
  let rev = 4;
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const q = new SaveQueue(async (cmd, _i, meta) => {
    sent.push({ cmd, meta });
    if (sent.length === 1) await gate;
    rev++;
    return { result: {}, runId: `run${sent.length}`, revs: { p1: rev } };
  }, () => 4, () => {});
  const a = q.enqueue(job("nextStep", { nextStep: { text: "Call", due: "2026-12-08" } }));
  const b = q.enqueue(job("due", { nextStep: { text: "Call", due: "2026-12-04" } }));
  await Promise.resolve();
  assert.equal(sent.length, 1, "the second waits for the first");
  assert.deepEqual(q.overlay("p1"), { nextStep: { text: "Call", due: "2026-12-04" } }, "the later edit wins on screen");
  release();
  await a; await b;
  assert.deepEqual(sent.map((s) => s.meta.baseRev), [4, 5]);
  assert.ok(sent.every((s) => s.meta.clientMutationId));
  assert.equal(q.cells.get(cellKey("p1", "due"))!.status, "saved");
  assert.equal(q.cells.get(cellKey("p1", "due"))!.runId, "run2");
});

test("Status (pitches.move) sends no baseRev; an unchanged reply falls back to the snapshot's rev", async () => {
  const metas: CommandMeta[] = [];
  let snap = 7;
  const q = new SaveQueue(async (_c, _i, meta) => { metas.push(meta); return { result: { changed: false }, runId: "r", revs: {} }; }, () => snap, () => {});
  await q.enqueue(job("status", { status: "talking" }, "pitches.move"));
  snap = 9;
  await q.enqueue(job("notes", { notes: "hi" }));
  assert.equal(metas[0].baseRev, undefined);
  assert.equal(metas[1].baseRev, 9);
});

test("the value shows until the snapshot catches up", async () => {
  let snap = 1;
  const q = new SaveQueue(async () => ({ result: {}, runId: "r", revs: { p1: 2 } }), () => snap, () => {});
  await q.enqueue(job("notes", { notes: "new" }));
  const k = cellKey("p1", "notes");
  q.settleFlash(k);
  assert.equal(q.cells.get(k)!.status, "done");
  assert.ok(!q.prune());
  assert.deepEqual(q.overlay("p1"), { notes: "new" });
  snap = 2;
  assert.ok(q.prune());
  assert.equal(q.overlay("p1"), null);
});

test("a conflict holds the edit: Keep mine resends on the new rev, Use theirs drops it", async () => {
  const metas: CommandMeta[] = [];
  let fail = true;
  const q = new SaveQueue(async (_c, _i, meta) => {
    metas.push(meta);
    if (fail) { fail = false; throw new CommandError("conflict", 'Jeff changed nextStep to "Call Tues"', 409, undefined, { conflicts: [{ field: "nextStep", value: { text: "Call Tues", due: "2026-12-08" }, by: "Jeff" }], currentRev: 12 }); }
    return { result: {}, runId: "r2", revs: { p1: 13 } };
  }, () => 10, () => {});
  const k = cellKey("p1", "nextStep");
  await q.enqueue(job("nextStep", { nextStep: { text: "Email", due: "2026-12-09" } }));
  const c = q.cells.get(k)!;
  assert.equal(c.status, "conflict");
  assert.deepEqual(c.conflict, { by: "Jeff", field: "nextStep", value: { text: "Call Tues", due: "2026-12-08" }, currentRev: 12 });
  assert.equal(q.overlay("p1"), null, "theirs shows in the cell while it's held");
  await q.keepMine(k);
  assert.equal(metas[1].baseRev, 12);
  assert.equal(q.cells.get(k)!.status, "saved");
  // Use theirs.
  fail = true;
  await q.enqueue(job("nextStep", { nextStep: { text: "Again", due: "2026-12-09" } }));
  q.useTheirs(k);
  assert.equal(q.cells.get(k), undefined);
});

test("a failed save keeps its red corner, and retry sends it again", async () => {
  let n = 0;
  const q = new SaveQueue(async () => { if (n++ === 0) throw new CommandError("offline", "You're offline", 0); return { result: {}, runId: "r", revs: {} }; }, () => 1, () => {});
  const k = cellKey("p1", "notes");
  await q.enqueue(job("notes", { notes: "x" }));
  assert.deepEqual([q.cells.get(k)!.status, q.cells.get(k)!.error], ["failed", "You're offline"]);
  await q.retry(k);
  assert.equal(q.cells.get(k)!.status, "saved");
});

test("sheetColumns(): unset is the sheet default, a saved list is read as it is, unknown keys dropped", () => {
  assert.deepEqual(sheetColumns(undefined), [...DEFAULT_SHEET_COLUMNS]);
  assert.deepEqual(sheetColumns({}), [...DEFAULT_SHEET_COLUMNS]);
  assert.ok(!DEFAULT_SHEET_COLUMNS.includes("promoter"), "grouped by promoter, so not shown by default");
  assert.deepEqual(sheetColumns({ sheetColumns: [] }), []);
  assert.deepEqual(sheetColumns({ sheetColumns: ["due", "budget", "promoter", "due"] }), ["due", "promoter"]);
  // The list's own columns mean nothing to the sheet.
  assert.deepEqual(sheetColumns({ columns: ["phone"] } as { sheetColumns?: string[] }), [...DEFAULT_SHEET_COLUMNS]);
  assert.deepEqual(moveSheetColumn(["due", "city", "email"], "city", -1), ["city", "due", "email"]);
  assert.deepEqual(moveSheetColumn(["due", "city"], "due", -1), ["due", "city"]);
});

test("one registry entry per sheetColumn key, plus Name", () => {
  const defs = columnDefs({ configs: [], venueTypes: [], zone: "America/Denver" });
  assert.deepEqual(Object.keys(defs).sort(), ["name", ...sheetColumn.options].sort());
  for (const [k, d] of Object.entries(defs)) assert.equal(d.key, k);
  // You type only into the pitch's own fields.
  assert.deepEqual(Object.values(defs).filter((d) => d.edit).map((d) => d.key).sort(), ["due", "lineup", "nextStep", "notes", "pitchDates", "status"]);
});

test("Phone and Submission form cells: the number formatted with a call link, the form's host and path with its link", () => {
  const defs = columnDefs({ configs: [], venueTypes: [], zone: "America/Denver" });
  const row = (x: object) => ({ id: "p1", kind: "venue", placeId: "v1", ...x }) as never;
  assert.deepEqual([defs.phone.text(row({ phone: "+13035550199" })), defs.phone.link!(row({ phone: "+13035550199" })), defs.phone.text(row({})), defs.phone.link!(row({}))],
    ["(303) 555-0199", { href: "tel:+13035550199", external: true }, "", null]);
  const form = "https://www.lefthandbrewing.com/contact/band-booking/";
  assert.deepEqual([defs.form.text(row({ form })), defs.form.link!(row({ form })), defs.form.value(row({})), defs.form.link!(row({}))],
    ["lefthandbrewing.com/contact/band-booking", { href: form, external: true }, null, null]);
  assert.deepEqual(defs.form.link!(row({ form: "rmf.org/apply" })), { href: "https://rmf.org/apply", external: true }, "https added when the link has no scheme");
  assert.equal(defs.form.editedOn!(row({}))!.href, "/booking/venues/v1");
});

test("the view: ?view= wins for the load, else the saved choice, else List", () => {
  assert.equal(pickView(undefined, null), "list");
  assert.equal(pickView("sheet", null), "sheet");
  assert.equal(pickView("bogus", null), "list");
  assert.equal(pickView("list", "sheet"), "sheet");
  assert.equal(pickView("sheet", "list"), "list");
  assert.equal(pickView("sheet", "grid"), "sheet");
  // A phone shows the cards even when the saved choice is the spreadsheet; ?view= still wins.
  assert.equal(pickView("sheet", null, "sheet", true), "list");
  assert.equal(pickView("sheet", "sheet", "list", true), "sheet");
  assert.equal(switchedSearch("?view=sheet&sort=-due&status=idea&q=wib&campaign=c1&by=initial"), "?q=wib&campaign=c1");
  assert.equal(switchedSearch("?by=initial"), "");
});
