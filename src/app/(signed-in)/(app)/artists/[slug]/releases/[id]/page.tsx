"use client";
import { AdminOnly } from "@/components/Guard";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { todayStr } from "@/lib/booking";
import Link, { useArtistRouter as useRouter, useHref, useZone } from "@/lib/artist";
import { SongSearch } from "@/components/music/SongSearch";
import { InlineValue } from "@/components/InlineValue";
import { Button, DataTable, Dialog, ErrorBox, PageHeader, StatusBadge, TabBar, useCommand, useTabParam, useUndo, type DataColumn, NativeSelect } from "@/components/ui";
import { typedTitle } from "@/lib/recordDrafts";
import { useDraftParts, useJustCreated } from "@/components/drafts/RecordDraft";
import { useCollection } from "@/lib/firestore-hooks";
import { useDragReorder } from "@/lib/drag-reorder";
import { fmtLen } from "@/lib/music";
import { formatCents, projectTotals } from "@/lib/money";
import { RELEASE_KIND_LONG, RELEASE_KINDS, isReleased, releaseMeta, latestMix, mixLabel, sidesOf, trackProgress } from "@/lib/releases";
import { ReleaseMissing, StatusPill, releaseHref, trackHref, useRelease, type ReleaseData, type ReleaseRow, type TrackRow } from "@/components/releases/common";
import { ReleaseMoney } from "@/components/releases/ReleaseMoney";
import { ReleaseFolder } from "@/components/releases/ReleaseFolder";
import { ReleaseFiles } from "@/components/releases/ReleaseFiles";
import { ChecklistSidebar } from "@/components/shows/checklists/ChecklistSidebar";
import type { Expense, Income, Payout, SetlistTemplate } from "@/schema";
import { date } from "@/lib/format";

/** "Mar 6, 2027". */
const fmtDate = (d: string) => date(d, { year: true });
type Tab = "tracks" | "money" | "files";

export default function ReleasePage() {
  return <AdminOnly><Suspense fallback={null}><Page /></Suspense></AdminOnly>;
}

function Page() {
  const { id } = useParams<{ id: string }>();
  const d = useRelease(id);
  if (d.loading && !d.release) return null;
  if (!d.release) return <ReleaseMissing />;
  return <ReleaseView d={d} release={d.release} />;
}

