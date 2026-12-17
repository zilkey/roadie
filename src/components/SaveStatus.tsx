"use client";
import { useEffect, useState } from "react";
import { runCommand } from "@/lib/commands";
import { UNDO_MS } from "@/components/Toasts";
import type { SaveState } from "@/lib/autosave";

export interface SaveStatusProps {
  status: SaveState; error?: string | null;
  conflict?: { message: string } | null;
  onKeepMine?(): void; onUseTheirs?(): void;
  /** Wording for the saved state ("Draft saved" for drafts). */
  savedLabel?: string;
  /** The run of the save just made: "Saved · Undo" offers history.undoRun on it for the usual undo window, then fades to plain "Saved". */
  undoRunId?: string | null;
}

/** The small "Saving… / Saved / Offline · will save / error" label next to an autosaving record. */
export function SaveStatus({ status, error, conflict, onKeepMine, onUseTheirs, savedLabel = "Saved", undoRunId }: SaveStatusProps) {
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!undoRunId || savedLabel !== "Saved") return;
    setOpen(undoRunId); setNote(null);
    const h = setTimeout(() => setOpen(null), UNDO_MS);
    return () => clearTimeout(h);
  }, [undoRunId, savedLabel]);
  async function undo() {
    const id = open; if (!id) return;
    setOpen(null);
    try {
      const r = await runCommand<{ reverted: unknown[] }>("history.undoRun", { runId: id });
      setNote(r.reverted.length ? "Undone" : "Not undone: changed again since");
    } catch { setNote("Couldn't undo"); }
  }
  if (status === "conflict" && conflict) {
    return (
      <span className="save-status bad" data-testid="save-status" data-state="conflict" role="alert">
        {conflict.message}
        {onKeepMine && <button type="button" className="btn ghost sm" data-testid="conflict-keep" onClick={onKeepMine}>Keep mine</button>}
        {onUseTheirs && <button type="button" className="btn ghost sm" data-testid="conflict-theirs" onClick={onUseTheirs}>Use theirs</button>}
      </span>
    );
  }
  const text = status === "saving" ? "Saving…" : status === "saved" ? savedLabel : status === "offline" ? "Offline · will save" : status === "error" ? `Not saved: ${error ?? "error"}` : "";
  return (
    <span className={`save-status ${status === "saved" ? "ok" : status === "error" ? "bad" : ""}`} data-testid="save-status" data-state={status} aria-live="polite">
      {status === "saved" && note ? note : text}
      {status === "saved" && open && !note && <>{" · "}<button type="button" className="save-undo" data-testid="save-undo" onClick={() => void undo()}>Undo</button></>}
    </span>
  );
}
