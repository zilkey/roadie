"use client";
import { useState } from "react";
import { CommandError, runCommandFull, type CommandMeta } from "@/lib/commands";
import { toast, UNDO_MS } from "@/components/Toasts";
import { confetti } from "@/components/Celebrate";

/**
 * Undo, don't confirm. `run` does the command straight away and shows "<done>. Undo" for ten seconds; Undo calls
 * history.undoRun on that command's run, the same mechanism as Settings › Activity. Only for things that stay inside
 * Roadie: sending an email, publishing the website or inviting someone still asks first.
 *
 *   const undo = useUndo();
 *   await undo.run("shows.remove", { id }, { done: "Show archived" }) && router.replace("/shows");
 */
export function useUndo() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run<T = unknown>(name: string, input: unknown, opts: { done: string; key?: string; meta?: CommandMeta; afterUndo?: () => void; sparkle?: boolean }): Promise<T | undefined> {
    setBusy(true); setError(null);
    try {
      const out = await runCommandFull<T>(name, input, opts.meta);
      toast({ key: opts.key ?? `${name}:${out.runId}`, text: opts.done, undoRunId: out.runId, ms: UNDO_MS, ...(opts.afterUndo ? { afterUndo: opts.afterUndo } : {}), ...(opts.sparkle ? { sparkle: true } : {}) });
      if (opts.sparkle) confetti({ big: true });
      return out.result ?? ({} as T);
    } catch (e) {
      setError(e instanceof CommandError || e instanceof Error ? e.message : "Something went wrong");
      return undefined;
    } finally { setBusy(false); }
  }
  return { run, busy, error, setError };
}
