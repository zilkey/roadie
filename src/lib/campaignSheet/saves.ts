/**
 * The campaign sheet's save queue (docs/designs/campaign-sheet section 6, Saving). Each cell edit is one command. Saves to one
 * pitch go one at a time; a pitches.update carries `baseRev` (the newest rev this page knows for the pitch: the last reply's,
 * or the snapshot's when that is newer) so the server refuses an edit to a field someone changed since, and two quick edits
 * on one row never conflict with each other. pitches.move carries no baseRev: Status stays last-in-wins.
 *
 * Each cell keeps what it saved (`patch`, laid over the pitch so the cell shows the new value at once) until the snapshot
 * catches up (its rev reaches the reply's) or the save fails. A conflict holds the edit for Keep mine (resend on the new rev)
 * or Use theirs (drop it). Pure apart from the `send` it is given, so it is tested without React or a server.
 */
import { CommandError, type CommandMeta, type CommandOutcome } from "@/lib/commands";

export interface SaveJob {
  pitchId: string; col: string;
  cmd: "pitches.update" | "pitches.move";
  input: Record<string, unknown>;
  /** The pitch fields it sets, laid over the pitch while it saves. */
  patch: Record<string, unknown>;
  /** For the toast and the cell bar: "Next step", "Wibby Brewing". */
  label: string; name: string;
}
export type CellSaveStatus = "saving" | "saved" | "done" | "failed" | "conflict";
export interface CellSave {
  job: SaveJob; status: CellSaveStatus; seq: number;
  error?: string;
  conflict?: { by: string; field: string; value: unknown; currentRev: number };
  /** The pitch's rev after the save, from the reply; the overlay goes once the snapshot reaches it. */
  savedRev?: number;
  runId?: string;
}
export type Send = (cmd: string, input: unknown, meta: CommandMeta) => Promise<CommandOutcome<unknown>>;

export const cellKey = (pitchId: string, col: string) => `${pitchId}:${col}`;

export class SaveQueue {
  readonly cells = new Map<string, CellSave>();
  private chains = new Map<string, Promise<void>>();
  private revs = new Map<string, number>();
  private seq = 0;
  constructor(private send: Send, private snapshotRev: (pitchId: string) => number | undefined, private changed: () => void,
    private saved: (c: CellSave) => void = () => {}, private newId: () => string = () => crypto.randomUUID()) {}

  /** Queues a save behind the pitch's earlier ones. Resolves when it has landed or failed. */
  enqueue(job: SaveJob, baseRevOverride?: number): Promise<void> {
    const k = cellKey(job.pitchId, job.col);
    const entry: CellSave = { job, status: "saving", seq: ++this.seq };
    this.cells.set(k, entry);
    this.changed();
    const prev = this.chains.get(job.pitchId) ?? Promise.resolve();
    const next = prev.then(() => this.run(k, entry, baseRevOverride));
    this.chains.set(job.pitchId, next);
    return next;
  }

  private baseRev(pitchId: string): number | undefined {
    const a = this.revs.get(pitchId), b = this.snapshotRev(pitchId);
    return a === undefined ? b : b === undefined ? a : Math.max(a, b);
  }

  private async run(k: string, entry: CellSave, override?: number) {
    const { job } = entry;
    const meta: CommandMeta = { clientMutationId: this.newId() };
    if (job.cmd === "pitches.update") { const r = override ?? this.baseRev(job.pitchId); if (r !== undefined) meta.baseRev = r; }
    try {
      const out = await this.send(job.cmd, job.input, meta);
      const rev = out.revs?.[job.pitchId];
      if (rev !== undefined) this.revs.set(job.pitchId, Math.max(rev, this.revs.get(job.pitchId) ?? 0));
      if (this.cells.get(k) !== entry) return; // a newer edit of the same cell took over
      Object.assign(entry, { status: "saved", savedRev: rev, runId: out.runId });
      this.saved(entry);
    } catch (e) {
      if (this.cells.get(k) !== entry) return;
      const ce = e instanceof CommandError ? e : null;
      if (ce?.code === "conflict") {
        const d = (ce.data ?? {}) as { conflicts?: { by?: string; field: string; value: unknown }[]; currentRev?: number };
        const c = d.conflicts?.[0];
        Object.assign(entry, { status: "conflict", error: ce.message, conflict: { by: c?.by ?? "Someone", field: c?.field ?? "", value: c?.value ?? null, currentRev: d.currentRev ?? 0 } });
        if (d.currentRev !== undefined) this.revs.set(job.pitchId, d.currentRev);
      } else {
        Object.assign(entry, { status: "failed", error: ce?.status === 0 ? "You're offline" : e instanceof Error ? e.message : "Not saved" });
      }
    }
    this.changed();
  }

  /** The flash is over: the cell keeps its value (status "done") until the snapshot catches up. */
  settleFlash(k: string) { const c = this.cells.get(k); if (c?.status === "saved") { c.status = "done"; this.changed(); } }

  /** Drops what the snapshot has caught up with (its rev reached the reply's, or the reply had none). */
  prune(): boolean {
    let any = false;
    for (const [k, c] of this.cells) {
      if (c.status !== "done") continue;
      const snap = this.snapshotRev(c.job.pitchId);
      if (c.savedRev === undefined || (snap !== undefined && snap >= c.savedRev)) { this.cells.delete(k); any = true; }
    }
    if (any) this.changed();
    return any;
  }

  retry(k: string) { const c = this.cells.get(k); if (c && (c.status === "failed")) return this.enqueue(c.job); }
  /** Conflict: send mine again on the rev the server has now. */
  keepMine(k: string) { const c = this.cells.get(k); if (c?.status === "conflict") return this.enqueue(c.job, c.conflict?.currentRev); }
  /** Conflict: drop my edit; the cell shows theirs. */
  useTheirs(k: string) { if (this.cells.get(k)?.status === "conflict") { this.cells.delete(k); this.changed(); } }

  /**
   * The pitch fields being saved (or saved and not yet in the snapshot), oldest edit first, so a later one wins. A failed or
   * conflicting edit isn't laid over: the cell shows what the server has, and the cell bar what wasn't saved.
   */
  overlay(pitchId: string): Record<string, unknown> | null {
    const mine = [...this.cells.values()].filter((c) => c.job.pitchId === pitchId && c.status !== "failed" && c.status !== "conflict").sort((a, b) => a.seq - b.seq);
    return mine.length ? Object.assign({}, ...mine.map((c) => c.job.patch)) : null;
  }
}
