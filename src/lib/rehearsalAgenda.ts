/**
 * A rehearsal's agenda: its songs and text items ("Warm up", "Talk about the Dec 12 show") in any order. `songs` stays the
 * rehearsal's list of songs (what "last rehearsed" and the recordings read); `agenda` only places them among the text items.
 * A rehearsal with no text items has no agenda: its songs' order is the order.
 */
export type AgendaEntry = { songId: string } | { id: string; text: string };
export type AgendaRow = { kind: "song"; key: string; songId: string } | { kind: "text"; key: string; id: string; text: string };

export const isText = (e: AgendaEntry): e is { id: string; text: string } => !("songId" in e);

/**
 * The agenda as rows: `agenda`'s entries in order, skipping songs the rehearsal no longer has (and repeats), then any song
 * the agenda doesn't place, in `songs` order.
 */
export function agendaRows(songs: readonly { songId: string }[], agenda?: readonly AgendaEntry[]): AgendaRow[] {
  const have = new Set(songs.map((s) => s.songId));
  const seen = new Set<string>();
  const out: AgendaRow[] = [];
  const song = (songId: string) => { seen.add(songId); out.push({ kind: "song", key: `s:${songId}`, songId }); };
  for (const e of agenda ?? []) {
    if (!isText(e)) { if (have.has(e.songId) && !seen.has(e.songId)) song(e.songId); }
    else out.push({ kind: "text", key: `t:${e.id}`, id: e.id, text: e.text });
  }
  for (const s of songs) if (!seen.has(s.songId)) song(s.songId);
  return out;
}

export const entriesOf = (rows: readonly AgendaRow[]): AgendaEntry[] => rows.map((r) => (r.kind === "song" ? { songId: r.songId } : { id: r.id, text: r.text }));

/**
 * Puts `songIds` into the agenda's song places in order, so text items keep their places when only the songs change
 * (Roadie reorders, adds or removes songs). Songs past the last place go at the end; places left over are dropped.
 */
export function reslot(agenda: readonly AgendaEntry[], songIds: readonly string[]): AgendaEntry[] {
  const queue = [...songIds];
  const out: AgendaEntry[] = [];
  for (const e of agenda) {
    if (isText(e)) out.push(e);
    else { const s = queue.shift(); if (s) out.push({ songId: s }); }
  }
  return [...out, ...queue.map((songId) => ({ songId }))];
}

/** The stored agenda: null (cleared) when it has no text items, since then the songs' order says it all. */
export const storedAgenda = (entries: readonly AgendaEntry[]): AgendaEntry[] | null => (entries.some(isText) ? [...entries] : null);

/** A new text item's id. */
export const newItemId = () => `t${Math.random().toString(36).slice(2, 10)}`;
