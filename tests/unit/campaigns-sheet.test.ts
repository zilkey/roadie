/** All campaigns as a sheet (docs/designs/campaign-sheet section 9): rows, counting by home, Ongoing first, sort values, links. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { liveCampaigns, ONGOING } from "@/lib/campaigns";
import { campaignHref, campaignSheetRows, campaignSortValue, ongoingFirst, DEFAULT_STATES } from "@/lib/campaignSheet/campaigns";
import { passes, readFilters, writeFilters } from "@/lib/sheet/filter";
import { sortRows } from "@/lib/sheet/sort";

const t = (ms: number) => ({ toMillis: () => ms });
const camps = liveCampaigns([
  { id: "spring", name: "Spring", status: "active" as const, createdAt: t(1000) },
  { id: "winter", name: "Winter", status: "closed" as const, createdAt: t(500) },
  { id: "gone", name: "Gone", status: "active" as const, deletedAt: { at: 1 } },
]);
const pitches = [
  { id: "1", status: "pitched", campaignId: "spring", lastContactAt: t(50) },
  { id: "2", status: "booked", campaignId: "spring" },
  { id: "3", status: "talking", campaignId: "winter", lastContactAt: t(90) },
  { id: "4", status: "declined", campaignId: "winter" },
  { id: "5", status: "idea" },
  { id: "6", status: "toPitch", campaignId: "gone" },
];
const rows = campaignSheetRows(camps, pitches, (p) => p.id === "1" || p.id === "5", "Ongoing");
const by = new Map(rows.map((r) => [r.id, r]));

test("one row per live campaign plus Ongoing, first", () => {
  assert.deepEqual(rows.map((r) => r.id), [ONGOING, "spring", "winter"]);
  assert.deepEqual(rows.map((r) => r.state), ["always", "active", "closed"]);
});

test("active campaigns and Ongoing count by home; a closed campaign counts its whole history", () => {
  assert.deepEqual(by.get("spring")!.pitches.map((p) => p.id), ["1", "2"]);
  assert.deepEqual(by.get(ONGOING)!.pitches.map((p) => p.id), ["3", "5", "6"], "the closed campaign's active pitch and the gone campaign's pitch are Ongoing's");
  assert.deepEqual(by.get("winter")!.pitches.map((p) => p.id), ["3", "4"]);
  assert.equal(by.get("spring")!.counts.pitched, 1);
  assert.equal(by.get("spring")!.counts.booked, 1);
  assert.equal(by.get("spring")!.counts.idea, 0);
  assert.equal(by.get(ONGOING)!.due, 1);
  assert.equal(by.get(ONGOING)!.lastContact, 90);
  assert.equal(by.get("spring")!.started, 1000);
  assert.equal(by.get(ONGOING)!.started, 0);
});

test("Ongoing stays first whatever the sort; blanks sort last", () => {
  const sorted = ongoingFirst(rows, (rest) => sortRows(rest, { key: "pitches", dir: "desc" }, campaignSortValue, () => "value", (r) => r.name));
  assert.equal(sorted[0].id, ONGOING);
  const byStarted = ongoingFirst(rows, (rest) => sortRows(rest, { key: "started", dir: "asc" }, campaignSortValue, () => "value", (r) => r.name));
  assert.deepEqual(byStarted.map((r) => r.id), [ONGOING, "winter", "spring"]);
  assert.equal(campaignSortValue(by.get(ONGOING)!, "started"), null);
  assert.equal(campaignSortValue(by.get("spring")!, "booked"), 1);
});

test("the State filter starts on Active and Always, and a cleared one survives the address", () => {
  const f = readFilters(new URLSearchParams(""), ["state"], { state: DEFAULT_STATES });
  assert.deepEqual(rows.filter((r) => passes(r, f, (x) => [x.state])).map((r) => r.id), [ONGOING, "spring"]);
  assert.equal(writeFilters(new URLSearchParams(), f, ["state"], { state: DEFAULT_STATES }).toString(), "");
  const all = writeFilters(new URLSearchParams(), {}, ["state"], { state: DEFAULT_STATES });
  assert.deepEqual(readFilters(all, ["state"], { state: DEFAULT_STATES }), {});
});

test("links: the campaign, or its sheet filtered to one status", () => {
  assert.equal(campaignHref("spring"), "/booking/campaigns/spring");
  assert.equal(campaignHref(ONGOING, "pitched"), "/booking/campaigns/ongoing?view=sheet&status=pitched");
});
