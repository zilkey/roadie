/** A campaign page's Sort by, Website / Contact info filters and site icons (src/lib/campaignTable.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CAMPAIGN_COLUMNS, campaignColumns, faviconUrl, hasMatch, isCampaignSort, moveColumn, siteHref, sortCampaignRows } from "@/lib/campaignTable";
import { campaignColumn } from "@/schema/campaigns";

const rows = [
  { name: "Cedar", deadline: { date: "2027-03-01" }, appOpens: { date: "2026-12-01" } },
  { name: "Aspen" },
  { name: "Birch", deadline: { date: "2027-01-15" }, pitch: { nextStep: { due: "2026-12-10" } } },
  { name: "Dogwood", pitch: { nextStep: { due: "2026-12-02" } } },
];
const names = (r: { name: string }[]) => r.map((x) => x.name);

test("Name sorts A–Z", () => {
  assert.deepEqual(names(sortCampaignRows(rows, "name")), ["Aspen", "Birch", "Cedar", "Dogwood"]);
});

test("a date sort puts the soonest first and rows without that date last, by name", () => {
  assert.deepEqual(names(sortCampaignRows(rows, "applyBy")), ["Birch", "Cedar", "Aspen", "Dogwood"]);
  assert.deepEqual(names(sortCampaignRows(rows, "appOpens")), ["Cedar", "Aspen", "Birch", "Dogwood"]);
  assert.deepEqual(names(sortCampaignRows(rows, "nextStep")), ["Dogwood", "Birch", "Aspen", "Cedar"]);
  const sent: Record<string, string> = { Cedar: "2026-11-02", Aspen: "2026-10-20" };
  assert.deepEqual(names(sortCampaignRows(rows, "initial", (r) => sent[r.name])), ["Aspen", "Cedar", "Birch", "Dogwood"]);
});

test("?by= only takes a known sort", () => {
  assert.ok(isCampaignSort("applyBy"));
  assert.ok(!isCampaignSort("deadline"));
  assert.ok(!isCampaignSort(null));
});

test("any / has / missing", () => {
  assert.ok(hasMatch("", false) && hasMatch("", true));
  assert.ok(hasMatch("has", true) && !hasMatch("has", false));
  assert.ok(hasMatch("missing", false) && !hasMatch("missing", true));
});

test("site icon: the website's host, https added when the scheme is missing; nothing for junk", () => {
  assert.equal(faviconUrl("https://www.heron.example/shows"), "https://www.google.com/s2/favicons?domain=www.heron.example&sz=32");
  assert.equal(faviconUrl("heron.example"), "https://www.google.com/s2/favicons?domain=heron.example&sz=32");
  assert.equal(siteHref("heron.example/book"), "https://heron.example/book");
  assert.equal(siteHref("http://heron.example"), "http://heron.example");
  assert.equal(faviconUrl(""), null);
  assert.equal(faviconUrl("ask at the bar"), null);
  assert.equal(siteHref(undefined), null);
});

test("campaign columns: the default, a campaign's own list (unknown keys dropped), moving one", () => {
  assert.deepEqual(campaignColumns(undefined), ["initial", "followUp", "status", "nextStep"]);
  assert.deepEqual(campaignColumns({ columns: ["appOpens", "gone", "applyBy"] }), ["appOpens", "applyBy"]);
  assert.deepEqual(campaignColumns({ columns: [] }), []);
  assert.deepEqual(moveColumn(["a", "b", "c"] as never, "c" as never, -1), ["a", "c", "b"]);
  assert.deepEqual(moveColumn(["a", "b"] as never, "a" as never, -1), ["a", "b"], "the first can't go further left");
  assert.equal(CAMPAIGN_COLUMNS.length, campaignColumn.options.length, "every column has a label");
});
