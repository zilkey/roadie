"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link, { useArtist, useArtistRouter as useRouter, useHref } from "@/lib/artist";
import { ColumnsButton, EmptyState, ErrorBox, ListToolbar, useCommand, NativeSelect } from "@/components/ui";
import { PitchStatus, type PitchRow, type useBooking } from "@/components/booking/common";
import { useVenueTypes } from "@/lib/venueTypes";
import { CheckFilter } from "@/components/booking/CheckFilter";
import { STATUS_LABEL, fmtDate, isActive, todayStr, weekOut, type Status } from "@/lib/booking";
import { inCampaign, statusCounts, type CampaignKey, type CampaignLike } from "@/lib/campaigns";
import { campaignArg } from "@/components/booking/FlagCampaign";
import { faviconUrl, hasMatch, type HasFilter } from "@/lib/campaignTable";
import { runCommand, runCommandFull } from "@/lib/commands";
import { toast, UNDO_MS } from "@/components/Toasts";
import { sheetRows, type PitchedShow, type RowCache, type SheetRow } from "@/lib/campaignSheet/rows";
import { useCollection, useDocs } from "@/lib/firestore-hooks";
import { FILTER_KEYS, OPEN_STATUSES, columnDefs, followUpOf, followUpText, moveSheetColumn, sheetColumns, visibleColumns, type SheetCol, type SheetKey } from "@/lib/campaignSheet/columns";
import { dropKey } from "@/lib/listView";
import { SaveQueue, cellKey, type CellSave, type SaveJob } from "@/lib/campaignSheet/saves";
import { BLANK, clearFilter, passes, readFilters, toggleValue, valueCounts, writeFilters, type Filters } from "@/lib/sheet/filter";
import { nextSort, readSort, sortRows, writeSort, type SheetSort } from "@/lib/sheet/sort";
import { parseCellDate } from "@/lib/sheet/dates";
import { Sheet, type GridColumn, type SheetItem } from "@/components/sheet/Sheet";
import type { EditValue } from "@/components/sheet/CellEditor";
import { AddToTourDialog } from "@/components/booking/AddToTourDialog";
import { BookedItDialog } from "@/components/booking/BookedItForm";
import { MoveToCampaignDialog } from "@/components/booking/MoveToCampaign";
import { FollowUpDialog } from "@/components/booking/FollowUpDialog";
import { SheetColumnsDialog } from "@/components/booking/SheetColumns";
import type { ThreadLike } from "@/lib/emailCells";
import type { Campaign, VenueEvent, VenueEventNote } from "@/schema";
import type { SheetColumn } from "@/schema/campaigns";
import { Icon } from "@/components/ui/icons";

type Booking = ReturnType<typeof useBooking>;

/**
 * Each pitch's venue-calendar shows (Pitch this), soonest first, with the answer to our ask to open them: the Responses column.
 * Read only while that column is on screen.
 */
function usePitchedShows(artistId: string, on: boolean): ReadonlyMap<string, readonly PitchedShow[]> | undefined {
  const notes = useCollection<VenueEventNote>("venueEventNotes", { where: [["artistId", "==", artistId]], skip: !on }).rows;
  const pitched = useMemo(() => (notes ?? []).filter((n) => !!n.pitchId), [notes]);
  const events = useDocs<VenueEvent>("venueEvents", pitched.map((n) => n.eventId), { skip: !on || pitched.length === 0 }).rows;
  return useMemo(() => {
    if (!on || !notes) return undefined;
    const byId = new Map(events.map((e) => [e.id, e]));
    const out = new Map<string, PitchedShow[]>();
    for (const n of pitched) {
      const e = byId.get(n.eventId);
      if (!e || e.status === "gone") continue;
      const name = e.acts.find((a) => a.role === "headliner")?.name ?? e.acts[0]?.name ?? e.title;
      out.set(n.pitchId!, [...(out.get(n.pitchId!) ?? []), { eventId: e.id, name, date: e.date, ...(n.response ? { response: n.response } : {}) }]);
    }
    for (const list of out.values()) list.sort((a, b) => a.date.localeCompare(b.date));
    return out;
  }, [on, notes, pitched, events]);
}
type Row = SheetRow<PitchRow>;
type Group = "promoter" | "status" | "none";
const GROUPS: [Group, string][] = [["promoter", "Promoter"], ["status", "Status"], ["none", "None"]];

