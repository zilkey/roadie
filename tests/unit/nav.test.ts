import { test } from "node:test";
import assert from "node:assert/strict";
import { navFor } from "@/lib/nav";
import { DEFAULT_HIDDEN, DEFAULT_SECTION_ORDER, defaultHidden, SECTION_IDS, normalizeOrder } from "@/schema/sections";

const keys = (items: { key: string }[]) => items.map((n) => n.key);
const label = (items: { key: string; label: string }[], key: string) => items.find((n) => n.key === key)?.label;

test("admin gets Calendar then all sixteen sections in the default order, with Money (Fans, Email list and Website when the artist has them on)", () => {
  const nav = navFor("admin", [...DEFAULT_SECTION_ORDER], { fans: true, sites: true });
  assert.deepEqual(keys(nav), ["calendar", ...SECTION_IDS.filter((s) => s !== "contacts")]);
  assert.equal(SECTION_IDS.length, 16);
  assert.deepEqual(keys(navFor("admin", [...DEFAULT_SECTION_ORDER])), ["calendar", ...SECTION_IDS.filter((s) => s !== "contacts" && s !== "fans" && s !== "emailList" && s !== "website")]);
  assert.equal(label(nav, "money"), "Money");
});

test("members don't get booking, contacts, email templates, releases, posts or To Dos, and see My money", () => {
  const nav = navFor("member", [...DEFAULT_SECTION_ORDER]);
  assert.deepEqual(keys(nav), ["calendar", "shows", "tours", "songs", "setlists", "rehearsals", "stagePlots", "money"]);
  assert.ok(!keys(nav).includes("booking") && !keys(nav).includes("contacts") && !keys(nav).includes("templates") && !keys(nav).includes("releases") && !keys(nav).includes("posts"));
  assert.equal(label(nav, "money"), "My money");
});

test("the Fans item is the Fan Page; a stored Merch section (it lived for a day) becomes it", () => {
  assert.equal(label(navFor("admin", [...DEFAULT_SECTION_ORDER], { fans: true }), "fans"), "Fan page");
  const order = normalizeOrder(["merch", "money", "fans"]);
  assert.deepEqual(order.slice(0, 2), ["fans", "money"]);
  assert.equal(order.length, SECTION_IDS.length);
});

test("members see Fans (counts only) when it is on", () => {
  assert.ok(keys(navFor("member", [...DEFAULT_SECTION_ORDER], { fans: true })).includes("fans"));
  assert.ok(!keys(navFor("member", [...DEFAULT_SECTION_ORDER])).includes("fans"));
});

test("a custom order is respected; sections it leaves out are appended", () => {
  const order = normalizeOrder(["money", "songs"]);
  assert.deepEqual(order, ["money", "songs", "shows", "booking", "emailList", "contacts", "templates", "tours", "releases", "setlists", "rehearsals", "stagePlots", "fans", "posts", "todos", "website"]);
  assert.deepEqual(keys(navFor("admin", order, { fans: true, sites: true })), ["calendar", ...order.filter((s) => s !== "contacts")]);
  assert.deepEqual(keys(navFor("member", order)), ["calendar", "money", "songs", "shows", "tours", "setlists", "rehearsals", "stagePlots"]);
});

test("templates, contacts, releases, setlists, rehearsals, stage plots and posts start hidden", () => {
  assert.deepEqual([...DEFAULT_HIDDEN], ["templates", "contacts", "releases", "setlists", "rehearsals", "stagePlots", "posts", "todos", "website"]);
  assert.deepEqual(defaultHidden("admin"), [...DEFAULT_HIDDEN]);
});

test("a member starts with Rehearsals in the nav and My money in More", () => {
  assert.deepEqual(defaultHidden("member"), ["templates", "setlists", "stagePlots", "money"]);
});

test("Website is for admins of an artist with sites on, and starts in More", () => {
  assert.ok(keys(navFor("admin", [...DEFAULT_SECTION_ORDER], { sites: true })).includes("website"));
  assert.ok(!keys(navFor("admin", [...DEFAULT_SECTION_ORDER])).includes("website"));
  assert.ok(!keys(navFor("member", [...DEFAULT_SECTION_ORDER], { sites: true })).includes("website"));
  assert.ok(defaultHidden("admin").includes("website"));
});

test("Email list is for admins of an artist with fans on, right after Booking, in the main bar", () => {
  const admin = keys(navFor("admin", [...DEFAULT_SECTION_ORDER], { fans: true }));
  assert.deepEqual(admin.slice(0, 4), ["calendar", "shows", "booking", "emailList"]);
  assert.ok(!defaultHidden("admin").includes("emailList"));
  assert.ok(!keys(navFor("admin", [...DEFAULT_SECTION_ORDER])).includes("emailList"));
  assert.ok(!keys(navFor("member", [...DEFAULT_SECTION_ORDER], { fans: true })).includes("emailList"));
  // an order saved before it existed gets it after Booking, not at the end; a saved place is kept
  assert.deepEqual(normalizeOrder(["booking", "songs", "fans"]).slice(0, 4), ["booking", "emailList", "songs", "fans"]);
  assert.deepEqual(normalizeOrder(["booking", "songs", "emailList"]).slice(0, 3), ["booking", "songs", "emailList"]);
});