function ReleaseView({ d, release }: { d: ReleaseData; release: ReleaseRow }) {
  const { admin, tracks } = d;
  const zone = useZone();
  const today = todayStr(zone);
  const router = useRouter();
  const full = useHref();
  const [picked, setTab] = useTabParam<Tab>(["tracks", "money", "files"]);
  // Money is admins-only, even by URL: a member asking for it gets the tracks.
  const tab: Tab = picked === "files" ? "files" : picked === "money" && admin && !release.draft ? "money" : "tracks";
  const fresh = useJustCreated();
  const { call, error } = useCommand();
  const undo = useUndo();
  const dp = useDraftParts("releases", release as never);
  const update = async (patch: Record<string, unknown>) => !!(await call("releases.update", { id: release.id, patch }));

  const p = trackProgress(tracks);
  const n = p.total;

  return (
    <div className="sg-page !max-w-none" data-testid="release-page">
      <PageHeader label={release.title}
        title={admin
          ? <InlineValue testid="field-title" label="Title" kind="text" value={typedTitle("releases", release.title)} placeholder="Untitled release" emptyLabel="Untitled release" canEdit autoStart={fresh && !!release.draft} validate={(v) => (v.trim() ? null : "A release needs a title")}
              onSave={(v) => update({ title: v.trim() })} error={error} />
          : release.title}
        status={dp.badge ?? <StatusBadge status={isReleased(release, today) ? "released" : "inProgress"} tone={isReleased(release, today) ? "good" : "active"} label={isReleased(release, today) ? "Released" : "In progress"} testid="release-status" />}
        parents={[{ label: "Releases", href: "/releases" }]}
        tab={tab === "tracks" ? undefined : { label: tab === "money" ? "Money" : "Files", href: full(releaseHref(release.id, tab)) }}
        meta={dp.draft ? dp.note : undefined}
        primary={dp.primary}
        menu={admin ? (release.draft
          ? { label: "Draft actions", testid: "release-actions", listTestid: "release-menu", items: dp.discardItem }
          : { label: "More actions", testid: "release-actions", listTestid: "release-menu", items: (
            <button type="button" role="menuitem" className="menu-item danger" disabled={undo.busy} data-testid="release-menu-archive"
              onClick={() => void (async () => { if (await undo.run("releases.remove", { id: release.id }, { done: `Archived ${release.title}. Its tracks and files go with it; its money project is closed`, key: `archive:${release.id}` })) router.push("/releases"); })()}>Archive release</button>
          ) }) : undefined} />
      <ErrorBox error={dp.error ?? undo.error} />

      <TabBar<Tab> testid="release-tab" label="Release" value={tab} onChange={setTab}
        options={[["tracks", "Tracks"], ...(admin && !release.draft ? [["money", "Money"] as [Tab, string]] : []), ["files", "Files"]]} />
      <ErrorBox error={error} />

      {/* Like a show's page: the tab's cards, with the checklists a column on the right from 1600px (under them below that, so the tracklist keeps room for every column). */}
      <div className="show-cols show-late">
        <div className="show-main show-one">
          {tab === "tracks" && <>
            <section className="card flex flex-wrap items-center gap-6">
              {release.cover?.url
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={release.cover.url} alt={`${release.title} cover`} className="h-28 w-28 shrink-0 rounded-card object-cover" data-testid="release-cover" />
                : <div role="img" aria-label="No cover yet" className="grid h-28 w-28 shrink-0 place-items-center rounded-card border-2 border-dashed text-sm font-semibold text-muted" data-testid="release-cover">Cover</div>}
              <div className="grid min-w-0 flex-1 content-start gap-2">
                {admin
                  ? <div className="s"><InlineValue testid="release-kind" label="Kind" kind="select" value={release.kind} display={RELEASE_KIND_LONG[release.kind]} canEdit
                      options={RELEASE_KINDS.map((k) => [k, RELEASE_KIND_LONG[k]] as const)} onSave={(v) => update({ kind: v })} error={error} /></div>
                  : <div className="s" data-testid="release-kind">{RELEASE_KIND_LONG[release.kind]}</div>}
                {admin && <div className="s">Target release <InlineValue testid="release-release" label="Target release" kind="date" value={release.releaseDate ?? ""} emptyLabel="Add a date" canEdit
                  display={release.releaseDate ? fmtDate(release.releaseDate) : undefined} onSave={(v) => update({ releaseDate: v || null })} error={error} /></div>}
                <div className="text-base" data-testid="release-meta">{releaseMeta(admin ? {} : release, tracks, fmtLen, fmtDate, today)}</div>
                <div className="flex flex-wrap gap-x-6 gap-y-1 text-base">
                  <span data-testid="release-progress">Tracked <b>{p.tracked}/{n}</b> · Mixed <b>{p.mixed}/{n}</b> · Mastered <b>{p.mastered}/{n}</b></span>
                  {admin && <Spent release={release} />}
                </div>
              </div>
            </section>
            <Tracklist d={d} release={release} />
            <ReleaseDetails release={release} admin={admin} />
          </>}
          {tab === "money" && admin && <ReleaseMoney data={d} />}
          {tab === "files" && <ReleaseFiles data={d} />}
        </div>
        <aside className="show-side" aria-label="Checklists">
          <ChecklistSidebar host={{ kind: "release", id: release.id, artistId: release.artistId, checklists: release.checklists ?? [] }} admin={admin} />
        </aside>
      </div>
    </div>
  );
}

/** "Spent $4,212.00": the release project's expenses plus what was paid out on it. Admins only. */
function Spent({ release }: { release: ReleaseRow }) {
  const income = useCollection<Income>("income");
  const expenses = useCollection<Expense>("expenses");
  const payouts = useCollection<Payout>("payouts");
  // The release's project is never the default one, so records without a projectId never count here.
  const t = projectTotals({ projectId: release.projectId, income: income.rows ?? [], expenses: expenses.rows ?? [], payouts: payouts.rows ?? [] });
  const spent = t.outPaid + t.outOwed;
  return <span data-testid="release-spent">Spent <b>{formatCents(spent)}</b></span>;
}

