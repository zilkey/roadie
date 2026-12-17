import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// A className with no CSS behind it renders as plain text (the old `.pill` did: Show and track status looked like unstyled words).
// Every plain (non-Tailwind) class a component names must be defined in the stylesheet, or be one of the markers below.
const SRC = join(__dirname, "../../src");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(SRC);
const css = files.filter((f) => f.endsWith(".css")).map((f) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "")).join("\n");

/** Classes that are markers, hooks for tests or other classes, or styled by a <style> block next to the component. */
const MARKERS = new Set(["group", "contact-row", "sum", "roadie-input", "sheet-bar-hint", "print-page", "invisible", "inline-grid", "inline-block", "inline-flex", "shrink-0", "resize-none", "resize-y", "transition-colors", "transition-opacity", "transition-transform"]);
const TAILWIND = /^(p|m|px|py|pt|pb|pl|pr|mx|my|mt|mb|ml|mr|w|h|gap|text|bg|border|rounded|flex|grid|col|row|min|max|items|justify|self|font|leading|tracking|z|top|left|right|bottom|inset|space|divide|overflow|opacity|cursor|select|order|whitespace|break|object|aspect|ring|shadow|size|fill|stroke|list|basis|place|content|sr|float|clear|line|translate|rotate|scale|duration|ease|animate|outline|accent|caret|align|decoration|underline|no|not|pointer|touch|will|backdrop|blur|grayscale|table|columns|tabular)(-|$)/;
const TW_WORDS = new Set("flex grid block hidden inline relative absolute fixed sticky truncate underline italic uppercase lowercase capitalize border rounded shadow container transition transform contents static grow shrink resize".split(" "));

test("every plain class a component names has CSS behind it", () => {
  const missing = new Map<string, string>();
  for (const f of files.filter((x) => x.endsWith(".tsx") && !x.includes("/print/"))) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
      const text = (m[1] ?? m[2] ?? "").replace(/\$\{[^}]*\}/g, " ");
      for (const t of text.split(/\s+/)) {
        if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(t) || MARKERS.has(t) || TW_WORDS.has(t) || TAILWIND.test(t)) continue;
        if (new RegExp(`\\.${t.replace(/[-]/g, "\\-")}(?![\\w-])`).test(css)) continue;
        missing.set(t, f.slice(SRC.length));
      }
    }
  }
  assert.deepEqual([...missing], []);
});

// The old toggle styles (.seg, .seg-icons: white active tab, hidden radio inputs) are gone: a segmented control is the kit's Segmented (src/components/ui).
// review.module.css has its own `.seg` (story progress bars) reached as `s.seg`, so it is not a plain class name.
test("no component brings back the old .seg / .seg-icons toggle classes", () => {
  const offenders: string[] = [];
  for (const f of files.filter((x) => x.endsWith(".tsx"))) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
      if ((m[1] ?? m[2] ?? "").split(/\s+/).some((t) => t === "seg" || t === "seg-icons")) offenders.push(f.slice(SRC.length));
    }
  }
  assert.deepEqual(offenders, [], "use <Segmented> from @/components/ui instead");
  const globals = readFileSync(join(SRC, "app/globals.css"), "utf8");
  assert.doesNotMatch(globals, /\.seg(-icons)?[\s.{>:,]/, "globals.css must not define .seg or .seg-icons");
});
