// Ask Roadie's chat polish: card rows without ids or field keys, tool phrases, Markdown, repeats, grounding links, website changes, dates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cardFields, recordLabel } from "@/server/assistant/card";
import { summarize } from "@/server/assistant/policy";
import { eligibleCommands } from "@/server/assistant/policy";
import { registry } from "@/server/commands/registry";
import { toolDid, toolFailed, toolLabel } from "@/server/assistant/labels";
import { parseMarkdown, inline } from "@/lib/markdown";
import { dropRepeats, unrecovered } from "@/server/assistant/dedupe";
import { unwrapSources } from "@/server/assistant/web";
import { websiteDiffers } from "@/server/assistant/lookup";
import { foundNote } from "@/server/assistant/tools";
import { date, longDate, isFarYear } from "@/lib/format";

const ID = "AvjiE2YN9wrHlC186Q3Y";
const names: Record<string, string> = { [`venues:${ID}`]: "Lost Lake Lounge", "contacts:c1": "Sam Booker" };
const nameOf = async (k: string, id: string) => names[`${k}:${id}`];

test("a contact card names the place it attaches to, never its kind or id", async () => {
  const rows = await cardFields("contacts.create", { name: "Sam Booker", emails: ["sam@x.com"], attachTo: { kind: "venues", id: ID } }, [], {}, nameOf);
  const row = rows.find((r) => r.label === "Attach to");
  assert.equal(row?.value, "Lost Lake Lounge (venue)");
  const all = JSON.stringify(rows);
  assert.ok(!all.includes(ID) && !/\bKind\b/.test(all) && !/\bId\b/.test(all), all);
});

test("attach and detach cards say who and where in names", async () => {
  const rows = await cardFields("contacts.attach", { contactId: "c1", kind: "venues", id: ID }, [], {}, nameOf);
  assert.deepEqual(rows.map((r) => [r.label, r.value]), [["Contact", "Sam Booker"], ["For", "Lost Lake Lounge (venue)"]]);
  // A record that can't be found is still never shown by id.
  assert.equal(recordLabel("venues", undefined), "the venue");
});

test("a venue update headline is just Update <name>; the rows show the new value and what it replaces", async () => {
  assert.equal(summarize("venues.update", { id: ID, patch: { instagram: "lostlakedenver", phone: "+13032961003" } }, "Lost Lake Lounge"), "Update Lost Lake Lounge");
  const rows = await cardFields("venues.update", { id: ID, patch: { website: "https://lost-lake.com/", instagram: "lostlakedenver" } }, [], {}, nameOf, { website: "https://lostlakelounge.com/" });
  assert.deepEqual(rows.find((r) => r.label === "Website")?.value, "https://lost-lake.com/ (was https://lostlakelounge.com/)");
  assert.equal(rows.find((r) => r.label === "Instagram")?.value, "lostlakedenver");
  assert.ok(!JSON.stringify(rows).includes("→"));
});

test("every tool the model is offered has a human phrase, never its command name", () => {
  const names = [...eligibleCommands("admin").map((c) => c.name), ...Object.keys(registry), "web.search", "web.read", "venues.draft", "ui.navigate", "ui.ask", "tools.load", "context.now", "search", "history.undoRun"];
  for (const n of new Set(names)) {
    const l = toolLabel(n);
    assert.ok(/^[A-Z][a-z]/.test(l.did) && !l.did.includes(".") && !/[a-z][A-Z]/.test(l.did), `${n} -> ${l.did}`);
    assert.ok(l.to && !l.to.includes("."), `${n} -> ${l.to}`);
  }
  assert.equal(toolDid("pitches.draftEmail"), "Drafted an email");
  assert.equal(toolFailed("web.read"), "Couldn't open that page.");
  assert.equal(toolDid("venueEvents.setTake"), "Set take");
  assert.equal(toolDid("things.frobnicate"), "Frobnicated thing");
});

test("markdown: bold, italics, lists and links; raw HTML stays text", () => {
  assert.deepEqual(inline("Try **Bluebird Room** and _Lost Lake_ or *Larimer*."), [
    { t: "text", text: "Try " }, { t: "bold", c: [{ t: "text", text: "Bluebird Room" }] }, { t: "text", text: " and " },
    { t: "italic", c: [{ t: "text", text: "Lost Lake" }] }, { t: "text", text: " or " }, { t: "italic", c: [{ t: "text", text: "Larimer" }] }, { t: "text", text: "." },
  ]);
  const blocks = parseMarkdown("Two to try:\n- **Bluebird Room**\n- Lost Lake\n\n1. first\n2. second");
  assert.deepEqual(blocks.map((b) => b.t), ["p", "ul", "ol"]);
  assert.equal((blocks[1] as { items: unknown[] }).items.length, 2);
  const link = inline("see [their site](https://lost-lake.com/about) or https://example.com/x.")[1];
  assert.deepEqual(link, { t: "link", text: "their site", href: "https://lost-lake.com/about" });
  assert.deepEqual(inline("go https://example.com/x.").at(-2), { t: "link", text: "https://example.com/x", href: "https://example.com/x" });
});

