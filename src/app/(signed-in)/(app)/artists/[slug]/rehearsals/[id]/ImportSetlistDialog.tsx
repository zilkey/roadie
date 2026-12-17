"use client";
import { useId, useState } from "react";
import { Dialog, ErrorBox, useCommand, NativeSelect } from "@/components/ui";
import { useCollection } from "@/lib/firestore-hooks";
import { fmtLong, showName } from "@/lib/shows";
import type { Setlist, SetlistTemplate, Show } from "@/schema";

/** "Import from setlist" on a rehearsal: copies a setlist's songs (breaks skipped) into the rehearsal's list, appended or replacing it. */
export default function ImportSetlistDialog({ rehearsalId, songCount }: { rehearsalId: string; songCount: number }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button type="button" className="btn ghost" data-testid="reh-import-setlist" onClick={() => setOpen(true)}>Import from setlist</button>
      <Dialog open={open} onClose={close} title="Import songs from a setlist" testid="imp-dialog" closeTestid="imp-close">
        <ImportForm rehearsalId={rehearsalId} songCount={songCount} close={close} />
      </Dialog>
    </>
  );
}

const plural = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;

/** Mounts each time the dialog opens (Dialog renders its children only while open), so the picks start fresh every time. */
function ImportForm({ rehearsalId, songCount, close }: { rehearsalId: string; songCount: number; close(): void }) {
  const templates = useCollection<SetlistTemplate>("setlistTemplates");
  const showSetlists = useCollection<Setlist>("setlists");
  const shows = useCollection<Show>("shows");
  const { call, error, busy } = useCommand();
  const radioName = useId();
  const [pick, setPick] = useState<string | null>(null); // a source's key: t:<template id> or s:<show id>
  // Per item index in the chosen setlist: false = unticked. Every song starts ticked. Cleared when the setlist changes.
  const [on, setOn] = useState<Record<number, boolean>>({});
  const [mode, setMode] = useState<"append" | "replace">("append");

  // Both kinds in one list, grouped: the band's templates, and the setlists of shows (soonest or most recent first).
  type Source = { key: string; name: string; items: SetlistTemplate["items"]; templateId?: string; showId?: string };
  const tpl: Source[] = [...(templates.rows ?? [])].sort((a, b) => a.name.localeCompare(b.name)).map((t) => ({ key: `t:${t.id}`, name: t.name, items: t.items, templateId: t.id }));
  const showRows = new Map((shows.rows ?? []).map((s) => [s.id, s]));
  const onShows: (Source & { date: string })[] = (showSetlists.rows ?? []).flatMap((sl) => {
    const sh = showRows.get(sl.id);
    return sh && !sh.deletedAt && sl.items.some((i) => i.type === "song") ? [{ key: `s:${sl.id}`, name: `${showName(sh)} · ${fmtLong(sh.date)}`, items: sl.items, showId: sl.id, date: sh.date }] : [];
  }).sort((a, b) => (a.date < b.date ? 1 : -1));
  const loaded = templates.rows !== null && showSetlists.rows !== null && shows.rows !== null;
  const all: Source[] = [...tpl, ...onShows];
  const chosen = all.find((s) => s.key === pick) ?? all[0];
  const songs = (chosen?.items ?? []).flatMap((it, i) => (it.type === "song" && it.songId ? [{ i, songId: it.songId, title: it.title, note: it.note }] : []));
  const ticked = songs.filter((s) => on[s.i] !== false);

  function changeSetlist(key: string) {
    setPick(key);
    setOn({});
  }
  function toggle(i: number) {
    setOn((o) => ({ ...o, [i]: o[i] === false }));
  }

  async function importNow() {
    if (!chosen || ticked.length === 0) return;
    const r = await call("rehearsals.importSetlist", { id: rehearsalId, ...(chosen.showId ? { showId: chosen.showId } : { templateId: chosen.templateId }), songIds: ticked.map((s) => s.songId), mode });
    if (r) close();
  }

  return (
    <>
      {!loaded ? (
        <span className="s">Loading…</span>
      ) : all.length === 0 ? (
        <span className="s">No setlists yet: nothing to import.</span>
      ) : (
        <label className="grid gap-1">
          <span className="lbl">Setlist</span>
          <NativeSelect value={chosen?.key ?? ""} onChange={(e) => changeSetlist(e.target.value)} data-testid="imp-setlist">
            {tpl.length > 0 && <optgroup label="Templates">{tpl.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}</optgroup>}
            {onShows.length > 0 && <optgroup label="Show setlists">{onShows.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}</optgroup>}
          </NativeSelect>
        </label>
      )}

      {chosen && songs.length === 0 && <span className="s">This setlist has no songs.</span>}
      {songs.length > 0 && (
        <fieldset className="grid gap-0 rounded-control border border-line px-4 py-1">
          <legend className="lbl px-1">Songs to bring in</legend>
          {songs.map((s) => (
            <label key={s.i} className="flex min-h-control items-center gap-3 border-b border-line text-sm last:border-b-0" data-testid="imp-song">
              <input type="checkbox" checked={on[s.i] !== false} onChange={() => toggle(s.i)} />
              <span className="min-w-0 grow truncate">{s.title}</span>
              {s.note && <span className="shrink-0 text-xs text-muted">{s.note}</span>}
            </label>
          ))}
        </fieldset>
      )}

      <fieldset className="grid gap-2">
        <legend className="lbl">This rehearsal already has {plural(songCount)}</legend>
        <div className="flex flex-wrap gap-6">
          <label className="flex min-h-control items-center gap-2 text-sm">
            <input type="radio" name={radioName} checked={mode === "append"} onChange={() => setMode("append")} data-testid="imp-mode-append" />
            Add to end
          </label>
          <label className="flex min-h-control items-center gap-2 text-sm">
            <input type="radio" name={radioName} checked={mode === "replace"} onChange={() => setMode("replace")} data-testid="imp-mode-replace" />
            Replace list
          </label>
        </div>
      </fieldset>

      <ErrorBox error={error} />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn ghost" data-testid="imp-cancel" onClick={close}>Cancel</button>
        <button type="button" className="btn acc" data-testid="imp-confirm" disabled={busy || ticked.length === 0} onClick={importNow}>
          Add {plural(ticked.length)}
        </button>
      </div>
    </>
  );
}
