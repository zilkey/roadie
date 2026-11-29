import { test } from "node:test";
import assert from "node:assert/strict";
import { bandNetwork, BAND_KEY, type BandNetData } from "@/lib/whoWeKnow";

const data = (): BandNetData => ({
  members: [{ id: "ingrid", name: "Ingrid" }, { id: "jeff", name: "Jeff" }, { id: "amy", name: "Amy" }],
  contacts: [
    { id: "kate", name: "Kate", weKnow: true, knownBy: ["ingrid"] },
    { id: "sam", name: "Sam", weKnow: true },
    { id: "lou", name: "Lou" },
    { id: "pat", name: "Pat", knownBy: ["jeff"] },
  ],
  venues: [
    { id: "v1", name: "Bluebird", contactIds: ["kate", "lou"], bookingContactIds: ["kate"] },
    { id: "v2", name: "Oskar Blues" },
    { id: "v3", name: "Mainstage", promoterIds: ["msp"] },
  ],
  promoters: [{ id: "msp", name: "Mountain Sun", contactIds: ["lou"] }, { id: "pp", name: "Pat Presents", contactIds: ["pat"] }],
  festivals: [{ id: "f1", name: "Folks Fest", contactIds: ["sam"] }],
  actNotes: [
    { actId: "hay", contactIds: ["pat"] },
    { actId: "wheel", weKnow: true, knownBy: ["ingrid", "jeff"] },
    { actId: "quiet", knownBy: ["amy"] },
  ],
  events: [
    { id: "e1", venueId: "v2", date: "2026-03-01", acts: [{ name: "The Haystack", role: "headliner", actId: "hay" }] },
    { id: "e2", venueId: "v2", date: "2026-12-10", acts: [{ name: "Wheelwright", role: "support", actId: "wheel" }] },
    { id: "e3", venueId: "v3", date: "2026-02-01", acts: [{ name: "Wheelwright", role: "headliner", actId: "wheel" }] },
    { id: "e4", venueId: "v3", date: "2026-04-01", acts: [{ name: "Wheelwright", role: "headliner", actId: "wheel" }] },
    { id: "e5", venueId: "v2", date: "2026-05-01", status: "cancelled", acts: [{ name: "The Haystack", role: "headliner", actId: "hay" }] },
  ],
  actNames: new Map([["quiet", "Quiet Act"]]),
});
const TODAY = "2026-11-28";
const linksOf = (n: ReturnType<typeof bandNetwork>) => n.links.map((l) => `${l.from}>${l.to} ${l.label}`).sort();

test("us → people we know → places, with who knows whom", () => {
  const n = bandNetwork(data(), TODAY);
  assert.deepEqual(n.us.map((u) => u.key), ["us:amy", "us:ingrid", "us:jeff", BAND_KEY]);
  assert.deepEqual(linksOf(n), [
    "a:hay>vp:v2 played here 2026-03-01",
    "a:wheel>vp:v2 plays here 2026-12-10",
    "a:wheel>vp:v3 played here 2 times",
    "c:kate>vp:v1 works here (books it)",
    "c:pat>pp:pp works for them",
    "c:sam>fp:f1 works on it",
    "us:amy>a:quiet knows them",
    "us:band>c:sam knows them",
    "us:ingrid>a:wheel knows them",
    "us:ingrid>c:kate knows them",
    "us:jeff>a:hay through Pat",
    "us:jeff>a:wheel knows them",
    "us:jeff>c:pat knows them",
  ]);
  assert.deepEqual(n.members.map((m) => m.id), ["amy", "ingrid", "jeff"]);
  // Lou isn't known, so the promoter and Mainstage's promoter link aren't drawn through Lou.
  assert.ok(!n.places.some((p) => p.id === "msp"));
});

test("a known act off every calendar still shows, named from actNames, with no place", () => {
  const n = bandNetwork(data(), TODAY);
  assert.ok(n.people.some((p) => p.key === "a:quiet" && p.name === "Quiet Act"));
  assert.ok(!n.links.some((l) => l.from === "a:quiet"));
});

test("member: just that person's part", () => {
  const n = bandNetwork(data(), TODAY, (x) => x, "ingrid");
  assert.deepEqual(n.us.map((u) => u.key), ["us:ingrid"]);
  assert.deepEqual(n.people.map((p) => p.key).sort(), ["a:wheel", "c:kate"]);
  assert.deepEqual(n.places.map((p) => p.key).sort(), ["vp:v1", "vp:v2", "vp:v3"]);
  assert.equal(n.members.length, 3, "the filter still offers everyone");
});

test("intros: venues we reach with no contact there, nor through their promoters", () => {
  const n = bandNetwork(data(), TODAY);
  // Bluebird has contacts; Mainstage's promoter Mountain Sun has Lou. Oskar Blues has nobody.
  assert.deepEqual(n.intros.map((i) => i.venue.id), ["v2"]);
  assert.deepEqual(n.intros[0].ask.map((a) => [a.person.key, a.how, a.knownBy.map((m) => m.id).sort()]).sort(), [
    ["a:hay", "played here 2026-03-01", ["jeff"]],
    ["a:wheel", "plays here 2026-12-10", ["ingrid", "jeff"]],
  ]);
});

test("knownBy names that aren't band members fall back to the band; deleted contacts drop out", () => {
  const d = data();
  d.contacts = [{ id: "kate", name: "Kate", knownBy: ["someone-who-left"] }, { id: "x", name: "X", weKnow: true, deletedAt: "2026-01-01" }];
  d.actNotes = [];
  const n = bandNetwork(d, TODAY);
  assert.deepEqual(linksOf(n), ["c:kate>vp:v1 works here (books it)", "us:band>c:kate knows them"]);
});
