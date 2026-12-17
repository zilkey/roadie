import { test } from "node:test";
import assert from "node:assert/strict";
import { isTrailRoot, isTransient, nextTrail, recordTrail, resetTrail, sectionOf, sectionRoot, simulateHardLoad, startFreshTrail, tidyCrumbs, trailSnapshot } from "../../src/lib/trail";

// The breadcrumbs show the path actually taken (Jeff, 2026-12-16): a song reads differently from a show, a rehearsal or Songs.
const walk = (...paths: string[]) => paths.reduce<string[]>((t, p) => nextTrail(t, p, isTrailRoot), []);

test("a song reached from a show, a rehearsal or the songs list keeps the way there", () => {
  assert.deepEqual(walk("/shows", "/shows/s1", "/songs/low-light"), ["/shows", "/shows/s1", "/songs/low-light"]);
  assert.deepEqual(walk("/rehearsals", "/rehearsals/r1", "/songs/low-light"), ["/rehearsals", "/rehearsals/r1", "/songs/low-light"]);
  assert.deepEqual(walk("/songs", "/songs/low-light"), ["/songs", "/songs/low-light"]);
  assert.deepEqual(walk("/calendar", "/shows/s1", "/songs/low-light"), ["/calendar", "/shows/s1", "/songs/low-light"]);
});

test("a section's own page starts afresh; a page already on the trail cuts it back", () => {
  assert.deepEqual(walk("/shows", "/shows/s1", "/songs/a", "/songs"), ["/songs"]);
  assert.deepEqual(walk("/shows", "/shows/s1", "/songs/a", "/shows/s1"), ["/shows", "/shows/s1"]);
  assert.deepEqual(walk("/booking/venues", "/booking/venues/v1", "/booking/festivals"), ["/booking/festivals"]);
  assert.deepEqual(walk("/money", "/money/years", "/money/taxes/u1"), ["/money/taxes/u1"]);
});

test("the same page twice changes nothing, and a long chain keeps its last eight", () => {
  assert.deepEqual(walk("/shows", "/shows/s1", "/shows/s1"), ["/shows", "/shows/s1"]);
  const long = walk("/songs", ...Array.from({ length: 20 }, (_, i) => `/a${i}/x/${i}`));
  assert.equal(long.length, 8);
  assert.equal(long[7], "/a19/x/19");
});

test("roots: main-nav pages and Booking, Money and Settings sub-pages; records are not", () => {
  for (const p of ["/shows", "/calendar", "/booking", "/booking/venues", "/booking/campaigns/c1", "/money/years", "/money/taxes/u1", "/admin/people", "/me"]) assert.equal(isTrailRoot(p), true, p);
  for (const p of ["/shows/s1", "/songs/a", "/booking/venues/v1", "/money/projects/p1", "/tours/t1/day/2026-11-13"]) assert.equal(isTrailRoot(p), false, p);
});

test("a trail starting on a sub-page names its section first", () => {
  assert.deepEqual(sectionOf("/booking/venues"), { label: "Booking", href: "/booking" });
  assert.deepEqual(sectionOf("/money/years"), { label: "Money", href: "/money" });
  assert.deepEqual(sectionOf("/admin/people"), { label: "Settings", href: "/admin/artist" });
  assert.equal(sectionOf("/shows"), undefined);
});

test("email pages are passed through, never part of the trail", () => {
  for (const p of ["/booking/email/t1", "/booking/email/new", "/booking/email/search", "/booking/email/find", "/shows/new"]) assert.equal(isTransient(p), true, p);
  for (const p of ["/booking/venues/v1", "/booking/pitches/p1", "/booking/emailish", "/shows/s1"]) assert.equal(isTransient(p), false, p);
});

test("crumbs never repeat: the same address once, neighbours with one name collapse to the later one", () => {
  const c = (label: string, href: string) => ({ label, href });
  // Booking > Email > Lost Lake Lounge (venue) > Lost Lake Lounge (its pitch): one crumb, the pitch's.
  assert.deepEqual(
    tidyCrumbs([c("Booking", "/b"), c("Lost Lake Lounge", "/booking/venues/v1"), c("Lost Lake Lounge", "/booking/pitches/p1")]),
    [c("Booking", "/b"), c("Lost Lake Lounge", "/booking/pitches/p1")]);
  assert.deepEqual(tidyCrumbs([c("A", "/a"), c("B", "/b?tab=x"), c("B2", "/b")]), [c("A", "/a"), c("B", "/b?tab=x")]);
  assert.deepEqual(tidyCrumbs([c("A", "/a"), c("B", "/b"), c("A", "/a")]), [c("A", "/a"), c("B", "/b")]);
  assert.deepEqual(tidyCrumbs([]), []);
});

