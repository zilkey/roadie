/** Dates typed into a campaign sheet cell (src/lib/sheet/dates.ts) and the parser's move to src/lib/dates.ts. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { addToDate, parseCellDate } from "@/lib/sheet/dates";
import { parseDateText as fromLib } from "@/lib/dates";
import { parseDateText as fromEvents } from "@/server/events/dates";

const zone = "America/Denver";
// Tuesday, Dec 1 2026, 10:00 in Denver.
const now = new Date("2026-12-01T17:00:00Z");
const p = (s: string, at = now) => parseCellDate(s, { zone, now: at });

test("the venue calendars still get the same parser", () => {
  assert.equal(fromEvents, fromLib);
});

test("relative words", () => {
  assert.equal(p("today"), "2026-12-01");
  assert.equal(p("Tomorrow"), "2026-12-02");
  assert.equal(p("yesterday"), "2026-11-30");
});

test("+n days, weeks, months and 'in a week'", () => {
  assert.equal(p("+3d"), "2026-12-04");
  assert.equal(p("+1w"), "2026-12-08");
  assert.equal(p("+2 weeks"), "2026-12-15");
  assert.equal(p("in 2 weeks"), "2026-12-15");
  assert.equal(p("in a week"), "2026-12-08");
  assert.equal(p("+1m"), "2027-01-01");
  assert.equal(p("-1d"), "2026-11-30");
  assert.equal(addToDate("2027-01-31", 1, "m"), "2027-02-28");
});

test("a weekday alone is the next one after today", () => {
  assert.equal(p("fri"), "2026-12-04");
  assert.equal(p("Friday"), "2026-12-04");
  assert.equal(p("tue"), "2026-12-08"); // today is a Tuesday: a week out
  assert.equal(p("next mon"), "2026-12-07");
});

test("written dates go to parseDateText", () => {
  assert.equal(p("Dec 2"), "2026-12-02");
  assert.equal(p("12/2"), "2026-12-02");
  assert.equal(p("2026-12-02"), "2026-12-02");
  assert.equal(p("December 2, 2027"), "2027-12-02");
  assert.equal(p("Fri Dec 4"), "2026-12-04");
});

test("empty clears, nonsense is unreadable", () => {
  assert.equal(p("  "), null);
  assert.equal(p("soon-ish"), undefined);
  assert.equal(p("+3 fortnights"), undefined);
});

test("read in the artist's zone near midnight", () => {
  // 23:30 in Denver on Dec 1 is already Dec 2 in UTC.
  const late = new Date("2026-12-02T06:30:00Z");
  assert.equal(p("today", late), "2026-12-01");
  assert.equal(p("tomorrow", late), "2026-12-02");
  assert.equal(parseCellDate("today", { zone: "UTC", now: late }), "2026-12-02");
});
