/**
 * A reply says each thing once. `dropRepeats(words, said)` is `words` without the sentences `said` already holds (or that
 * repeat an earlier sentence of `words` itself): "I couldn't find a street address or capacity for Bluebird Room" after the
 * card's own note says the same. A sentence counts as a repeat when at least 80% of its words (four or more of them) are in
 * one earlier sentence.
 */
const sentences = (t: string) => t.match(/[^.!?\n]+[.!?]*\s*|\n+/g) ?? [];
const wordsOf = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean));

function repeats(sentence: string, earlier: Set<string>[]): boolean {
  const w = wordsOf(sentence);
  if (w.size < 4) return false;
  return earlier.some((e) => [...w].filter((x) => e.has(x)).length / w.size >= 0.8);
}

export function dropRepeats(words: string, said: string): string {
  const earlier = sentences(said).map(wordsOf).filter((w) => w.size >= 4);
  const out: string[] = [];
  for (const s of sentences(words)) {
    if (!s.trim()) { out.push(s); continue; }
    if (repeats(s, earlier)) continue;
    out.push(s);
    earlier.push(wordsOf(s));
  }
  return out.join("");
}

/** The failed-step lines worth showing at the end of a message: only those no later step made up for (`at` is the call's number, `lastOk` the last call that worked), once each. */
export function unrecovered<T extends { label: string }>(held: { a: T; at: number }[], lastOk: number): T[] {
  const out: T[] = [];
  for (const h of held) if (h.at > lastOk && !out.some((x) => x.label === h.a.label)) out.push(h.a);
  return out;
}
