"use client";
import { plural } from "@/lib/format";
import Link, { useArtist, useArtistRouter as useRouter } from "@/lib/artist";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button, Dialog, EmptyState, ErrorBox, ListView, PageHeader, SearchBox, StatusBadge, TabBar, useCommand, useTabParam, type ListColumn, type ListGroup } from "@/components/ui";
import { DraftsStrip, NewRecordButton } from "@/components/drafts/RecordDraft";
import { useProfile } from "@/lib/auth";
import { defaultKeep, fmtLen, mimeGroup, refsLabel, songRefs, STATUS_LABEL, STATUS_ORDER, type SongStatus } from "@/lib/music";
import { SONG_TONE, useMusic, type SongRow } from "@/components/music/common";
import { songWriters, writerNames } from "@/lib/writers";
import { useCollection } from "@/lib/firestore-hooks";
import type { ReleaseTrack } from "@/schema";
import { WelcomeEmpty } from "@/components/WelcomeEmpty";

export default function SongsPage() {
  return <Suspense fallback={null}><Songs /></Suspense>;
}

type SegKey = "active" | "learning" | "retired" | "unlinked" | "writing";
// Unlinked cuts across statuses: every song with no Drive file yet (a Spotify/YouTube/web link doesn't count), to work through by hand.
// Writing (songs still being written) is last, and a song there is never "unlinked": it isn't finished enough to need files.
const SEGS: [SegKey, string][] = [["active", "Playing"], ["learning", "Learning"], ["retired", "Retired"], ["unlinked", "Unlinked"], ["writing", "Writing"]];
const SEG_KEYS = SEGS.map(([k]) => k);
const isSeg = (k: string | null): k is SegKey => SEGS.some(([s]) => s === k);
/** `linked`: ids of songs with a Drive file. */
const inSeg = (s: { id: string; status: string }, k: SegKey, linked: Set<string | undefined>) => (k === "unlinked" ? s.status !== "writing" && !linked.has(s.id) : s.status === k);

const SONG_GROUPS: ListGroup<SongRow>[] = [
  { key: "status", label: "Status", of: (s) => ({ key: s.status, label: STATUS_LABEL[s.status as SongStatus] ?? s.status, sort: String(STATUS_ORDER.indexOf(s.status as SongStatus)) }) },
  { key: "key", label: "Key", of: (s) => ({ key: s.key || "none", label: s.key || "No key", sort: s.key ? s.key : "~" }) },
];

function DocIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" />
    </svg>
  );
}