function move<T>(xs: readonly T[], from: number, to: number): T[] {
  const out = [...xs];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

function Tracklist({ d, release }: { d: ReleaseData; release: ReleaseRow }) {
  const { admin, tracks, files } = d;
  const { call, error, busy } = useCommand();
  // A dragged order shows at once; once the saved tracks catch up (or the save fails) the tracks' own order shows again.
  const [order, setOrder] = useState<string[] | null>(null);
  const key = tracks.map((t) => `${t.id}:${t.position}:${t.side ?? ""}`).join(",");
  useEffect(() => setOrder(null), [key]);
  const shown = useMemo(() => {
    if (!order) return tracks;
    const byId = new Map(tracks.map((t) => [t.id, t]));
    const list = order.flatMap((x) => byId.get(x) ?? []);
    // Sides stay by position (as the server keeps them): the track now at a position takes that position's side.
    return list.length === tracks.length ? list.map((t, i) => ({ ...t, side: tracks[i].side })) : tracks;
  }, [order, tracks]);
  const dr = useDragReorder(async (from, to) => {
    const ids = move(shown.map((t) => t.id), from, to);
    setOrder(ids);
    if (!(await call("releases.tracks.reorder", { releaseId: release.id, ids }))) setOrder(null);
  });
  const groups = sidesOf(shown);
  const hasSides = groups.some((g) => g.side);
  const [panel, setPanel] = useState(false);
  // One line per track, with a side heading line before each side's first track (the table draws it across).
  type TrackLine = { key: string; i: number; track?: TrackRow; side?: string; lengthSec?: number };
  const lines: TrackLine[] = [];
  let idx = 0;
  groups.forEach((g, gi) => {
    if (g.side) lines.push({ key: `side-${g.side}-${gi}`, i: -1, side: g.side, lengthSec: g.lengthSec });
    g.tracks.forEach((t) => lines.push({ key: t.id, i: idx++, track: t }));
  });
  const columns: DataColumn<TrackLine>[] = [
    ...(admin ? ([{ key: "grip", header: "", label: "Reorder", priority: "detail", hideInCard: true, cell: (l) => l.track
      ? <span className="cursor-grab select-none whitespace-nowrap px-1 text-muted" title="Drag to reorder" aria-label={`Drag ${l.track.title} to reorder`} data-testid="track-grip" {...dr.handle(l.i)}>⋮⋮</span>
      : null }] as DataColumn<TrackLine>[]) : []),
    { key: "n", header: "#", align: "end", priority: "detail", cell: (l) => (l.track ? l.i + 1 : null) },
    { key: "title", header: "Title", priority: "title", cell: (l) => (l.track ? <Link href={trackHref(release.id, l.track.id)} className="nm" data-testid="track-title">{l.track.title}</Link> : <span className="text-sm font-semibold text-muted">Side {l.side} · {fmtLen(l.lengthSec ?? 0)}</span>) },
    { key: "status", header: "Status", priority: "status", cell: (l) => (l.track ? <StatusPill status={l.track.status} testid="track-status" /> : null) },
    { key: "mix", header: "Latest mix", priority: 1, className: "nw", cell: (l) => (l.track ? <span data-testid="track-mix">{mixLabel(latestMix(files, l.track.id))}</span> : null) },
    { key: "files", header: "Files", align: "end", priority: 2, cell: (l) => (l.track ? <span data-testid="track-files">{files.filter((f) => f.releaseTrackId === l.track!.id).length}</span> : null) },
    { key: "len", header: "Length", align: "end", priority: "detail", cell: (l) => (l.track ? (l.track.lengthSec ? fmtLen(l.track.lengthSec) : <span className="dash">—</span>) : null) },
  ];

  return (
    <section className="sg-sec" aria-labelledby="tracklist-h">
      <div className="sg-sech">
        <h2 id="tracklist-h" className="sg-lbl">Tracklist</h2>
        {admin && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn ghost" onClick={() => setPanel(!panel)} aria-expanded={panel} disabled={tracks.length < 2} data-testid="side-break-btn">+ Side break</button>
          </div>
        )}
      </div>
      {admin && panel && <SideBreakPanel release={release} tracks={tracks} hasSides={hasSides} onDone={() => setPanel(false)} />}
      {tracks.length === 0
        ? <div className="empty" data-testid="tracklist"><span>No tracks yet. Search for a song below, or add a setlist.</span></div>
        : <DataTable<TrackLine> label="Tracklist" testid="tracklist" rows={lines} columns={columns} rowKey={(l) => l.key}
            rowTestid={(l) => (l.track ? `track-row-${l.track.id}` : `side-${l.side}`)}
            rowAttrs={(l) => (l.track && admin ? dr.row(l.i) : {})}
            skipCard={(l) => !l.track}
            card={(l) => (l.track ? (
              <div className="dt-card-head">
                <div className="dt-card-title"><span className="mr-2 tabular-nums text-muted">{l.i + 1}</span><Link href={trackHref(release.id, l.track.id)} className="nm">{l.track.title}</Link></div>
                <div className="dt-card-status"><StatusPill status={l.track.status} testid="track-status" /></div>
              </div>
            ) : null)} />}
      <p className="s">Side breaks are optional (for vinyl). Each track points at a song; titles and lengths start from the song and can differ on the release.</p>
      <ErrorBox error={error} />
      {busy && <span className="sr-only" role="status">Saving the order…</span>}
      {admin && <AddTracks d={d} release={release} sides={groups.flatMap((g) => g.side ?? [])} />}
    </section>
  );
}

