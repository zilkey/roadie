/**
 * scripts/sites.ts import writes a folder over the draft. Since the draft is also edited from chat and the app, an import
 * says no, naming the files, when it would lose a change made since it last wrote (`imported` on the site doc). Pure.
 */
export function importConflicts(a: {
  /** What the last import left, path → source hash. */
  imported: Record<string, string>;
  /** The draft now, path → source hash. */
  draft: Record<string, string>;
  /** What this import would write, path → source hash. */
  incoming: Record<string, string>;
  prune: boolean;
}): string[] {
  const out: string[] = [];
  for (const [p, h] of Object.entries(a.incoming)) {
    const now = a.draft[p], last = a.imported[p];
    if (now === h) continue;
    if (now === undefined) { if (last !== undefined) out.push(`${p} (removed in the draft; this would bring it back)`); }
    else if (now !== last) out.push(`${p} (changed in the draft since the last import)`);
  }
  if (a.prune) for (const [p, now] of Object.entries(a.draft)) if (!(p in a.incoming) && now !== a.imported[p]) out.push(`${p} (added or changed in the draft; --prune would remove it)`);
  return out.sort();
}