function Songs() {
  const params = useSearchParams();
  const router = useRouter();
  const p = useProfile();
  const admin = p.role === "admin";
  const m = useMusic();
  // The artist's song fields ticked "In table" (Admin > Custom fields), in the artist's order, between Time and Lyrics.
  const cols = (useArtist().doc?.songFields ?? []).filter((f) => f.inTable);
  const { call, error, busy } = useCommand();
  const [seg, setSeg] = useTabParam<SegKey>(SEG_KEYS);
  // Older links used ?seg=writing: land on the same tab.
  const segParam = params.get("seg");
  useEffect(() => { if (isSeg(segParam) && !params.get("tab")) router.replace(segParam === "active" ? "/songs" : `/songs?tab=${segParam}`); }, [segParam]); // eslint-disable-line react-hooks/exhaustive-deps
  const [q, setQ] = useState("");
  const setlistParam = params.get("setlist");
  // Admins tick songs to merge duplicates. The ticks live apart from the search and the tabs, so filtering never clears them.
  const [ticked, setTicked] = useState<string[]>([]);
  const [merging, setMerging] = useState(false);

  // Slice 4 links here as /songs?setlist=ID: go to the real setlist page.
  useEffect(() => { if (setlistParam) router.replace(`/setlists/${setlistParam}`); }, [setlistParam, router]);

  const playable = useMemo(() => new Set(m.files.filter((f) => ["audio", "video"].includes(mimeGroup(f.mimeType))).map((f) => f.songId)), [m.files]);
  const linked = useMemo(() => new Set(m.files.filter((f) => f.driveFileId).map((f) => f.songId)), [m.files]);
  const songs = useMemo(() => {
    const t = q.trim().toLowerCase();
    return m.songs.filter((s) => inSeg(s, seg, linked) && (!t || s.title.toLowerCase().includes(t) || writerNames(songWriters(s.writers), m.musicians).some((n) => n.toLowerCase().includes(t)))).sort((a, b) => a.title.localeCompare(b.title));
  }, [m.songs, m.musicians, linked, seg, q]);
  const picked = useMemo(() => m.songs.filter((x) => ticked.includes(x.id)), [m.songs, ticked]);
  const toggle = (id: string) => setTicked((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));
  const count = (k: SegKey) => m.songs.filter((s) => inSeg(s, k, linked)).length;

  if (setlistParam) return <div className="s">Opening setlist…</div>;

  // No songs at all: only the welcome card, none of the segments or search.
  if (!m.loading && m.songs.length === 0) {
    return (
      <WelcomeEmpty section="songs" variant={2} title="Welcome to Songs!"
        body="Everything we play, with its key and length. Charts and recordings, and the songs we're learning or just thinking about, all live here too."
        actions={admin ? <NewRecordButton kind="songs" testid="add-song-btn" /> : undefined}>
        <ErrorBox error={error} />
      </WelcomeEmpty>
    );
  }

  type Row = (typeof songs)[number];
  const dash = <span className="dash">—</span>;
  const update = (s: Row, patch: Record<string, unknown>) => ({ cmd: "songs.update", input: { id: s.id, patch } });
  const columns: ListColumn<Row>[] = [
    ...(admin ? ([{ key: "sel", header: "", label: "Select", priority: "detail", hideInCard: true, className: "sel", fixed: true, width: 44, grid: false, // the grid selects by its row number (onPicked)
      cell: (s) => <input type="checkbox" className="h-[18px] w-[18px]" checked={ticked.includes(s.id)} onChange={() => toggle(s.id)} aria-label={`Select ${s.title}`} data-testid={`song-pick-${s.id}`} /> }] as ListColumn<Row>[]) : []),
    { key: "title", header: "Title", priority: "title", className: "name", text: (s) => s.title, width: 260,
      cell: (s) => <><Link href={`/songs/${s.id}`} className="nm">{s.title}</Link>{playable.has(s.id) && <span className="ml-2 text-muted" title="Has a recording">♪</span>}</> },
    { key: "status", header: "Status", priority: "status", className: "nw", text: (s) => STATUS_LABEL[s.status as SongStatus] ?? s.status,
      cell: (s) => <StatusBadge status={s.status} tone={SONG_TONE[s.status]} label={STATUS_LABEL[s.status as SongStatus] ?? s.status} />,
      edit: { kind: "pick", options: STATUS_ORDER.map((k) => [k, STATUS_LABEL[k]] as const), clearable: false, can: () => admin, value: (s) => s.status, save: (s, v) => (v && v !== s.status ? update(s, { status: v }) : null) } },
    { key: "key", header: "Key", priority: 1, className: "nw", text: (s) => s.key ?? "", cell: (s) => s.key || dash, width: 90,
      edit: { kind: "text", can: () => admin, value: (s) => s.key ?? "", save: (s, v) => (v.trim() === (s.key ?? "") ? null : update(s, { key: v.trim() || null })) } },
    { key: "bpm", header: "BPM", align: "end", priority: 2, text: (s) => (s.bpm ? String(s.bpm) : ""), cell: (s) => s.bpm ?? dash, width: 80,
      edit: { kind: "text", can: () => admin, value: (s) => (s.bpm ? String(s.bpm) : ""), save: (s, v) => { const n = v.trim() === "" ? null : Number(v); return n !== null && (!Number.isInteger(n) || n < 20 || n > 400) || n === (s.bpm ?? null) ? null : update(s, { bpm: n }); } } },
    { key: "len", header: "Time", align: "end", priority: "detail", text: (s) => (s.lengthSec ? fmtLen(s.lengthSec) : ""), cell: (s) => (s.lengthSec ? fmtLen(s.lengthSec) : dash), width: 80 },
    ...cols.map((f): ListColumn<Row> => ({ key: `cf-${f.id}`, header: f.label, title: f.description, priority: "detail", className: "nw", cell: (s) => s.fields?.find((v) => v.fieldId === f.id)?.value || dash })),
    { key: "lyrics", header: "Lyrics", priority: "detail", className: "nw", text: (s) => (s.lyricsDoc ? "Lyrics" : ""), cell: (s) => (s.lyricsDoc
      ? <a href={s.lyricsDoc.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 font-semibold text-accent-text no-underline" aria-label={`Lyrics for ${s.title} (opens doc)`}><DocIcon />Lyrics</a>
      : dash) },
  ];
  const newSong = admin ? <NewRecordButton kind="songs" testid="add-song-btn" extra={seg === "writing" ? { writing: true } : undefined} /> : undefined;

  return (
    <div className="grid gap-6" data-testid="songs-page">
      <PageHeader title="Songs" center primary={newSong} />
      {admin && <DraftsStrip kind="songs" />}
      <TabBar<SegKey> testid="songs-seg" label="Songs" value={seg} onChange={setSeg}
        options={SEGS.map(([k, label]) => [k, m.loading ? label : `${label} · ${count(k)}`])} />
      {admin && picked.length >= 2 && (
        <div className="card hi flex flex-wrap items-center gap-3" data-testid="songs-selection">
          <b>{plural(picked.length, "song")} selected</b>
          <Button variant="primary" onClick={() => setMerging(true)} testid="songs-merge">Merge</Button>
          <Button onClick={() => setTicked([])} testid="songs-clear">Clear</Button>
        </div>
      )}
      <ListView<Row> pageKey="songs" noun="songs" toolbar={<SearchBox value={q} onChange={setQ} placeholder="Search songs…" label="Filter songs" testid="songs-filter" />} groups={SONG_GROUPS} label="Songs" testid="songs-list" rows={songs} columns={columns} loading={m.loading} rowKey={(s) => s.id} rowTestid={(s) => `song-${s.id}`} rowHref={(s) => `/songs/${s.id}`} onPicked={setTicked}
        empty={<EmptyState compact={!!q} testid="songs-list" title={q ? "No songs match." : "Nothing here yet."} action={!q ? newSong : undefined} />} />
      <ErrorBox error={error} />
      {admin && merging && <MergeSongs picked={picked} onClose={() => setMerging(false)} onDone={(id) => { setMerging(false); setTicked([]); router.push(`/songs/${id}`); }} />}
    </div>
  );
}

/** "Merge {n} songs into one": pick the song to keep (default: the one with the most hanging off it); the others fold into it. */
function MergeSongs({ picked, onClose, onDone }: { picked: SongRow[]; onClose(): void; onDone(keepId: string): void }) {
  const m = useMusic();
  const tracks = useCollection<ReleaseTrack>("tracks", { group: true });
  const { call, error, busy, setError } = useCommand();
  const refs = (id: string) => songRefs(id, { files: m.files, lists: [...m.setlists, ...m.templates], rehearsals: m.rehearsals, tracks: tracks.rows ?? [] });
  const loaded = !m.loading && !tracks.loading;
  // Until the person picks one, the song with the most references is kept. No default while the references are still
  // being counted: with every count at zero the first song was ticked, then the tick jumped to another once they loaded.
  const [chosen, setChosen] = useState<string | null>(null);
  const keepId = chosen ?? (loaded ? defaultKeep(picked, refs).id : null);
  async function merge() {
    if (!keepId) return;
    const r = await call("songs.merge", { keepId, mergeIds: picked.filter((x) => x.id !== keepId).map((x) => x.id) });
    if (r) onDone(keepId);
  }
  return (
    <Dialog open onClose={onClose} title={`Merge ${picked.length} songs into one`} testid="merge-songs-dialog">
      <fieldset className="grid gap-2" data-testid="merge-keep">
        <legend className="lbl">Keep</legend>
        {picked.map((x) => (
          <label key={x.id} className="opt" data-testid={`merge-keep-${x.id}`}>
            <input type="radio" name="merge-keep" checked={keepId === x.id} onChange={() => setChosen(x.id)} data-testid={`merge-keep-radio-${x.id}`} />
            <span className="grid"><b>{x.title}</b><span className="s">{STATUS_LABEL[x.status as SongStatus]} · {loaded ? refsLabel(refs(x.id)) : "Counting…"}</span></span>
          </label>
        ))}
      </fieldset>
      <p className="s" data-testid="merge-what">
        The kept song keeps its title, key, BPM, length and status; anything it has blank is filled in from the others. Notes, writers and custom fields are combined, and the kept song&apos;s value wins where both have one.
        Files, setlists, rehearsals and releases move to it, and the other {picked.length === 2 ? "song is" : "songs are"} archived. You can undo it from History.
      </p>
      <ErrorBox error={error} />
      <div className="flex flex-wrap gap-2">
        <button className="btn acc" disabled={busy || !loaded} onClick={merge} data-testid="merge-confirm">Merge</button>
        <button className="btn ghost" onClick={() => { setError(null); onClose(); }} data-testid="merge-cancel">Cancel</button>
      </div>
    </Dialog>
  );
}
