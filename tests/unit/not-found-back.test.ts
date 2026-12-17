import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { NOT_FOUND_BACK, notFoundBack } from "../../src/lib/notFound";

// A missing record says "Back to <its own section>" and links there, never to Booking for a show or a song.
const SRC = join(__dirname, "../../src");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });

test("each record type points back to its own section", () => {
  const want: Record<string, [string, string]> = {
    show: ["Shows", "/shows"], venue: ["Venues", "/booking/venues"], promoter: ["Promoters", "/booking/promoters"], festival: ["Festivals", "/booking/festivals"],
    contact: ["Contacts", "/contacts"], song: ["Songs", "/songs"], release: ["Releases", "/releases"], tour: ["Tours", "/tours"], rehearsal: ["Rehearsals", "/rehearsals"],
    setlist: ["Setlists", "/setlists"], "stage plot": ["Stage plots", "/stage-plots"], pitch: ["Booking", "/booking"], campaign: ["Campaigns", "/booking/campaigns"], act: ["Acts", "/booking/acts"],
  };
  for (const [what, [label, href]] of Object.entries(want)) assert.deepEqual(notFoundBack(what), { label, href }, what);
});

test("every kind the pages pass to useNotFound / Missing has a mapping", () => {
  const used = new Set<string>();
  for (const f of walk(SRC).filter((p) => /\.tsx?$/.test(p))) {
    const t = readFileSync(f, "utf8");
    for (const m of t.matchAll(/useNotFound\([^)]*?,\s*"([^"]+)"\)/g)) used.add(m[1]);
    for (const m of t.matchAll(/<Missing what="([^"]+)"/g)) used.add(m[1]);
  }
  assert.ok(used.size >= 10, `found ${[...used]}`);
  for (const what of used) assert.ok(what in NOT_FOUND_BACK, `no back link for "${what}"`);
});