/**
 * A campaign page (or Ongoing) as a spreadsheet (docs/designs/campaign-sheet): one row per pitch, one fact per cell. The rows,
 * the columns (the campaign's sheetColumns), sorting, header filters and grouping (Promoter by default), all kept in the address;
 * the save queue (one command per cell, baseRev chained, Undo through history.undoRun); the promoter bands, the selection bar,
 * email.checkDrafts and Write follow-up. The grid itself is components/sheet/Sheet.tsx.
 */
export function CampaignSheet({ b, campaign, camp, live, threads, weKnow, columnsOpen, onColumns, view }: {
  b: Booking; campaign: CampaignKey; camp?: Campaign; live: ReadonlyMap<string, CampaignLike>;
  threads?: readonly ThreadLike[]; weKnow: ReadonlySet<string>;
  /** ⋮ › Columns, or the toolbar's Columns: the sheet's own chooser. */
  columnsOpen: boolean; onColumns(open: boolean): void;
  /** The toolbar's Grid / List toggle (the page owns the choice). */
  view: ReactNode;
}) {
  const router = useRouter();
  const href = useHref();
  const artist = useArtist();
  const zone = artist.timeZone;
  const configs = useMemo(() => artist.doc?.configurations ?? [], [artist.doc?.configurations]);
  const venueTypes = useVenueTypes();
  const today = todayStr(zone);
  const { call, error } = useCommand();

  // ---------- saving ----------
  const [, bump] = useState(0);
  const snapRevs = useRef(new Map<string, number>());
  const undoStack = useRef<string[]>([]);
  const queue = useRef<SaveQueue | null>(null);
  if (!queue.current) {
    queue.current = new SaveQueue(
      (cmd, input, meta) => runCommandFull(cmd, input, meta),
      (id) => snapRevs.current.get(id),
      () => bump((n) => n + 1),
      (c: CellSave) => {
        if (c.runId) undoStack.current.push(c.runId);
        toast({ key: `sheet:${cellKey(c.job.pitchId, c.job.col)}`, text: `Saved ${c.job.label} on ${c.job.name}`, undoRunId: c.runId, ms: UNDO_MS });
        setTimeout(() => queue.current?.settleFlash(cellKey(c.job.pitchId, c.job.col)), 1500);
      },
    );
  }
  const q = queue.current;
  useEffect(() => {
    snapRevs.current = new Map(b.pitches.map((p) => [p.id, (p as { rev?: number }).rev ?? 0]));
    q.prune();
  }, [b.pitches, q]);
  const overlaid = useMemo(() => b.pitches.map((p) => { const o = q.overlay(p.id); return o ? ({ ...p, ...o } as PitchRow) : p; }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [b.pitches, q, q.cells.size, [...q.cells.values()].map((c) => `${c.seq}${c.status}`).join()]);

  // ---------- rows ----------
  const scope = useCallback((p: PitchRow) => inCampaign(p, campaign, live), [campaign, live]);
  const cache = useRef<RowCache<PitchRow>>(new Map());
  const [localCols, setLocalCols] = useState<SheetColumn[] | null>(null);
  const keys = localCols ?? sheetColumns(camp);
  const shows = usePitchedShows(artist.artistId, keys.includes("responses"));
  const rows = useMemo(() => sheetRows<PitchRow>({ ...b, pitches: overlaid }, scope, threads ?? [], today, zone, { weKnow, cache: cache.current, shows }),
    [b, overlaid, scope, threads, today, zone, weKnow, shows]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);

  // ---------- columns ----------
  const defs = useMemo(() => columnDefs({ configs, venueTypes, zone }), [configs, venueTypes, zone]);
  const savedCols = JSON.stringify(camp?.sheetColumns ?? null);
  useEffect(() => setLocalCols(null), [savedCols]);
  const saveCols = async (next: SheetColumn[]) => {
    if (!camp) return;
    setLocalCols(next);
    if (!(await call("campaigns.setColumns", { id: camp.id, view: "sheet", columns: next }))) setLocalCols(null);
  };

  // ---------- the address: sort, filters, contact info, grouping ----------
  const initial = useRef<URLSearchParams | null>(null);
  if (!initial.current) initial.current = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const allKeys = useMemo(() => Object.keys(defs), [defs]);
  const [sort, setSortState] = useState<SheetSort | null>(() => readSort(initial.current!, allKeys));
  const defaults: Filters = useMemo((): Filters => (camp?.status === "closed" ? {} : { status: OPEN_STATUSES }), [camp?.status]);
  const [filtersState, setFiltersState] = useState<Filters | null>(null);
  const filters = filtersState ?? readFilters(initial.current, FILTER_KEYS, defaults);
  const [contact, setContactState] = useState<HasFilter>(() => { const c = initial.current!.get("contact"); return c === "has" || c === "missing" ? c : ""; });
  const [group, setGroupState] = useState<Group>(() => { const g = initial.current!.get("group"); return g === "status" || g === "none" ? g : "promoter"; });
  const [settleKey, setSettleKey] = useState(0);
  const resettle = () => setSettleKey((n) => n + 1);
  const writeAddress = (s: SheetSort | null, f: Filters, c: HasFilter, g: Group) => {
    let p = writeFilters(writeSort(new URLSearchParams(window.location.search), s), f, FILTER_KEYS, defaults);
    p = new URLSearchParams(p);
    if (c) p.set("contact", c); else p.delete("contact");
    if (g === "promoter") p.delete("group"); else p.set("group", g);
    const t = p.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${t ? `?${t}` : ""}`);
  };
  // An old link's ?by= is read once (readSort did) and rewritten.
  useEffect(() => { if (initial.current!.get("by") !== null) writeAddress(sort, filters, contact, group); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const setSort = (s: SheetSort | null) => { setSortState(s); writeAddress(s, filters, contact, group); resettle(); };
  const setFilters = (f: Filters) => { setFiltersState(f); writeAddress(sort, f, contact, group); resettle(); };
  const setContact = (c: HasFilter) => { setContactState(c); writeAddress(sort, filters, c, group); resettle(); };
  const setGroup = (g: Group) => { setGroupState(g); writeAddress(sort, filters, contact, g); resettle(); };

  const valuesOf = useCallback((r: Row, k: string) => defs[k as SheetKey]?.filter?.values(r) ?? [], [defs]);
  const live_ = useMemo(() => {
    const kept = rows.filter((r) => passes(r, filters, valuesOf) && hasMatch(contact, r.hasContact));
    return sortRows(kept, sort, (r, k) => defs[k as SheetKey].value(r), (k) => defs[k as SheetKey].kind, (r) => r.name);
  }, [rows, filters, valuesOf, contact, sort, defs]);

  // ---------- grouping ----------
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const groups = useMemo(() => {
    const out = new Map<string, { key: string; label: string; promoterId?: string; status?: string; rows: Row[] }>();
    if (group === "none") return out;
    for (const r of live_) {
      const k = group === "status" ? `status:${r.pitch.status}` : r.promoter ? r.promoter.id : "none";
      if (!out.has(k)) out.set(k, { key: k, label: group === "status" ? STATUS_LABEL[r.pitch.status as Status] ?? r.pitch.status : r.promoter?.name ?? "No promoter", promoterId: group === "promoter" ? r.promoter?.id : undefined, status: group === "status" ? r.pitch.status : undefined, rows: [] });
      out.get(k)!.rows.push(r);
    }
    // The promoter's own pitch first in its group; "No promoter" last.
    for (const g of out.values()) if (g.promoterId) g.rows.sort((a, c) => Number(c.kind === "promoter") - Number(a.kind === "promoter"));
    const none = out.get("none");
    if (none) { out.delete("none"); out.set("none", none); }
    return out;
  }, [live_, group]);
  const items: SheetItem[] = useMemo(() => group === "none" ? live_.map((r) => ({ type: "row" as const, id: r.id }))
    : [...groups.values()].flatMap((g) => [{ type: "band" as const, key: g.key }, ...(folded.has(g.key) ? [] : g.rows.map((r) => ({ type: "row" as const, id: r.id })))]),
  [group, live_, groups, folded]);

  // ---------- selection ----------
  const [picked, setPicked] = useState<string[]>([]);
  const [tourOpen, setTourOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [note, setNote] = useState("");
  const chosen = b.pitches.filter((p) => picked.includes(p.id));
  const oneEmailFor = (promoterId: string, ids: string[]) => {
    const rs = ids.map((id) => byId.get(id)).filter((r): r is Row => !!r);
    const own = rs.find((r) => r.kind === "promoter")?.id;
    const venues = rs.filter((r) => r.kind === "venue" && isActive(r.pitch.status)).map((r) => r.id);
    const lead = own ?? venues[0];
    return lead ? `/booking/email/new?target=promoter:${promoterId}&pitch=${lead}&pitches=${venues.filter((x) => x !== lead).join(",")}` : null;
  };
  const pickedPromoter = (() => {
    const rs = picked.map((id) => byId.get(id));
    const p = rs[0]?.promoter?.id;
    return p && rs.every((r) => r && r.promoter?.id === p && (r.kind === "venue" || r.kind === "promoter")) ? p : null;
  })();

  // ---------- email ----------
  const { call: checkDrafts } = useCommand(); // quiet: a Gmail hiccup here isn't worth a red box
  const drafted = rows.flatMap((r) => (r.pitch.gmailDrafts?.length ? [r.id] : [])).slice(0, 100);
  const draftsChecked = useRef(false);
  useEffect(() => {
    if (draftsChecked.current || !drafted.length) return;
    draftsChecked.current = true;
    void checkDrafts("email.checkDrafts", { pitchIds: drafted });
  }, [drafted.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [followUp, setFollowUp] = useState<{ pitch: PitchRow; threadId?: string } | null>(null);
  const [bookingPitch, setBookingPitch] = useState<PitchRow | null>(null);

  // ---------- the grid's columns ----------
  const { call: callOpen, error: openError } = useCommand();
  const openPromoterPitch = async (promoterId: string) => {
    const r = await callOpen<{ id: string }>("pitches.flag", { kind: "promoter", id: promoterId, ...campaignArg(campaign) });
    if (r) router.push(`/booking/pitches/${r.id}`);
  };
  const cols: GridColumn<Row>[] = useMemo(() => visibleColumns(defs, keys).map((c: SheetCol): GridColumn<Row> => ({
    key: c.key, label: c.label, width: c.width, text: c.text,
    render: c.key === "due" ? (r) => dueCell(r, today) : RENDER[c.key],
    edit: c.edit ? (c.edit.kind === "pick" ? { kind: "pick", options: c.edit.options, value: c.edit.value } : { kind: c.edit.kind, value: c.edit.value } as GridColumn<Row>["edit"]) : undefined,
    clearable: c.key !== "status" && c.key !== "lineup" && c.key !== "due",
    link: c.link ? (r) => { const l = c.link!(r); return !l ? null : "followUp" in l ? { onOpen: () => setFollowUp({ pitch: r.pitch, threadId: l.followUp.threadId }) } : l; } : undefined,
    note: c.editedOn,
    detail: c.key === "followUp" ? (r) => { const f = followUpOf(r); return [f?.newThread ? "new thread" : "", f?.more ? `+${f.more} more` : ""].filter(Boolean).join(", "); } : undefined,
    editInstead: c.key === "due" ? (r) => (r.pitch.nextStep ? undefined : "nextStep") : undefined,
  })), [defs, keys, today]);

  const commit = (r: Row, key: string, v: EditValue): void | "stay" => {
    const p = r.pitch, label = defs[key as SheetKey]?.label ?? key;
    const update = (patch: Record<string, unknown>): SaveJob => ({ pitchId: p.id, col: key, cmd: "pitches.update", input: { id: p.id, patch }, patch, label, name: r.name });
    let job: SaveJob | null = null;
    // Booked is not just a label: it opens Booked it (date, create the show). Cancelling leaves the status as it was.
    if (key === "status" && v === "booked" && p.status !== "booked") { setBookingPitch(p); return "stay"; } // the selection stays on this row, so Cancel leaves it where it was
    if (key === "status" && typeof v === "string" && v && v !== p.status) job = { pitchId: p.id, col: key, cmd: "pitches.move", input: { id: p.id, status: v }, patch: { status: v }, label, name: r.name };
    if (key === "lineup" && typeof v === "string" && v !== (p.pitchedAs ?? "")) job = update({ pitchedAs: v || null });
    if (key === "nextStep" && typeof v === "string") {
      const t = v.trim();
      if (t !== (p.nextStep?.text ?? "")) job = update({ nextStep: t ? { text: t, due: p.nextStep?.due ?? weekOut(zone) } : null });
    }
    if (key === "due" && typeof v === "string" && v && p.nextStep && v !== p.nextStep.due) job = update({ nextStep: { text: p.nextStep.text, due: v } });
    if (key === "pitchDates" && Array.isArray(v)) { const d = [...new Set(v)].sort(); if (d.join() !== [...(p.dates ?? [])].sort().join()) job = update({ dates: d }); }
    if (key === "notes" && typeof v === "string" && v.trim() !== (p.notes ?? "").trim()) job = update({ notes: v.trim() ? v : null });
    if (job) void q.enqueue(job);
  };
  const undo = async () => {
    const runId = undoStack.current.pop();
    if (!runId) { toast({ key: "sheet:undo", text: "Nothing to undo on this page", ms: 4000 }); return; }
    try {
      const r = await runCommand<{ reverted: { skippedFields?: string[] }[]; changedSince: unknown[] }>("history.undoRun", { runId });
      const kept = r.reverted.flatMap((x) => x.skippedFields ?? []);
      // The toast says it; only a skipped field stays on the page, since it's news about someone else's edit.
      if (kept.length) setNote(`Undone. Kept newer changes to ${kept.join(", ")}: someone edited them since.`);
      toast({ key: "sheet:undo", text: kept.length ? `Undone. Kept newer changes to ${kept.join(", ")}.` : r.reverted.length ? "Undone" : "Not undone: it was changed again since.", ms: 5000 });
    } catch (e) {
      toast({ key: "sheet:undo", text: `Couldn't undo: ${e instanceof Error ? e.message : "error"}`, ms: 6000 });
    }
  };
  const cellState = (id: string, key: string) => {
    const s = q.cells.get(cellKey(id, key))?.status;
    return s === "done" ? undefined : s;
  };
  const cellNote = (id: string, key: string): ReactNode => {
    const k = cellKey(id, key), c = q.cells.get(k);
    if (!c) return null;
    if (c.status === "failed") return <span className="sheet-bar-note bad" data-testid="cell-failed">Not saved: {c.error}. Enter tries again.</span>;
    if (c.status !== "conflict" || !c.conflict) return null;
    const r = byId.get(id), col = defs[key as SheetKey];
    const theirs = r && col ? col.text({ ...r, pitch: { ...r.pitch, [c.conflict.field]: c.conflict.value } as PitchRow }) : String(c.conflict.value ?? "");
    return (
      <span className="sheet-bar-note bad" data-testid="cell-conflict">
        Not saved: {c.conflict.by} changed this to &ldquo;{theirs || "empty"}&rdquo;
        <button type="button" className="btn ghost" onClick={() => void q.keepMine(k)} data-testid="keep-mine">Keep mine</button>
        <button type="button" className="btn ghost" onClick={() => q.useTheirs(k)} data-testid="use-theirs">Use theirs</button>
      </span>
    );
  };
  const navigate = (to: string, newTab: boolean) => {
    const outside = /^(https?:|mailto:|tel:)/.test(to);
    if (outside && to.startsWith("mailto:")) { window.location.href = to; return; }
    if (outside || newTab) { window.open(outside ? to : href(to), "_blank", "noreferrer"); return; }
    router.push(to);
  };

  // ---------- header menus ----------
  const headerMenu = (key: string, close: () => void) => {
    const c = defs[key as SheetKey];
    const f = c.filter;
    const counts = f ? valueCounts(rows, key, filters, valuesOf, f.order) : [];
    const all = counts.map((x) => x.value);
    const shown = filters[key];
    const i = keys.indexOf(key as SheetColumn);
    return (<>
      <button type="button" role="menuitem" onClick={() => { setSort({ key, dir: "asc" }); close(); }} data-testid={`col-sort-asc-${key}`}>Sort ascending</button>
      <button type="button" role="menuitem" onClick={() => { setSort({ key, dir: "desc" }); close(); }} data-testid={`col-sort-desc-${key}`}>Sort descending</button>
      {f && <div className="sheet-menu-values" role="group" aria-label={`Show ${c.label}`}>
        {counts.map(({ value, n }) => (
          <label key={value || "blank"} className="sheet-menu-value">
            <input type="checkbox" checked={!shown || shown.includes(value)} onChange={() => setFilters(toggleValue(filters, key, value, all))} data-testid={`col-value-${key}-${value || "blank"}`} />
            <span>{value === BLANK ? "(Blank)" : f.label(value)}</span><span className="s">{n}</span>
          </label>
        ))}
        {!counts.length && <span className="s">Nothing to filter</span>}
        {shown && <button type="button" role="menuitem" onClick={() => setFilters(clearFilter(filters, key))} data-testid={`col-show-all-${key}`}>Show all</button>}
      </div>}
      {(key === "promoter" || key === "status") && <button type="button" role="menuitem" onClick={() => { setGroup(key as Group); close(); }}>Group by this column</button>}
      {camp && key !== "name" && <>
        <button type="button" role="menuitem" onClick={() => { void saveCols(keys.filter((k) => k !== key)); close(); }} data-testid={`col-hide-${key}`}>Hide column</button>
        <button type="button" role="menuitem" disabled={i <= 0} onClick={() => { void saveCols(moveSheetColumn(keys, key as SheetColumn, -1)); close(); }} data-testid={`col-left-${key}`}>Move left</button>
        <button type="button" role="menuitem" disabled={i < 0 || i >= keys.length - 1} onClick={() => { void saveCols(moveSheetColumn(keys, key as SheetColumn, 1)); close(); }} data-testid={`col-right-${key}`}>Move right</button>
      </>}
    </>);
  };

  // ---------- bands ----------
  const renderBand = (key: string) => {
    const g = groups.get(key);
    if (!g) return null;
    const ids = g.rows.map((r) => r.id);
    const allOn = ids.length > 0 && ids.every((x) => picked.includes(x));
    const own = g.rows.find((r) => r.kind === "promoter");
    const venueIds = g.rows.filter((r) => r.kind === "venue" && isActive(r.pitch.status)).map((r) => r.id);
    const write = g.promoterId && venueIds.length > 1 ? oneEmailFor(g.promoterId, ids) : null;
    const roll = statusCounts(g.rows.map((r) => r.pitch)).map(({ status, n }) => `${n} ${STATUS_LABEL[status]}`).join(", ");
    const isFolded = folded.has(key);
    return (
      <span className="band-row" data-testid={`band-${g.promoterId ?? (g.status ? `status-${g.status}` : "none")}`}>
        <button type="button" className="band-fold" aria-expanded={!isFolded} aria-label={`${isFolded ? "Unfold" : "Fold"} ${g.label}`}
          onClick={() => setFolded((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; })} data-testid={`band-fold-${g.promoterId ?? key}`}>{isFolded ? "▸" : "▾"}</button>
        {g.promoterId && <input type="checkbox" className="h-[18px] w-[18px]" checked={allOn} aria-label={`Select every ${g.label} pitch`}
          onChange={() => setPicked((cur) => allOn ? cur.filter((x) => !ids.includes(x)) : [...new Set([...cur, ...ids])])} data-testid={`band-select-${g.promoterId}`} />}
        {g.promoterId ? (own ? <Link href={`/booking/pitches/${own.id}`} className="nm" data-testid={`band-name-${g.promoterId}`}>{g.label}</Link>
          : <button type="button" className="nm link" onClick={() => void openPromoterPitch(g.promoterId!)} data-testid={`band-name-${g.promoterId}`}>{g.label}</button>)
          : <b>{g.label}</b>}
        <span className="s" data-testid={`band-roll-${g.promoterId ?? key}`}>{g.rows.length} · {roll}</span>
        {write && <Link href={write} className="font-semibold" data-testid={`band-write-${g.promoterId}`}>Write one email</Link>}
      </span>
    );
  };

  const [dirty, setDirty] = useState(false);
  const chips = Object.entries(filters).map(([k, vs]) => {
    const f = defs[k as SheetKey]?.filter;
    const words = vs.map((v) => (v === BLANK ? "(Blank)" : f?.label(v) ?? v));
    return (
      <span key={k} className="chip w lg" data-testid={`filter-chip-${k}`}>
        {defs[k as SheetKey]?.label}: {words.length ? words.join(", ") : "none"}
        <button type="button" aria-label={`Clear the ${defs[k as SheetKey]?.label} filter`} onClick={() => setFilters(clearFilter(filters, k))}><Icon name="close" size={16} /></button>
      </span>
    );
  });
  const empty = !b.loading && rows.length === 0;

  return (
    <div className="grid min-w-0 gap-3" data-testid="campaign-sheet">
      <ErrorBox error={error ?? openError} />
      <ListToolbar
        left={<>
          <NativeSelect value={contact} onChange={(e) => setContact(e.target.value as HasFilter)} aria-label="Filter by contact info" data-testid="contact-filter">
            <option value="">Contact info: any</option>
            <option value="has">Has contact info</option>
            <option value="missing">No contact info</option>
          </NativeSelect>
          <CheckFilter label="Filter by venue type" all="All venue types" noun="venue types" testid="sheet-type-filter" value={[...(filters.venueType ?? [])]}
            onChange={(v) => setFilters(v.length ? { ...filters, venueType: v } : clearFilter(filters, "venueType"))}
            groups={[{ options: venueTypes.map((t) => ({ key: t.label, label: t.label })) }]} />
          {chips}
          {dirty && <button type="button" className="chip a" onClick={resettle} data-testid="resort">Re-sort</button>}
        </>}
        count={<span data-testid="sheet-count">{live_.length} {live_.length === 1 ? "pitch" : "pitches"}</span>}
        group={{ groups: GROUPS.filter(([k]) => k !== "none").map(([key, label]) => ({ key, label })), value: group, onChange: (k) => setGroup(k as Group) }}
        columns={camp ? <ColumnsButton onClick={() => onColumns(true)} testid="sheet-columns" /> : null}
        view={view} />
      {picked.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-control bg-[var(--strong)] px-3 py-2 text-[var(--on-strong)]" data-testid="selection-bar">
          <b className="mr-auto" data-testid="selection-count">{picked.length} {picked.length === 1 ? "pitch" : "pitches"} selected</b>
          {pickedPromoter && (() => { const w = oneEmailFor(pickedPromoter, picked); return w ? <Link href={w} className="btn" data-testid="selection-write-one">Write one email</Link> : null; })()}
          <button type="button" className="btn acc" onClick={() => setMoveOpen(true)} data-testid="selection-move-campaign">Move to a campaign</button>
          <button type="button" className="btn" onClick={() => setTourOpen(true)} data-testid="selection-add-to-tour">Add to a tour</button>
          <button type="button" className="btn" onClick={() => router.push(`/tours/new?pitchIds=${picked.join(",")}`)} data-testid="selection-make-tour">Make a tour</button>
        </div>
      )}
      {note && <p className="s" role="status" data-testid="selection-note">{note}</p>}
      {b.loading ? <span className="s">Loading…</span> : empty
        ? <EmptyState testid="campaign-empty" title={camp ? "Nothing in this campaign yet." : "Nothing in Ongoing."} body={camp ? "Add pitches from Venues, Festivals & series or Venue calendars." : "Tap a flag on Venues, Festivals & series or Venue calendars to add something."} />
        : <Sheet<Row> label={camp ? `${camp.name} pitches` : "Ongoing pitches"} cols={cols} items={items} rows={byId} rowName={(r) => r.name} quiet={(r) => r.quiet}
            renderBand={renderBand} sort={sort} onSort={(k) => setSort(nextSort(sort, k))} headerMenu={headerMenu}
            onReorder={camp ? (from, to) => { if (from !== "name" && to !== "name") void saveCols(dropKey(keys, from, to) as SheetColumn[]); } : undefined}
            picked={picked} onPicked={setPicked} cellState={cellState} cellNote={cellNote} onCommit={commit}
            onRetry={(r, k) => void q.retry(cellKey(r.id, k))} onUndo={() => void undo()} onNavigate={navigate}
            settleKey={settleKey} onDirty={setDirty} hiddenWhy="Hidden by a filter" parseDate={(t) => parseCellDate(t, { zone })} today={today}
            empty={<EmptyState compact testid="no-results" title="Nothing matches." />} />}
      <AddToTourDialog open={tourOpen} onClose={() => setTourOpen(false)} pitches={chosen} onDone={(m) => { setNote(m); setPicked([]); }} />
      <MoveToCampaignDialog open={moveOpen} onClose={() => setMoveOpen(false)} pitchIds={picked} from={campaign} onDone={(m) => { setNote(m); setPicked([]); }} />
      <BookedItDialog pitch={bookingPitch} onClose={() => setBookingPitch(null)} />
      <FollowUpDialog pitch={followUp?.pitch ?? null} threadId={followUp?.threadId} onClose={() => setFollowUp(null)} />
      {camp && <SheetColumnsDialog open={columnsOpen} onClose={() => onColumns(false)} campaign={camp} />}
    </div>
  );
}

/** A next step's date: plain, or in To Dos' overdue chip once it is past. */
function dueCell(r: Row, today: string): ReactNode {
  const due = r.pitch.nextStep?.due;
  if (!due) return "";
  const text = fmtDate(due);
  return due < today ? <span className="chip r" data-testid={`due-overdue-${r.id}`} title="Overdue">{text}</span> : text;
}

/** Cells drawn as more than their text: the site icon before Name, the status chip, the New reply chip. */
const RENDER: Partial<Record<SheetKey, (r: Row) => ReactNode>> = {
  name: (r) => {
    const src = faviconUrl(r.website);
    // eslint-disable-next-line @next/next/no-img-element -- a 16px favicon from another site
    return <>{src && <img src={src} alt="" width={16} height={16} loading="lazy" className="sheet-ico" />}{r.name}</>;
  },
  status: (r) => <PitchStatus status={r.pitch.status} />,
  reply: (r) => (r.cells.newReply ? <span className="chip a">New</span> : ""),
  followUp: (r) => {
    const f = followUpOf(r);
    if (!f) return "";
    const t = followUpText(f);
    return f.state === "Due" || f.state === "Quiet" ? <span className="chip y">{t}</span> : t;
  },
};