function SideBreakPanel({ release, tracks, hasSides, onDone }: { release: ReleaseRow; tracks: TrackRow[]; hasSides: boolean; onDone(): void }) {
  const { call, error, busy } = useCommand();
  const options = tracks.slice(1);
  const [at, setAt] = useState(options[Math.floor(tracks.length / 2) - 1]?.id ?? options[0]?.id ?? "");
  const pick = options.some((t) => t.id === at) ? at : options[0]?.id ?? "";
  const run = async (atTrackId: string | null) => { if (await call("releases.tracks.sideBreak", { releaseId: release.id, atTrackId })) onDone(); };
  const next = hasSides ? `Side ${String.fromCharCode(65 + new Set(tracks.map((t) => t.side).filter(Boolean)).size)}` : "Side B";
  return (
    <div className="card grid gap-3" data-testid="side-break-panel">
      <label className="grid gap-1"><span className="lbl">{next} starts at track</span>
        <NativeSelect value={pick} onChange={(e) => setAt(e.target.value)} data-testid="side-break-at">
          {options.map((t) => <option key={t.id} value={t.id}>{t.position} · {t.title}</option>)}
        </NativeSelect>
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn acc" disabled={busy || !pick} onClick={() => run(pick)} data-testid="side-break-submit">Add side break</button>
        {hasSides && <button type="button" className="btn ghost" disabled={busy} onClick={() => run(null)} data-testid="clear-sides">Clear sides</button>}
        <button type="button" className="btn ghost" onClick={onDone}>Cancel</button>
      </div>
      <ErrorBox error={error} />
    </div>
  );
}

/**
 * The Tracks card's adder: one song search (the same SongSearch the rehearsal and setlist cards use). Picking a song,
 * by click or Enter, adds it as a track at once (to the end of the release, or of the side picked when there are
 * sides). "Add a setlist" is the small secondary action: it opens a dialog to pick a setlist whose songs become tracks.
 */
function AddTracks({ d, release, sides }: { d: ReleaseData; release: ReleaseRow; sides: string[] }) {
  const { call, error, busy } = useCommand();
  const [where, setWhere] = useState("");
  const [setlist, setSetlist] = useState(false);
  const onRelease = useMemo(() => d.tracks.map((t) => t.songId), [d.tracks]);
  const side = sides.includes(where) ? where : "";
  return (
    <div className="grid gap-2" data-testid="add-tracks">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-[14rem] flex-1">
          <SongSearch songs={d.songs} exclude={onRelease} testid="track-song-search"
            onAdd={(songId) => { void call("releases.tracks.add", { releaseId: release.id, songIds: [songId], ...(side ? { side } : {}) }); }} />
        </div>
        {sides.length > 0 && (
          <NativeSelect className="!w-auto" aria-label="Add to" value={side} onChange={(e) => setWhere(e.target.value)} data-testid="add-to">
            <option value="">End of release</option>
            {sides.map((s) => <option key={s} value={s}>End of Side {s}</option>)}
          </NativeSelect>
        )}
        <button type="button" className="btn quiet sm" onClick={() => setSetlist(true)} data-testid="add-setlist-btn">Add a setlist</button>
      </div>
      <ErrorBox error={error} />
      {busy && <span className="sr-only" role="status">Adding…</span>}
      <AddSetlist d={d} release={release} open={setlist} onClose={() => setSetlist(false)} side={side} />
    </div>
  );
}

