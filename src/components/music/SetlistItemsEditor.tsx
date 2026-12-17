"use client";
import { useState } from "react";
import Link, { useArtist } from "@/lib/artist";
import { Dialog, IconButton, MoreIcon, NativeSelect, TextArea, TextInput } from "@/components/ui";
import { Menu } from "@/components/Menu";
import { SongSearch } from "./SongSearch";
import { Metronome } from "./Metronome";
import { fmtLen, move, parseLen } from "@/lib/music";
import { fmtInstruments, partsAt, shortNames, type PartMusician } from "@/lib/parts";
import type { SongPart } from "@/schema/songs";
import { useDragReorder } from "@/lib/drag-reorder";
import type { SetlistItem } from "@/schema";
import type { z } from "zod";
import type { SongRow } from "./common";
import { useTransitionsPref } from "./useTransitionsPref";
import { fmtChange, transitionAt } from "@/lib/transitions";
import { runCommand } from "@/lib/commands";
import { Icon } from "@/components/ui/icons";

export type SetlistItemT = z.infer<typeof SetlistItem>;

const DEFAULT_BREAK_TITLE = "Break";
const DEFAULT_BREAK_LEN = "15:00";

/**
 * A break's title or length, click to edit: the value is a button until clicked, then an input that commits on Enter
 * or blur and drops the change on Escape. `parse` turns the typed text into the stored value (undefined = invalid: keep
 * the old one). The input is its own drag source that swallows drags, so selecting text in it never reorders the row.
 */
function BreakField({ value, display, parse, commit, label, testid, className }: {
  value: string; display: React.ReactNode; parse(s: string): string | number | undefined; commit(v: string | number): void; label: string; testid: string; className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const done = () => { if (draft == null) return; const v = parse(draft); if (v !== undefined && v !== value) commit(v); setDraft(null); };
  if (draft == null) {
    return <button type="button" className={`rounded-control px-1 text-left hover:bg-divider ${className ?? ""}`} aria-label={`Edit ${label}`} data-testid={testid} onClick={() => setDraft(value)}>{display}</button>;
  }
  return (
    <TextInput autoFocus className={`input !h-8 ${className ?? ""}`} value={draft} aria-label={label} data-testid={`${testid}-input`} draggable
      onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onChange={(e) => setDraft(e.target.value)} onBlur={done}
      onKeyDown={(e) => { if (e.key === "Enter") done(); else if (e.key === "Escape") setDraft(null); }} />
  );
}

/**
 * The band's notes for a transition: a textarea that saves when it loses focus (not on every key, so typing doesn't send
 * a save per letter). Like BreakField's input it swallows drags, so selecting text never reorders the row.
 */
function TransitionNote({ value, commit, label }: { value: string; commit(v: string): void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <TextArea className="sl-trans-note" rows={1} placeholder="What the band does…" aria-label={label} data-testid="transition-note-input"
      value={draft ?? value} draggable onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (draft != null && draft.trim() !== value.trim()) commit(draft.trim()); setDraft(null); }}
      onKeyDown={(e) => { if (e.key === "Escape") { setDraft(null); (e.target as HTMLTextAreaElement).blur(); } }} />
  );
}

/**
 * "Make default": saves this transition note on the song (songs.update defaultTransition), so the song starts with it the
 * next time someone adds it to a setlist by hand. Only for a library song with a note; once the note is the song's default
 * it says so instead.
 */
function DefaultTransition({ note, song }: { note: string; song?: SongRow }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!song || !note) return null;
  if ((song.defaultTransition ?? "").trim() === note) return <span className="s" data-testid="transition-is-default">The song's default transition</span>;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn ghost sm justify-self-start" disabled={busy} data-testid="transition-make-default"
        onClick={async () => {
          setBusy(true); setErr(null);
          try { await runCommand("songs.update", { id: song.id, patch: { defaultTransition: note } }); }
          catch (e) { setErr((e as Error).message); }
          finally { setBusy(false); }
        }}>Make default transition</button>
      {err && <span className="s" style={{ color: "var(--danger)" }}>{err}</span>}
    </span>
  );
}

/**
 * This setlist's own parts for one song: per lineup member, the song's part (the default) or their own pick of
 * instruments / Not playing. Picking the song's part again clears the override; the server also drops one equal to it.
 */
