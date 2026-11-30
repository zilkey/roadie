"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useArtistRouter as useRouter, useHref, useZone } from "@/lib/artist";
import { type PitchRow, type useBooking } from "@/components/booking/common";
import { followUpFor, STATUS_LABEL, STATUSES, todayStr } from "@/lib/booking";
import { liveCampaigns, ONGOING, sortCampaigns } from "@/lib/campaigns";
import { fmtInstant } from "@/lib/timezone";
import { ROUTES } from "@/lib/routes";
import { runCommand, runCommandFull, CommandError } from "@/lib/commands";
import { toast, UNDO_MS } from "@/components/Toasts";
import {
  CAMPAIGN_FILTER_KEYS, DEFAULT_STATES, STATE_LABEL, campaignHref, campaignSheetRows, campaignSortValue, ongoingFirst,
  type CampaignSheetRow, type CampaignState,
} from "@/lib/campaignSheet/campaigns";
import { BLANK, clearFilter, passes, readFilters, toggleValue, valueCounts, writeFilters, type Filters } from "@/lib/sheet/filter";
import { nextSort, readSort, sortRows, writeSort, type SheetSort } from "@/lib/sheet/sort";
import { parseCellDate } from "@/lib/sheet/dates";
import { Sheet, type CellState, type GridColumn, type SheetItem } from "@/components/sheet/Sheet";
import type { EditValue } from "@/components/sheet/CellEditor";

type Booking = ReturnType<typeof useBooking>;
type Row = CampaignSheetRow<PitchRow>;
const STATE_ORDER: CampaignState[] = ["always", "active", "closed"];
const DEFAULTS: Filters = { state: DEFAULT_STATES };
const Dash = () => <span className="dash">—</span>;

/**
 * All campaigns as a spreadsheet (docs/designs/campaign-sheet section 9): one row per campaign, Ongoing always first. Campaign
 * renames it (campaigns.rename), State closes it (today's confirm, campaigns.close) or reopens it; the rest are counts.
 * ⌘Enter on Campaign opens it, on a status count opens it filtered to that status. Sort and the State filter live in the
 * address (?sort=, ?state=); the State filter starts on Active and Always. The grid is components/sheet/Sheet.tsx.
 */