function AddSetlist({ d, release, open, onClose, side }: { d: ReleaseData; release: ReleaseRow; open: boolean; onClose(): void; side: string }) {
  const { call, error, busy } = useCommand();
  const templates = (useCollection<SetlistTemplate>("setlistTemplates", { skip: !open }).rows ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
  const [setlistId, setSetlistId] = useState("");
  const [slPicked, setSlPicked] = useState<string[] | null>(null);
  const onRelease = useMemo(() => new Map(d.tracks.map((t) => [t.songId, t.position])), [d.tracks]);
  const songById = useMemo(() => new Map(d.songs.map((s) => [s.id, s])), [d.songs]);

  // Every open starts fresh.
  useEffect(() => { if (open) { setSetlistId(""); setSlPicked(null); } }, [open]);

  const tpl = templates.find((t) => t.id === setlistId) ?? templates[0];
  const tplSongs = useMemo(() => {
    const seen = new Set<string>();
    return (tpl?.items ?? []).flatMap((it) => (it.type === "song" && it.songId && !seen.has(it.songId) ? (seen.add(it.songId), [{ id: it.songId, title: songById.get(it.songId)?.title ?? it.title }]) : []));
  }, [tpl, songById]);
  // A setlist's songs start ticked (all but the ones already on the release).
  const slTicked = slPicked ?? tplSongs.filter((s) => !onRelease.has(s.id)).map((s) => s.id);
  const chosen = tplSongs.map((s) => s.id).filter((x) => slTicked.includes(x));
  const toggle = (list: string[], x: string) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

  async function add() {
    const r = await call("releases.tracks.add", { releaseId: release.id, songIds: chosen, ...(side ? { side } : {}) });
    if (r) onClose();
  }

  return (
    <Dialog open={open} onClose={onClose} title="Add a setlist" testid="add-tracks-dialog">
      {templates.length === 0 ? <div className="empty"><span>The band has no setlists yet.</span></div> : <>
        <label className="grid gap-1"><span className="lbl">Setlist</span>
          <NativeSelect value={tpl?.id ?? ""} onChange={(e) => { setSetlistId(e.target.value); setSlPicked(null); }} data-testid="pick-setlist">
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </NativeSelect>
        </label>
        <ul className="hit-list">
          {tplSongs.length === 0 && <li className="s p-3">No songs in this setlist.</li>}
          {tplSongs.map((s) => {
            const there = onRelease.has(s.id);
            return (
              <li key={s.id}>
                <label className={`hit-row !cursor-pointer${there ? " text-muted" : ""}`}>
                  <span className="flex min-w-0 items-center gap-3">
                    <input type="checkbox" checked={there || slTicked.includes(s.id)} disabled={there} onChange={() => setSlPicked(toggle(slTicked, s.id))} data-testid={`pick-song-${s.id}`} />
                    <span className="truncate font-semibold">{s.title}</span>
                  </span>
                  {there && <span className="s">on release, track {onRelease.get(s.id)}</span>}
                </label>
              </li>
            );
          })}
        </ul>
      </>}
      <span className="s">Pick a setlist and untick songs; its order becomes the tracklist. Breaks and notes are skipped.</span>
      <ErrorBox error={error} />
      <div className="dlg-foot">
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="btn acc" disabled={busy || chosen.length === 0} onClick={add} data-testid="add-tracks-submit">Add {chosen.length} track{chosen.length === 1 ? "" : "s"}</button>
      </div>
    </Dialog>
  );
}

function ReleaseDetails({ release, admin }: { release: ReleaseRow; admin: boolean }) {
  const { call, error, busy } = useCommand();
  const save = async (patch: Record<string, unknown>) => !!(await call("releases.update", { id: release.id, patch }));
  const field = (k: "distributor" | "upc" | "formats", label: string, empty: string) => (
    <div><dt className="lbl">{label}</dt><dd>
      {admin
        ? <InlineValue testid={`field-${k}`} label={label} kind="text" value={release[k] ?? ""} canEdit emptyLabel={k === "upc" ? "Not yet" : "Add…"} onSave={(v) => save({ [k]: v.trim() || null })} error={error} />
        : <span className={release[k] ? undefined : "d-muted"} data-testid={`field-${k}`}>{release[k] || empty}</span>}
    </dd></div>
  );
  return (
    <section className="sg-sec" aria-labelledby="release-h">
      <h2 id="release-h" className="sg-lbl">Release details</h2>
      <dl className="card sg-dl" data-testid="release-details">
        {field("distributor", "Distributor", "Not yet")}
        {field("upc", "UPC", "Not yet")}
        {field("formats", "Formats", "Not set")}
        <div><dt className="lbl">Drive folder</dt><dd>
          <ReleaseFolder release={release} admin={admin} />
        </dd></div>
      </dl>
      <ErrorBox error={error} />
    </section>
  );
}