function PartsEditor({ song, plays, musicians, onChange }: { song?: SongRow; plays?: SongPart[]; musicians: PartMusician[]; onChange(next: SongPart[] | undefined): void }) {
  const songParts = partsAt(song?.parts, undefined, musicians);
  const set = (id: string, instruments: string[] | null) => {
    const rest = (plays ?? []).filter((p) => p.musicianId !== id);
    const next = instruments ? [...rest, { musicianId: id, instruments }] : rest;
    onChange(next.length ? next : undefined);
  };
  return (
    <ul className="grid gap-3" data-testid="parts-dialog-rows">
      {musicians.map((m) => {
        const own = plays?.find((p) => p.musicianId === m.id);
        const def = songParts.get(m.id);
        const cur = own ? partsAt(undefined, [own], [m]).get(m.id) ?? [] : def;
        const on = (i: string) => !!own && (cur ?? []).includes(i);
        const toggle = (i: string) => {
          const base = own ? cur ?? [] : [];
          const next = base.includes(i) ? base.filter((x) => x !== i) : m.instruments.filter((x) => x === i || base.includes(x));
          set(m.id, next.length ? next : null);
        };
        return (
          <li key={m.id} className="grid gap-2" data-testid="parts-row" data-musician={m.name}>
            <b className="text-sm">{m.name}</b>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="pick" aria-pressed={!own} data-testid="parts-song" onClick={() => set(m.id, null)}>
                Song's{def ? ` (${fmtInstruments(def)})` : " (not set)"}
              </button>
              {m.instruments.map((i) => (
                <button key={i} type="button" className="pick" aria-pressed={on(i)} data-testid="parts-chip" onClick={() => toggle(i)}>{i}</button>
              ))}
              <button type="button" className="pick" aria-pressed={!!own && !own.instruments.length} data-testid="parts-none" onClick={() => set(m.id, [])}>Not playing</button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** "0:45"; a transition's own estimate, else the default shown muted. */
function TransitionTime({ value, fallback, admin, commit, label }: { value?: number; fallback: number; admin: boolean; commit(v: number | undefined): void; label: string }) {
  const shown = <span className={`tabular-nums text-sm${value == null ? " text-muted" : ""}`} data-testid="transition-sec">{fmtLen(value ?? fallback)}</span>;
  if (!admin) return shown;
  return <BreakField value={value == null ? "" : fmtLen(value)} display={shown} label={label} testid="transition-time" className="tabular-nums text-sm !w-20"
    parse={(t) => (t.trim() === "" ? "" : parseLen(t))} commit={(v) => commit(v === "" ? undefined : Number(v))} />;
}

/**
 * What the server needs: songs by id (it fills title, length, key), breaks with their own title and length.
 * An off-library song (a one-off with no song behind it) has nothing to look up, so it carries its own title,
 * length and key -- dropping them here would blank the song's name on the next save.
 */
export const itemsPayload = (items: SetlistItemT[]) => items.map((i) => {
  const alts = {
    ...(i.alts?.length ? { alts: i.alts.map((a) => ({ songId: a.songId })) } : {}),
    ...(i.type === "song" && i.transitionNote?.trim() ? { transitionNote: i.transitionNote } : {}),
    ...(i.type === "song" && i.transitionSec != null ? { transitionSec: i.transitionSec } : {}),
    ...(i.type === "song" && i.songId && i.plays?.length ? { plays: i.plays } : {}),
  };
  if (i.type === "break") {
    return { type: "break", title: i.title, ...(i.lengthSec != null ? { lengthSec: i.lengthSec } : {}), ...(i.note ? { note: i.note } : {}) };
  }
  if (!i.songId) {
    return { type: "song", title: i.title, ...(i.lengthSec != null ? { lengthSec: i.lengthSec } : {}), ...(i.key ? { key: i.key } : {}), ...(i.note ? { note: i.note } : {}), ...alts };
  }
  return { type: "song", songId: i.songId, ...(i.note ? { note: i.note } : {}), ...alts };
});

/**
 * The ordered list of songs and breaks, shared by the template editor and a show's Setlist tab: drag to reorder, remove,
 * add a song, add a break (its name and length are click-to-edit on the row), and pin alternates to a song (Alt opens a song search). An alternate lives on its song's item,
 * so it drags with it, and it never counts toward the time. Stateless about saving: every change calls `onChange(next)` with the whole new list.
 * Every song (and alternate) with a tempo gets its metronome button.
 * `bpm` shows each song's tempo before its time, read live from the song (items don't carry a copy).
 * "Show transitions" (a per-user switch) adds an indented section above every song that follows another item: what changes
 * from the song above (the artist's song fields marked In setlists) and the band's notes. The notes live on the lower song's
 * item (transitionNote), so they drag with it. After a break there is nothing to compare, so it's notes only.
 */
export function SetlistItemsEditor({ items, onChange, songs, admin, empty = "Nothing in this setlist yet.", bpm = false, musicians = [], lineup, transitionSec = 30 }: {
  items: SetlistItemT[]; onChange(next: SetlistItemT[]): void; songs: SongRow[]; admin: boolean; empty?: string; bpm?: boolean;
  /** The band members (bandMembers) and who is on this show (its personnel; a template: everyone): who-plays changes and the Parts dialog. */
  musicians?: PartMusician[]; lineup?: string[];
  /** The default seconds for a transition with no estimate of its own (the show's transitionSec). */
  transitionSec?: number;
}) {
  const [songId, setSongId] = useState("");
  const [breakTitle, setBreakTitle] = useState(DEFAULT_BREAK_TITLE);
  const [breakLen, setBreakLen] = useState(DEFAULT_BREAK_LEN);
  const [altFor, setAltFor] = useState<number | null>(null);
  const [partsFor, setPartsFor] = useState<number | null>(null);
  const onShow = lineup ? musicians.filter((m) => lineup.includes(m.id)) : musicians;
  const names = shortNames(musicians);
  const setItem = (i: number, p: Partial<SetlistItemT>) => onChange(items.map((it, j) => {
    if (j !== i) return it;
    const next: SetlistItemT = { ...it, ...p };
    for (const k of Object.keys(p) as (keyof SetlistItemT)[]) if (p[k] === undefined) delete next[k];
    return next;
  }));
  /** "Jeff: Bass" for each lineup member this item overrides, or "" when it has none. */
  const overrideText = (it: SetlistItemT) => {
    if (!it.plays?.length || !it.songId) return "";
    const own = partsAt(undefined, it.plays, onShow);
    return onShow.filter((m) => own.has(m.id)).map((m) => `${names.get(m.id)}: ${fmtInstruments(own.get(m.id)!)}`).join(" · ");
  };
  const showTr = useTransitionsPref();
  const artist = useArtist();
  const trFields = (artist.doc?.songFields ?? []).filter((f) => f.inSetlists);
  const setNote = (i: number, note: string) => onChange(items.map((it, j) => {
    if (j !== i) return it;
    const { transitionNote: _old, ...rest } = it;
    return note ? { ...rest, transitionNote: note } : rest;
  }));
  const reorder = (from: number, to: number) => { const next = move(items, from, to); if (next !== items) onChange(next); };
  const dr = useDragReorder(reorder);
  const pickable = songs.filter((s) => s.status === "active" || s.status === "learning").sort((a, b) => a.title.localeCompare(b.title));
  const songBpm = (i: SetlistItemT) => (i.type === "song" && i.songId ? songs.find((s) => s.id === i.songId)?.bpm : undefined);
  const songTitle = (i: SetlistItemT) => (i.type === "song" ? songs.find((s) => s.id === i.songId)?.title ?? i.title : i.title);
  const altTitle = (a: { songId: string; title: string }) => songs.find((s) => s.id === a.songId)?.title ?? a.title;
  const patch = (i: number, alts: SetlistItemT["alts"]) => onChange(items.map((it, j) => {
    if (j !== i) return it;
    const { alts: _old, ...rest } = it;
    return alts?.length ? { ...rest, alts } : rest;
  }));
  const addAlt = (songId: string) => {
    const s = songs.find((x) => x.id === songId);
    if (altFor == null || !s) return;
    patch(altFor, [...(items[altFor].alts ?? []), { songId: s.id, title: s.title, ...(s.key ? { key: s.key } : {}) }]);
    setAltFor(null);
  };
  const altItem = altFor != null ? items[altFor] : undefined;
  const setBreak = (i: number, p: Partial<Pick<SetlistItemT, "title" | "lengthSec">>) => onChange(items.map((it, j) => (j === i ? { ...it, ...p } : it)));

  return (
    <div className="card">
      {items.length > 1 && (
        <label className="flex min-h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={showTr.on} onChange={(e) => showTr.set(e.target.checked)} data-testid="show-transitions" />
          Show transitions
        </label>
      )}
      <ol className="grid gap-2" data-testid="setlist-items">
        {items.length === 0 && <li className="s">{empty}</li>}
        {items.map((it, i) => (
          <li key={`${i}-${it.songId ?? it.title}`} className="grid gap-2" data-testid={`item-${i}`}
            data-kind={it.type} data-nolen={it.type === "song" && !it.lengthSec ? "1" : undefined}
            {...(admin ? { ...dr.row(i), ...dr.handle(i) } : {})}>
            {showTr.on && (() => {
              const tr = transitionAt(items, i, songs, trFields, { musicians, lineup });
              if (!tr) return null;
              return (
                <div className="sl-trans mx-6 grid gap-1 rounded-control px-3 py-2 text-sm" data-testid="item-transition">
                  {!tr.afterBreak && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="sl-trans-tag">Transition</span>
                      <TransitionTime value={it.transitionSec} fallback={transitionSec} admin={admin} label={`Transition time into ${songTitle(it)}`}
                        commit={(v) => setItem(i, { transitionSec: v })} />
                    </div>
                  )}
                  {tr.changes.length
                    ? <ul className="grid gap-0.5">{tr.changes.map((c) => <li key={c.fieldId} data-testid="transition-change">{fmtChange(c)}</li>)}</ul>
                    : <span className="s" data-testid="transition-none">{tr.afterBreak ? "After the break" : "No changes"}</span>}
                  {admin
                    ? <>
                        <TransitionNote value={tr.note} commit={(v) => setNote(i, v)} label={`Transition into ${songTitle(it)}`} />
                        <DefaultTransition note={tr.note} song={it.songId ? songs.find((s) => s.id === it.songId) : undefined} />
                      </>
                    : tr.note && <p className="whitespace-pre-wrap" data-testid="transition-note">{tr.note}</p>}
                </div>
              );
            })()}
            <div className={`sl-row grid gap-2 rounded-control border p-2${it.type === "break" ? " break" : !it.lengthSec ? " nolen" : ""}`}>
            <div className="flex items-center gap-2">
            {admin && <span className="cursor-grab select-none text-muted" aria-hidden data-testid="item-grip">⋮⋮</span>}
            <span className="min-w-0 flex-1 truncate">
              {it.type === "song" && it.songId ? <Link href={`/songs/${it.songId}`} className="font-semibold" data-testid="item-title">{songTitle(it)}</Link>
                : it.type === "break" && admin ? <BreakField value={it.title} display={<span className="italic">{it.title}</span>} label="Break name" testid="item-title" parse={(s) => s.trim() || undefined} commit={(v) => setBreak(i, { title: String(v) })} />
                : <span className="italic" data-testid="item-title">{it.title}</span>}
              {it.key && <span className="s"> · {it.key}</span>}
              {overrideText(it) && <span className="block truncate text-xs text-muted" data-testid="item-plays">{overrideText(it)} <i>· overridden</i></span>}
            </span>
            {bpm && songBpm(it) != null && <span className="s tabular-nums" data-testid="item-bpm">{songBpm(it)} bpm</span>}
            {it.type === "song" && it.songId && <Metronome id={it.songId} bpm={songBpm(it)} title={songTitle(it)} />}
            {it.type === "break" && admin
              ? <BreakField value={fmtLen(it.lengthSec ?? 0)} display={fmtLen(it.lengthSec ?? 0)} label="Break length" testid="item-len" className="tabular-nums text-sm !w-20" parse={parseLen} commit={(v) => setBreak(i, { lengthSec: Number(v) })} />
              : <span className="tabular-nums text-sm" data-testid="item-len">{fmtLen(it.lengthSec ?? 0)}</span>}
            {admin && (
              <span className="flex items-center gap-1">
                {it.type === "song" && (
                  <Menu label={`More for ${songTitle(it)}`} testid="item" triggerClass="icon-btn" trigger={<MoreIcon />}
                    items={[
                      ...(it.songId && onShow.length > 0 ? [{ key: "parts", label: "Who plays…", testid: "item-parts", onSelect: () => setPartsFor(i) }] : []),
                      { key: "alt", label: "Add an alternate…", testid: "item-alt", onSelect: () => setAltFor(i) },
                    ]} />
                )}
                <IconButton label={`Remove ${songTitle(it)}`} testid="item-remove" onClick={() => onChange(items.filter((_, j) => j !== i))}><Icon name="close" size={16} /></IconButton>
              </span>
            )}
            </div>
            {it.alts?.length ? (
              <ul className="grid gap-1" data-testid="item-alts">
                {it.alts.map((a, k) => (
                  <li key={a.songId} className="sl-alt ml-6 flex items-center gap-2 rounded-control border px-2 py-1 text-sm" data-testid="alt">
                    <span className="sl-alt-tag">Alt</span>
                    <span className="min-w-0 flex-1 truncate">
                      <Link href={`/songs/${a.songId}`} className="font-semibold" data-testid="alt-title">{altTitle(a)}</Link>
                      {a.key && <span className="s"> · {a.key}</span>}
                    </span>
                    <Metronome id={a.songId} bpm={songs.find((s) => s.id === a.songId)?.bpm} title={altTitle(a)} />
                    {admin && <IconButton label={`Remove alternate ${altTitle(a)}`} testid="alt-remove" onClick={() => patch(i, it.alts!.filter((_, j) => j !== k))}><Icon name="close" size={16} /></IconButton>}
                  </li>
                ))}
              </ul>
            ) : null}
            </div>
          </li>
        ))}
      </ol>

      <Dialog open={partsFor != null && !!items[partsFor]} onClose={() => setPartsFor(null)} title={partsFor != null && items[partsFor] ? `Who plays ${songTitle(items[partsFor])}` : "Who plays"} testid="parts-dialog">
        {partsFor != null && items[partsFor] && (
          <>
            <p className="s">This show only. The song's own parts are on its page.</p>
            <PartsEditor song={songs.find((s) => s.id === items[partsFor].songId)} plays={items[partsFor].plays} musicians={onShow}
              onChange={(plays) => setItem(partsFor, { plays })} />
            <div className="flex justify-end">
              <button type="button" className="btn acc" data-testid="parts-done" onClick={() => setPartsFor(null)}>Done</button>
            </div>
          </>
        )}
      </Dialog>

      <Dialog open={altItem != null} onClose={() => setAltFor(null)} title={altItem ? `Alternate for ${songTitle(altItem)}` : "Alternate"} testid="alt-dialog">
        {altItem && (
          <>
            <SongSearch songs={pickable} exclude={[...(altItem.songId ? [altItem.songId] : []), ...(altItem.alts ?? []).map((a) => a.songId)]} onAdd={addAlt} testid="alt-search" />
            <div className="flex justify-end">
              <button type="button" className="btn ghost" data-testid="alt-cancel" onClick={() => setAltFor(null)}>Cancel</button>
            </div>
          </>
        )}
      </Dialog>

      {admin && (
        <div className="grid gap-2 border-t border-divider pt-3">
          <div className="flex gap-2">
            <NativeSelect value={songId} onChange={(e) => setSongId(e.target.value)} aria-label="Song to add" data-testid="add-song-select">
              <option value="">Pick a song…</option>
              {pickable.map((s) => <option key={s.id} value={s.id}>{s.title}{s.key ? ` · ${s.key}` : ""}</option>)}
            </NativeSelect>
            <button className="btn ghost" disabled={!songId} data-testid="add-song-item" onClick={() => {
              const s = songs.find((x) => x.id === songId)!;
              setSongId("");
              // A song added by hand starts with its default transition (the song's "Make default" note), if it has one.
              onChange([...items, { type: "song", songId: s.id, title: s.title, lengthSec: s.lengthSec, key: s.key, ...(s.defaultTransition?.trim() ? { transitionNote: s.defaultTransition.trim() } : {}) }]);
            }}>+ Song</button>
          </div>
          <div className="flex items-center gap-3 text-xs text-muted" aria-hidden="true">
            <span className="h-px flex-1 bg-divider" />OR…<span className="h-px flex-1 bg-divider" />
          </div>
          <div className="flex gap-2">
            <TextInput value={breakTitle} onChange={(e) => setBreakTitle(e.target.value)} aria-label="Break name" data-testid="break-title" />
            <TextInput className="!w-24" value={breakLen} onChange={(e) => setBreakLen(e.target.value)} aria-label="Break length" data-testid="break-len" />
            <button className="btn ghost" data-testid="add-break" onClick={() => onChange([...items, { type: "break", title: breakTitle.trim() || DEFAULT_BREAK_TITLE, lengthSec: parseLen(breakLen) ?? 900 }])}>+ Break</button>
          </div>
        </div>
      )}
    </div>
  );
}