export function CampaignsSheet({ b }: { b: Booking }) {
  const router = useRouter();
  const href = useHref();
  const zone = useZone();
  const today = todayStr(zone);
  const live = useMemo(() => liveCampaigns(b.campaigns), [b.campaigns]);

  // ---------- saving: a cell's value shows at once and stays until the snapshot catches up or the save fails ----------
  const [pending, setPending] = useState<Map<string, { value: string; status: CellState; error?: string }>>(new Map());
  const undoStack = useRef<string[]>([]);
  const k = (id: string, col: string) => `${id}\u0000${col}`;
  const setCell = (key: string, v: { value: string; status: CellState; error?: string } | null) =>
    setPending((m) => { const n = new Map(m); if (v) n.set(key, v); else n.delete(key); return n; });

  const ordered = useMemo(() => { const { active, closed } = sortCampaigns(live.values()); return new Map([...active, ...closed].map((c) => [c.id, c])); }, [live]);
  const base = useMemo(() => campaignSheetRows(ordered, b.pitches, (p) => !!followUpFor(p, today, zone), ROUTES.bookingPitches.title), [ordered, b.pitches, today, zone]);
  // Drop a pending value once the snapshot shows it (a "saved" one keeps its green corner for its 1.5 s).
  useEffect(() => {
    setPending((m) => {
      let changed = false;
      const n = new Map(m);
      for (const [key, v] of m) {
        if (v.status !== "saving") continue;
        const [id, col] = key.split("\u0000");
        const r = base.find((x) => x.id === id);
        if (r && (col === "name" ? r.name : r.state) === v.value) { n.set(key, { ...v, status: "saved" }); changed = true; }
      }
      return changed ? n : m;
    });
  }, [base]);
  const rows = useMemo(() => base.map((r) => {
    const name = pending.get(k(r.id, "name")), state = pending.get(k(r.id, "state"));
    return name || state ? { ...r, name: name && name.status !== "failed" ? name.value : r.name, state: state && state.status !== "failed" ? state.value as CampaignState : r.state } : r;
  }), [base, pending]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);

  const save = async (r: Row, col: "name" | "state", value: string, cmd: string, input: Record<string, unknown>, label: string) => {
    const key = k(r.id, col);
    setCell(key, { value, status: "saving" });
    try {
      const out = await runCommandFull(cmd, input);
      if (out.runId) undoStack.current.push(out.runId);
      setCell(key, { value, status: "saved" });
      toast({ key: `campaigns-sheet:${key}`, text: `${label} ${r.name}`, undoRunId: out.runId, ms: UNDO_MS });
      setTimeout(() => setPending((m) => { const c = m.get(key); if (c?.status !== "saved") return m; const n = new Map(m); n.delete(key); return n; }), 1500);
    } catch (e) {
      setCell(key, { value, status: "failed", error: e instanceof CommandError || e instanceof Error ? e.message : "error" });
    }
  };
  const retry = useRef<Map<string, () => void>>(new Map());
  const commit = (r: Row, key: string, v: EditValue) => {
    if (r.id === ONGOING || typeof v !== "string") return;
    if (key === "name") {
      const name = v.trim();
      if (!name || name === r.name) return;
      const go = () => void save(r, "name", name, "campaigns.rename", { id: r.id, name }, "Renamed");
      retry.current.set(k(r.id, key), go);
      go();
    }
    if (key === "state" && v !== r.state) {
      if (v === "closed") {
        if (!confirm(`Close ${r.name}? Its pitches stay in it, and the active ones show under Ongoing until you reopen it.`)) return;
        const go = () => void save(r, "state", "closed", "campaigns.close", { id: r.id }, "Closed");
        retry.current.set(k(r.id, key), go);
        go();
      } else if (v === "active") {
        const go = () => void save(r, "state", "active", "campaigns.reopen", { id: r.id }, "Reopened");
        retry.current.set(k(r.id, key), go);
        go();
      }
    }
  };
  const undo = async () => {
    const runId = undoStack.current.pop();
    if (!runId) { toast({ key: "campaigns-sheet:undo", text: "Nothing to undo on this page", ms: 4000 }); return; }
    try {
      const r = await runCommand<{ reverted: unknown[] }>("history.undoRun", { runId });
      toast({ key: "campaigns-sheet:undo", text: r.reverted.length ? "Undone" : "Not undone: it was changed again since.", ms: 5000 });
    } catch (e) {
      toast({ key: "campaigns-sheet:undo", text: `Couldn't undo: ${e instanceof Error ? e.message : "error"}`, ms: 6000 });
    }
  };

  // ---------- the address: sort and the State filter ----------
  const initial = useRef<URLSearchParams | null>(null);
  if (!initial.current) initial.current = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const keys = useMemo(() => ["name", "state", "pitches", ...STATUSES, "due", "lastContact", "started"], []);
  const [sort, setSortState] = useState<SheetSort | null>(() => readSort(initial.current!, keys));
  const [filters, setFiltersState] = useState<Filters>(() => readFilters(initial.current!, CAMPAIGN_FILTER_KEYS, DEFAULTS));
  const [settleKey, setSettleKey] = useState(0);
  const resettle = () => setSettleKey((n) => n + 1);
  const writeAddress = (s: SheetSort | null, f: Filters) => {
    const t = writeFilters(writeSort(new URLSearchParams(window.location.search), s), f, CAMPAIGN_FILTER_KEYS, DEFAULTS).toString();
    window.history.replaceState(null, "", `${window.location.pathname}${t ? `?${t}` : ""}`);
  };
  const setSort = (s: SheetSort | null) => { setSortState(s); writeAddress(s, filters); resettle(); };
  const setFilters = (f: Filters) => { setFiltersState(f); writeAddress(sort, f); resettle(); };

  const valuesOf = (r: Row, key: string) => (key === "state" ? [r.state] : []);
  const shown = useMemo(() => ongoingFirst(rows.filter((r) => passes(r, filters, valuesOf)),
    (rest) => sortRows(rest, sort, campaignSortValue, (key) => (key === "name" ? "text" : "value"), (r) => r.name)),
  [rows, filters, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const items: SheetItem[] = useMemo(() => shown.map((r) => ({ type: "row" as const, id: r.id })), [shown]);

  // ---------- columns ----------
  const day = (t: number) => (t ? fmtInstant(t, zone, { month: "short", day: "numeric", year: "numeric" }) : "");
  const cols: GridColumn<Row>[] = useMemo(() => {
    const count = (n: number) => (n ? String(n) : "");
    return [
      { key: "name", label: "Campaign", width: 240, text: (r) => r.name, edit: { kind: "text", value: (r) => r.name }, readOnly: (r) => r.id === ONGOING, clearable: false,
        link: (r) => ({ href: campaignHref(r.id) }) },
      { key: "state", label: "State", width: 104, text: (r) => STATE_LABEL[r.state],
        edit: { kind: "pick", options: [["active", "Active"], ["closed", "Closed"]], value: (r) => r.state }, readOnly: (r) => r.id === ONGOING, clearable: false },
      { key: "pitches", label: "Pitches", width: 84, text: (r) => String(r.pitches.length) },
      ...STATUSES.map((s): GridColumn<Row> => ({
        key: s, label: STATUS_LABEL[s], width: s === "declined" || s === "dropped" ? 118 : 96, text: (r) => count(r.counts[s]),
        render: (r) => (r.counts[s] ? String(r.counts[s]) : <Dash />),
        // A zero isn't a link: ⌘Enter on it opens the campaign (the Campaign column's link).
        link: (r) => (r.counts[s] ? { href: campaignHref(r.id, s) } : null),
      })),
      { key: "due", label: "Follow-ups due", width: 124, text: (r) => count(r.due), render: (r) => (r.due ? <span className="chip y">{r.due} due</span> : <Dash />) },
      { key: "lastContact", label: "Last contact", width: 120, text: (r) => day(r.lastContact) },
      { key: "started", label: "Started", width: 120, text: (r) => day(r.started) },
    ];
  }, [zone]); // eslint-disable-line react-hooks/exhaustive-deps

  const cellState = (id: string, col: string) => pending.get(k(id, col))?.status;
  const cellNote = (id: string, col: string): ReactNode => {
    const c = pending.get(k(id, col));
    return c?.status === "failed" ? <span className="sheet-bar-note bad" data-testid="cell-failed">Not saved: {c.error}. Enter tries again.</span> : null;
  };
  const navigate = (to: string, newTab: boolean) => { if (newTab) window.open(href(to), "_blank", "noreferrer"); else router.push(to); };

  const headerMenu = (key: string, close: () => void) => {
    const counts = key === "state" ? valueCounts(rows, key, filters, valuesOf, (v) => STATE_ORDER.indexOf(v as CampaignState)) : [];
    const all = counts.map((x) => x.value);
    const on = filters[key];
    return (<>
      <button type="button" role="menuitem" onClick={() => { setSort({ key, dir: "asc" }); close(); }} data-testid={`col-sort-asc-${key}`}>Sort ascending</button>
      <button type="button" role="menuitem" onClick={() => { setSort({ key, dir: "desc" }); close(); }} data-testid={`col-sort-desc-${key}`}>Sort descending</button>
      {key === "state" && <div className="sheet-menu-values" role="group" aria-label="Show State">
        {counts.map(({ value, n }) => (
          <label key={value || "blank"} className="sheet-menu-value">
            <input type="checkbox" checked={!on || on.includes(value)} onChange={() => setFilters(toggleValue(filters, key, value, all))} data-testid={`col-value-${key}-${value || "blank"}`} />
            <span>{value === BLANK ? "(Blank)" : STATE_LABEL[value as CampaignState] ?? value}</span><span className="s">{n}</span>
          </label>
        ))}
        {on && <button type="button" role="menuitem" onClick={() => setFilters(clearFilter(filters, key))} data-testid={`col-show-all-${key}`}>Show all</button>}
      </div>}
    </>);
  };

  const [picked, setPicked] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const chips = Object.entries(filters).map(([key, vs]) => (
    <span key={key} className="chip w lg" data-testid={`filter-chip-${key}`}>
      State: {vs.length ? vs.map((v) => STATE_LABEL[v as CampaignState] ?? v).join(", ") : "none"}
      <button type="button" aria-label="Clear the State filter" onClick={() => setFilters(clearFilter(filters, key))}>×</button>
    </span>
  ));
  const campaignsShown = shown.filter((r) => r.id !== ONGOING).length;

  return (
    <div className="grid min-w-0 gap-3" data-testid="campaigns-sheet">
      <div className="sheet-tools flex flex-wrap items-center gap-2">
        {chips}
        {dirty && <button type="button" className="chip a" onClick={resettle} data-testid="resort">Re-sort</button>}
        <span className="ml-auto s" data-testid="sheet-count">{campaignsShown} {campaignsShown === 1 ? "campaign" : "campaigns"}{shown.some((r) => r.id === ONGOING) ? " and Ongoing" : ""}</span>
      </div>
      <Sheet<Row> label="Campaigns" cols={cols} items={items} rows={byId} rowName={(r) => r.name} renderBand={() => null}
        sort={sort} onSort={(key) => setSort(nextSort(sort, key))} headerMenu={headerMenu} picked={picked} onPicked={setPicked}
        cellState={cellState} cellNote={cellNote} onCommit={commit} onRetry={(r, key) => retry.current.get(k(r.id, key))?.()} onUndo={() => void undo()}
        onNavigate={navigate} settleKey={settleKey} onDirty={setDirty} hiddenWhy="Hidden by the State filter"
        parseDate={(t) => parseCellDate(t, { zone })} today={today}
        empty={<div className="empty" data-testid="no-results"><span>No campaign matches. Clear the State filter to see them all.</span></div>} />
    </div>
  );
}
