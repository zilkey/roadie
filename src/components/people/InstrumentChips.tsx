"use client";
import { useState } from "react";
import { useDragReorder } from "@/lib/drag-reorder";
import { useAct } from "./shared";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A Band Member's instruments as editable chips (admin): click a name to rename, ✕ to remove, + to add, drag to reorder. */
export function InstrumentChips({ musicianId, instruments }: { musicianId: string; instruments: string[] }) {
  const { act, busy, error } = useAct();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [newText, setNewText] = useState("");

  const save = (next: string[]) => act("musicians.update", { id: musicianId, patch: { instruments: next } });
  const dr = useDragReorder((from, to) => {
    const next = [...instruments];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    void save(next);
  });

  function startRename(name: string) { setRenaming(name); setDraft(name); }
  async function commitRename(from: string) {
    const to = draft.trim();
    setRenaming(null);
    if (!to || to === from) return;
    await act("musicians.renameInstrument", { id: musicianId, from, to });
  }
  async function commitAdd() {
    const name = newText.trim();
    setAdding(false); setNewText("");
    if (!name || instruments.some((i) => same(i, name))) return;
    await save([...instruments, name]);
  }

  return (
    <div className="grid gap-1">
      <div className="instr-chips" data-testid="instrument-chips">
        {instruments.map((name, i) => (
          <span key={name} className="chip w" data-testid="instrument-chip" {...dr.row(i)} {...(renaming === name ? {} : dr.handle(i))}>
            {renaming === name ? (
              <input className="instr-input" autoFocus value={draft} aria-label={`Rename ${name}`} data-testid="instrument-rename-input"
                onChange={(e) => setDraft(e.target.value)} onBlur={() => void commitRename(name)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void commitRename(name); } else if (e.key === "Escape") { e.preventDefault(); setRenaming(null); } }} />
            ) : (
              <button type="button" className="instr-name" title="Rename" disabled={busy} onClick={() => startRename(name)}>{name}</button>
            )}
            <button type="button" aria-label={`Remove ${name}`} title={instruments.length <= 1 ? "A band member needs at least one instrument" : "Remove"}
              disabled={busy || instruments.length <= 1} onClick={() => void save(instruments.filter((x) => x !== name))} data-testid="instrument-remove">✕</button>
          </span>
        ))}
        {adding ? (
          <input className="instr-input" autoFocus value={newText} placeholder="Instrument" aria-label="New instrument" data-testid="instrument-add-input"
            onChange={(e) => setNewText(e.target.value)} onBlur={() => { setAdding(false); setNewText(""); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void commitAdd(); } else if (e.key === "Escape") { e.preventDefault(); setAdding(false); setNewText(""); } }} />
        ) : (
          <button type="button" className="chip w instr-add" aria-label="Add instrument" title="Add instrument" disabled={busy} onClick={() => setAdding(true)} data-testid="instrument-add">+</button>
        )}
      </div>
      {error && <span className="s" role="alert" style={{ color: "var(--danger)" }}>{error}</span>}
    </div>
  );
}