test("a cycle through a page already on the trail cuts back to it, and a compose screen in between leaves no trace", () => {
  assert.deepEqual(walk("/booking/venues", "/booking/venues/v1", "/booking/email/new", "/booking/venues/v1"), ["/booking/venues", "/booking/venues/v1"]);
  const stay = (t: string[], p: string) => (isTransient(p) ? t : nextTrail(t, p, isTrailRoot));
  const t = ["/booking/venues", "/booking/venues/v1", "/booking/email/t9", "/shows/s1"].reduce(stay, [] as string[]);
  assert.deepEqual(t, ["/booking/venues", "/booking/venues/v1", "/shows/s1"]);
});

test("moving to a sibling record replaces the last crumb instead of nesting", () => {
  // Booking > Ongoing > Hi-Dive > Lost Lake used to pile up; now the second venue takes the first one's place.
  assert.deepEqual(walk("/booking/venues", "/booking/venues/hi-dive", "/booking/venues/lost-lake"), ["/booking/venues", "/booking/venues/lost-lake"]);
  assert.deepEqual(walk("/booking/campaigns/c1", "/booking/pitches/p1", "/booking/pitches/p2"), ["/booking/campaigns/c1", "/booking/pitches/p2"]);
  // A different kind still nests (a venue, then one of its pitches), and a song after a setlist is not a sibling of it.
  assert.deepEqual(walk("/booking/venues", "/booking/venues/v1", "/booking/pitches/p1"), ["/booking/venues", "/booking/venues/v1", "/booking/pitches/p1"]);
  assert.deepEqual(walk("/shows", "/shows/s1", "/setlists/l1", "/songs/a", "/songs/b"), ["/shows", "/shows/s1", "/setlists/l1", "/songs/b"]);
  // Going back to a page already on the trail still cuts back to it.
  assert.deepEqual(walk("/booking/venues", "/booking/venues/v1", "/booking/venues/v2", "/booking/venues/v1"), ["/booking/venues", "/booking/venues/v1"]);
  // A root is never replaced by its own child, whatever their addresses share.
  assert.deepEqual(walk("/booking/venues", "/booking/venues/v1"), ["/booking/venues", "/booking/venues/v1"]);
});

test("the nav highlight is the section the trail began in", () => {
  const root = (p: string) => isTrailRoot(p);
  // From Website to a show: the crumbs say Website, and so does the nav.
  assert.equal(sectionRoot(["/website"], "/shows/s1", root), "/website");
  assert.equal(sectionRoot(["/shows", "/shows/s1"], "/songs/a", root), "/shows");
  assert.equal(sectionRoot(["/booking/venues", "/booking/venues/v1"], "/booking/venues/v2", root), "/booking/venues");
  // Opened in a new tab, or after a nav click: the page itself.
  assert.equal(sectionRoot([], "/shows/s1", root), "/shows/s1");
  assert.equal(sectionRoot(["/shows"], "/songs", root), "/songs");
  // An email page passed through belongs to itself.
  assert.equal(sectionRoot(["/shows", "/shows/s1"], "/booking/email/t1", root, isTransient), "/booking/email/t1");
  // A trail whose start fell off the end names no section: the page does.
  assert.equal(sectionRoot(["/songs/1", "/shows/s9"], "/shows/s1", root), "/shows/s1");
});

test("arriving from search or Ask starts a fresh trail", () => {
  // recordTrail is the store's entry point; startFreshTrail marks the next landing as not a drill-down.
  resetTrail();
  recordTrail("/artists/a/shows", "/shows");
  recordTrail("/artists/a/shows/s1", "/shows/s1");
  startFreshTrail();
  recordTrail("/artists/a/booking/venues/v1", "/booking/venues/v1");
  assert.deepEqual(trailSnapshot().trail, ["/artists/a/booking/venues/v1"]);
  // The mark is used up: the next page nests as usual.
  recordTrail("/artists/a/booking/pitches/p1", "/booking/pitches/p1");
  assert.deepEqual(trailSnapshot().trail, ["/artists/a/booking/venues/v1", "/artists/a/booking/pitches/p1"]);
  resetTrail();
});

test("a page loaded without an in-app click starts a fresh trail; a reload keeps the trail", () => {
  // The session still holds the trail from earlier clicks: Songs › a rehearsal.
  resetTrail();
  recordTrail("/artists/a/songs", "/songs");
  recordTrail("/artists/a/rehearsals/r1", "/rehearsals/r1");
  // A pasted link to a tour page: the stored trail is stale, the page starts its own.
  simulateHardLoad();
  recordTrail("/artists/a/tours/t1", "/tours/t1");
  assert.deepEqual(trailSnapshot().trail, ["/artists/a/tours/t1"]);
  // Clicks after it nest as usual.
  recordTrail("/artists/a/songs/low-light", "/songs/low-light");
  assert.deepEqual(trailSnapshot().trail, ["/artists/a/tours/t1", "/artists/a/songs/low-light"]);
  // A reload of the page the trail ends on keeps it.
  simulateHardLoad();
  recordTrail("/artists/a/songs/low-light", "/songs/low-light");
  assert.deepEqual(trailSnapshot().trail, ["/artists/a/tours/t1", "/artists/a/songs/low-light"]);
  resetTrail();
});
