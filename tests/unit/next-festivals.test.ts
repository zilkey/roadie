import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { byScore, dateScore, genreScore, isCandidate, locationScore, rankFestivals, scoreFestival, splitGenres } from "@/lib/nextFestivals";

const TODAY = "2026-12-30";
const OURS = ["indie pop", "indie rock", "indie soul"];
const near = (a: number, b: number, msg?: string) => assert.ok(Math.abs(a - b) < 1e-3, `${msg ?? ""} ${a} is not ${b}`);

describe("who is in the running", () => {
  const ok = { year: 2027, startDate: "2027-06-10", endDate: "2027-06-12" };
  test("only pitches not pitched yet: idea and toPitch", () => {
    assert.deepEqual(["idea", "toPitch", "pitched", "talking", "booked", "declined", "dropped"].filter((s) => isCandidate(s, ok, TODAY)), ["idea", "toPitch"]);
  });
  test("a festival that is over is out; its last day still counts", () => {
    const e = { year: 2026, startDate: "2026-12-28" };
    assert.equal(isCandidate("toPitch", { ...e, endDate: "2026-12-29" }, TODAY), false);
    assert.equal(isCandidate("toPitch", { ...e, endDate: "2026-12-30" }, TODAY), true, "under way, ends today");
    assert.equal(isCandidate("toPitch", e, TODAY), false, "no end date: its start is its last day");
    assert.equal(isCandidate("toPitch", { year: 2026, startDate: TODAY }, TODAY), true);
  });
  test("no dates: in, unless its whole year is past", () => {
    assert.equal(isCandidate("toPitch", { year: 2026 }, TODAY), true);
    assert.equal(isCandidate("toPitch", { year: 2025 }, TODAY), false);
  });
  test("only a confirmed deadline that has passed closes it", () => {
    const due = (date: string, sure: string) => isCandidate("toPitch", { ...ok, appDeadline: { date, sure } }, TODAY);
    assert.equal(due("2026-12-29", "confirmed"), false);
    assert.equal(due("2026-12-30", "confirmed"), true, "due today is still open");
    assert.equal(due("2026-12-01", "target"), true);
    assert.equal(due("2026-12-01", "estimated"), true);
  });
});

test("date: 1 today or under way, evenly down to 0 a year out, 0 with no date", () => {
  assert.equal(dateScore(TODAY, TODAY), 1);
  assert.equal(dateScore("2026-12-28", TODAY), 1);
  near(dateScore("2027-01-30", TODAY), 1 - 31 / 365);
  near(dateScore("2027-12-29", TODAY), 1 / 365);
  assert.equal(dateScore("2027-12-30", TODAY), 0);
  assert.equal(dateScore("2029-01-01", TODAY), 0);
  assert.equal(dateScore(undefined, TODAY), 0);
});

test("location: 1 at home, evenly down to 0 at 200 miles, 0 when not known", () => {
  assert.equal(locationScore(0), 1);
  near(locationScore(50), 0.75);
  near(locationScore(100), 0.5);
  assert.equal(locationScore(200), 0);
  assert.equal(locationScore(900), 0);
  assert.equal(locationScore(null), 0);
  assert.equal(locationScore(undefined), 0);
});

describe("genre", () => {
  test("splits on commas, slashes, semicolons, and, &; R&B stays one genre", () => {
    assert.deepEqual(splitGenres("Folk, Rock/Blues; Jazz and Soul & Funk"), ["Folk", "Rock", "Blues", "Jazz", "Soul", "Funk"]);
    assert.deepEqual(splitGenres("R&B, Soul"), ["R&B", "Soul"]);
    assert.deepEqual(splitGenres("Americana & Bluegrass"), ["Americana", "Bluegrass"]);
    assert.deepEqual(splitGenres("Band music"), ["Band music"], "only the word and");
  });
  test("1 for one of the band's genres, whatever the case or hyphen", () => {
    assert.equal(genreScore("Folk, Indie Rock", OURS), 1);
    assert.equal(genreScore("indie-pop", OURS), 1);
  });
  test("0.75 when one's words are all inside the other's", () => {
    assert.equal(genreScore("Indie", OURS), 0.75);
    assert.equal(genreScore("Rock and Blues", OURS), 0.75);
    assert.equal(genreScore("Colorado indie rock", OURS), 0.75);
  });
  test("0.5 when blank or when it books everything", () => {
    for (const g of [undefined, "", "  ", "All genres", "Every genre", "Variety", "Eclectic", "Mixed"]) assert.equal(genreScore(g, OURS), 0.5, String(g));
  });
  test("otherwise 0, sharing one word included", () => {
    assert.equal(genreScore("Bluegrass, Country", OURS), 0);
    assert.equal(genreScore("Indie folk", OURS), 0);
  });
  test("the best match wins", () => {
    assert.equal(genreScore("Eclectic, bluegrass, indie", OURS), 0.75);
    assert.equal(genreScore("Indie, indie soul, all genres", OURS), 1);
  });
});

test("the total is the three added up", () => {
  const s = scoreFestival({ genres: "Indie", miles: 100, startDate: TODAY }, OURS, TODAY);
  assert.deepEqual(s, { genre: 0.75, location: 0.5, date: 1, total: 2.25 });
});

test("ranking: total, then the earlier date (none last), then the name; one row per festival, its better year", () => {
  const row = (name: string, total: number, startDate?: string, festivalId = name) => ({ festivalId, name, startDate, scores: { genre: 0, location: 0, date: 0, total } });
  const rows = [row("No date", 1), row("Zed", 1, "2027-06-01"), row("Abe", 1, "2027-06-01"), row("Early", 1, "2027-05-01"), row("Top", 2, "2027-09-01")];
  assert.deepEqual([...rows].sort(byScore).map((r) => r.name), ["Top", "Early", "Abe", "Zed", "No date"]);
  const twice = rankFestivals([row("Fest 2028", 1.2, "2028-06-01", "f"), row("Fest 2027", 2.1, "2027-06-01", "f"), row("Other", 1.5)]);
  assert.deepEqual(twice.map((r) => r.name), ["Fest 2027", "Other"]);
});