test("markdown never makes HTML or a script link", () => {
  const evil = inline("<script>alert(1)</script> <img src=x onerror=alert(1)> [x](javascript:alert(1)) [y](data:text/html,hi)");
  assert.ok(evil.every((n) => n.t === "text"), JSON.stringify(evil));
  assert.ok(evil.map((n) => (n as { text: string }).text).join("").includes("<script>")); // shown as words, the page draws text, not tags
  assert.equal(parseMarkdown("# Title\ntext")[0].t, "p");
});

test("a reply doesn't say a sentence it already said", () => {
  const note = "I couldn't find a street address or the capacity for Bluebird Room, so that's blank on the card.";
  assert.equal(dropRepeats("I couldn't find a street address or capacity for Bluebird Room so that is blank. Want me to look for contacts?", note), "Want me to look for contacts?");
  assert.equal(dropRepeats("Added. Added.", ""), "Added. Added.", "short ones are left alone");
  assert.equal(dropRepeats("Want me to search again? Want me to search again?", ""), "Want me to search again? ");
});

test("grounding redirects are swapped for the page they point at; unfollowable ones are dropped", async () => {
  const wrapped = "https://vertexaisearch.cloud.google.com/grounding-api-redirect/AbC123";
  const resolve = async (u: string) => (u === wrapped ? "https://lost-lake.com/" : u === "https://vertexaisearch.cloud.google.com/grounding-api-redirect/dead" ? undefined : u);
  const out = await unwrapSources([
    { title: "lost-lake.com", url: wrapped }, { title: "dup", url: "https://lost-lake.com/" },
    { title: "gone", url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/dead" }, { title: "yelp", url: "https://www.yelp.com/biz/lost-lake" },
  ], resolve);
  assert.deepEqual(out.map((s) => s.url), ["https://lost-lake.com/", "https://www.yelp.com/biz/lost-lake"]);
});

test("websiteDiffers: another site is different; the same site written another way is not", () => {
  assert.equal(websiteDiffers("https://lostlakelounge.com/", "https://lost-lake.com/"), true);
  assert.equal(websiteDiffers("lostlakelounge.com", "https://www.lostlakelounge.com/events"), false);
  assert.equal(websiteDiffers("http://Lost-Lake.com", "https://lost-lake.com/"), false);
  assert.equal(websiteDiffers(undefined, "https://lost-lake.com/"), false);
  assert.equal(websiteDiffers("https://lost-lake.com/", undefined), false);
  assert.equal(websiteDiffers("not a url ::", "https://lost-lake.com/"), false);
});

test("what a lookup found is kept for the next message", () => {
  assert.equal(foundNote("Lost Lake", { emails: ["a@x.com", "b@x.com"], draft: { website: "https://lost-lake.com/" } }), "Lookup of Lost Lake found booking emails a@x.com, b@x.com; website https://lost-lake.com/");
  assert.equal(foundNote("Nowhere", { emails: [], draft: {} }), undefined);
});

test("dates: the year shows unless the date is this year or next (today is passed in, never read)", () => {
  const today = "2026-12-16";
  assert.equal(date("2026-04-04", { today }), "Apr 4");
  assert.equal(date("2027-04-04", { today }), "Apr 4");
  assert.equal(date("2028-04-04", { today }), "Apr 4, 2028");
  assert.equal(date("2025-12-31", { today }), "Dec 31, 2025");
  assert.equal(longDate("2031-04-04", { today }), "Fri, Apr 4, 2031");
  assert.equal(date("2031-04-04", { today, year: false }), "Apr 4");
  assert.equal(date("2026-04-04", { today, year: true }), "Apr 4, 2026");
  // Year boundaries read in the date's own zone; the machine's zone doesn't matter.
  assert.equal(date("2027-12-31T23:30:00Z", { today: "2026-06-01", zone: "Pacific/Kiritimati" }), "Jan 1, 2028");
  assert.equal(isFarYear(new Date("2027-12-31T12:00:00Z"), "UTC", "2026-01-01"), false);
  assert.equal(isFarYear(new Date("2028-01-01T12:00:00Z"), "UTC", "2026-01-01"), true);
});

test("a failed step the model then got past never shows; one nothing made up for does, once, in plain words", () => {
  const held = [{ a: { label: toolFailed("web.read") }, at: 2 }, { a: { label: toolFailed("web.read") }, at: 4 }, { a: { label: toolFailed("pitches.draftEmail") }, at: 3 }];
  assert.deepEqual(unrecovered(held, 3), [{ label: "Couldn't open that page." }]);
  assert.deepEqual(unrecovered(held, 5), []);
  assert.deepEqual(unrecovered(held, 0).map((x) => x.label), ["Couldn't open that page.", "Couldn't draft that email."]);
});

test("a Pitch List card names the place, not the command or its kind", async () => {
  assert.equal(summarize("pitches.flag", { kind: "venue", id: ID }, "Lost Lake Lounge"), "Add Lost Lake Lounge to the Pitch List");
  assert.equal(summarize("pitches.draftEmail", { id: "p" }), "Draft that email");
  const rows = await cardFields("pitches.flag", { kind: "venue", id: ID }, [], {}, nameOf);
  assert.deepEqual(rows, [{ label: "For", value: "Lost Lake Lounge (venue)" }]);
});
