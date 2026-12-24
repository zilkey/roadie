/**
 * site.restore: put the draft back to a published version. All writes share the caller's run, so one undo reverses it. Of
 * site.json only what a chat may set comes back (D5); the domain, signup form and outside redirects stay as they are now.
 */
import { AppError } from "../errors";
import type { Ctx } from "../ctx";
import { configBody, configObject, mergeChatConfig } from "./config";
import { draftFiles, getVersion, loadSources, removeDraft, sourceHash, writeDraft } from "./store";
import type { SiteFile } from "./render";

export interface RestoreChange { path: string; change: "added" | "changed" | "removed" }

export async function restoreDraft(ctx: Ctx, a: { version: number; paths?: string[]; dryRun?: boolean; isAdmin: boolean }) {
  const v = await getVersion(ctx.artistId, a.version);
  if (!v || v.state !== "done") throw new AppError("not_found", `There's no published version ${a.version}. site.versions lists them.`, 404);
  if (!v.sources) throw new AppError("invalid_input", "Roadie has no copy of that version's files (it was released outside Roadie).", 400);
  const was = new Map((await loadSources(ctx.artistId, v.sources)).map((f) => [f.path, f]));
  const now = new Map((await draftFiles(ctx)).map((f) => [f.path, f as SiteFile]));
  for (const p of a.paths ?? []) if (!was.has(p) && !now.has(p)) throw new AppError("not_found", `Neither the draft nor version ${a.version} has ${p}`, 404);
  const wanted = a.paths ?? [...new Set([...was.keys(), ...now.keys()])];
  const changes: RestoreChange[] = [], skipped: string[] = [], writes: SiteFile[] = [], removes: string[] = [];
  for (const path of wanted.sort()) {
    let target = was.get(path);
    const have = now.get(path);
    // An AI-only login can't change settings, photos or the script by restoring either.
    if (!a.isAdmin && (path === "site.json" || path === "script.js" || path.startsWith("img/"))) { if (target?.body !== have?.body) skipped.push(path); continue; }
    if (path === "site.json") {
      if (!target) continue; // never removed
      const current = configObject(have?.body);
      const body = configBody(mergeChatConfig(current, configObject(target.body)));
      if (have && body === configBody(current)) continue;
      target = { path, kind: "config", body };
    }
    if (target && have && sourceHash(target) === sourceHash(have)) continue;
    if (target) { writes.push(target); changes.push({ path, change: have ? "changed" : "added" }); }
    else if (have && path !== "index.html") { removes.push(path); changes.push({ path, change: "removed" }); }
  }
  if (!a.dryRun) {
    for (const f of writes) await writeDraft(ctx, { path: f.path, kind: f.kind, body: f.body });
    for (const p of removes) await removeDraft(ctx, p);
  }
  return { version: a.version, versionWas: v.site, dryRun: !!a.dryRun, changes, ...(skipped.length ? { skipped, skippedWhy: "Only a band admin can restore settings, photos and script.js" } : {}) };
}
