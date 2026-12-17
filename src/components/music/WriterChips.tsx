"use client";
import { useEffect, useRef, useState } from "react";
import { bandMembers } from "@/lib/parts";
import { joinNames, resolveWriters, songWriters, writerNames } from "@/lib/writers";
import type { SongWriter } from "@/schema/songs";
import { Icon } from "@/components/ui/icons";
import { TextInput } from "@/components/ui";

interface Member { id: string; name: string; active?: boolean; archivedAt?: unknown }

/**
 * The song's Written by value: a chip per writer (a band member, or anyone else by name), ✕ to remove, and one box to
 * add: pick a band member from its list or type anyone's name (a band member's name links them). Each change saves the
 * whole list at once (onSave). Members get plain text.
 */
export function WriterChips({ musicians, writers, admin, onSave, saving = false, failed = false }: { musicians: readonly Member[]; writers: unknown; admin: boolean; onSave(writers: SongWriter[]): void; /** The autosave is sending (status "saving"), and whether its last save failed. */ saving?: boolean; failed?: boolean }) {
  // A change shows at once and stays until the saved song has caught up with it. An older save landing in between (two quick
  // changes) must not put the older list back: a ✕ right then would save a list without the newest writer. A song that
  // changes after saving has finished is at least that new, so it takes over even if the server adjusted the list; a failed
  // save puts the song's list back.
  const [mine, setMine] = useState<SongWriter[] | null>(null);
  const saved = JSON.stringify(songWriters(writers));
  const settled = useRef(false);
  useEffect(() => { settled.current = !saving; if (!saving && failed) setMine(null); }, [saving, failed]);
  useEffect(() => { setMine((m) => (m && (settled.current || JSON.stringify(m) === saved) ? null : m)); }, [saved]);
  const list = mine ?? songWriters(writers);
  const [text, setText] = useState("");

  if (!admin) return <span data-testid="field-writers">{joinNames(writerNames(list, musicians)) || "—"}</span>;

  const save = (next: SongWriter[]) => {
    setMine(next);
    settled.current = false;
    onSave(next);
  };
  const add = () => {
    const name = text.trim();
    setText("");
    if (!name) return;
    const r = resolveWriters([...list, name], musicians, list);
    if ("writers" in r && r.writers.length > list.length) save(r.writers);
  };
  const choices = bandMembers(musicians).filter((m) => !list.some((w) => "musicianId" in w && w.musicianId === m.id));
  const label = (w: SongWriter) => writerNames([w], musicians)[0] ?? "Former member";

  return (
    <div className="instr-chips" data-testid="field-writers">
      {list.map((w) => (
        <span key={"musicianId" in w ? w.musicianId : `n:${w.name}`} className="chip w" data-testid="writer-chip" data-member={"musicianId" in w ? "yes" : "no"}>
          <span className="instr-name">{label(w)}</span>
          <button type="button" aria-label={`Remove ${label(w)}`} title="Remove" data-testid="writer-remove" onClick={() => save(list.filter((x) => x !== w))}><Icon name="close" size={16} /></button>
        </span>
      ))}
      <TextInput bare className="instr-input" value={text} placeholder="Add a writer…" aria-label="Add a writer" data-testid="writer-add" list="writer-choices"
        onChange={(e) => {
          // Picking a band member from the list adds them straight away; anything typed waits for Enter.
          const m = choices.find((x) => x.name === e.target.value);
          if (m) { setText(""); save([...list, { musicianId: m.id }]); } else setText(e.target.value);
        }}
        onBlur={add}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } else if (e.key === "Escape") { e.preventDefault(); setText(""); } }} />
      <datalist id="writer-choices">{choices.map((m) => <option key={m.id} value={m.name} />)}</datalist>
    </div>
  );
}
