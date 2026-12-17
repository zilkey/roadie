"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link, { useArtist, useZone } from "@/lib/artist";
import { todayStr } from "@/lib/booking";
import { CommandError, runCommand } from "@/lib/commands";
import { choicesOf, matchesSearch, STATE_LABEL, widthFor, type EmailList, type ListColumn, type Person } from "@/lib/emailList";
import { announceFansChanged, useFansOn } from "@/lib/fans-client";
import { nextSort, sortRows, type SheetSort } from "@/lib/sheet/sort";
import { Sheet, type CellState, type GridColumn, type SheetItem } from "@/components/sheet/Sheet";
import type { EditValue } from "@/components/sheet/CellEditor";
import { toast, UNDO_MS } from "@/components/Toasts";
import { ColumnsMenu, ConfirmDialog, Dialog, EmptyState, ErrorBox, ListToolbar, PageHeader, SearchBox, Segmented, useCommand, TextInput } from "@/components/ui";
import { arrange, bandRows, dropKey, orderPatch, swapWithNeighbour } from "@/lib/listView";
import { useListView } from "@/lib/useListViews";
import { RoadieList } from "./RoadieList";
import { date, monthLabel } from "@/lib/format";

/**
 * The Email list page (/email-list, admins): everyone in the band's Kit account as a spreadsheet, read and written live
 * (src/server/kit/list.ts). One screen, nothing tucked away: a row of boxes to add someone, a search box, the sheet. Every cell
 * saves itself, with Undo. Without Kit it shows the list Roadie keeps itself (RoadieList).
 */
export function EmailListPage() {
  const { role, doc } = useArtist();
  const on = useFansOn();
  const allowed = role === "admin" && on;
  const [list, setList] = useState<EmailList | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Kit's list lags its own writes by a moment: what was just changed here wins over a reload for a minute.
  const touched = useRef(new Map<number, { person: Person; at: number }>());
  const keep = useCallback((person: Person) => { touched.current.set(person.id, { person, at: Date.now() }); }, []);
  const loadedAt = useRef(0);
  const load = useCallback(async () => {
    loadedAt.current = Date.now();
    try {
      const l = await runCommand<EmailList>("emailList.get", {}, { autosave: true });
      if (l.connected) {
        for (const [id, t] of touched.current) {
          if (Date.now() - t.at > 60_000) { touched.current.delete(id); continue; }
          const i = l.people.findIndex((p) => p.id === id);
          if (i < 0) l.people.push(t.person); else l.people[i] = t.person;
        }
      }
      setList(l); setError(null);
    } catch (e) { loadedAt.current = 0; setError(e instanceof Error ? e.message : "Couldn't load the list."); }
  }, []);
  useEffect(() => {
    if (!allowed) return;
    void load();
    // Back from Kit in another tab: show what changed there.
    const back = () => { if (Date.now() - loadedAt.current > 30_000) void load(); };
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [allowed, load]);

  if (!doc) return null;
  const people = list?.connected ? list.people : null;
  const getting = people?.filter((p) => p.state === "active").length ?? 0;
  const roadieList = role === "admin" && on && !!list && !list.connected; // RoadieList brings its own header, with the buttons
  return (
    <div className="grid gap-3" data-testid="email-list">
      {!roadieList && <PageHeader title="Email list" center meta={people ? `${people.length} ${people.length === 1 ? "person" : "people"}, ${getting === people.length ? "all" : getting} getting your emails` : undefined} />}
      {role !== "admin" ? <div className="card"><span className="s">Only the band&apos;s admins see the email list.</span></div>
        : !on ? <div className="card" data-testid="email-list-off"><span className="s">The fan list is turned off for this band. Turn on Fans in <Link href="/admin/artist" className="link">General</Link>.</span></div>
        : <>
          {error && <div className="flex flex-wrap items-center gap-3"><ErrorBox error={error} /><button type="button" className="btn ghost sm" onClick={() => void load()} data-testid="email-list-retry">Try again</button></div>}
          {!list ? !error && <span className="s">Loading…</span>
            : list.connected ? <KitList list={list} setList={setList} keep={keep} reload={load} /> : <RoadieList />}
        </>}
    </div>
  );
}

type Loaded = Extract<EmailList, { connected: true }>;
type Edit = { id: number; col: string; value: string };
/** Unsubscribed says who did it: a band member in Roadie (by name), or they did, from an unsubscribe link in Kit. */
const whoLeft = (p: Person) => (p.state !== "cancelled" ? "" : p.unsubscribedBy ? ` · by ${p.unsubscribedBy.name ?? "the band"}` : " · by them");
const chipOf = (p: Person) => <span className={`chip ${p.state === "active" ? "g" : p.state === "inactive" ? "y" : ""}`}>{STATE_LABEL[p.state]}{whoLeft(p)}</span>;
const day = (iso: string | null) => (iso ? date(iso, { year: true }) : "");
const valueOf = (p: Person, col: string) => (col === "email" ? p.email : col === "firstName" ? p.firstName : p.fields[col.slice(2)] ?? "");
const withValue = (p: Person, col: string, v: string): Person => (col === "email" ? { ...p, email: v } : col === "firstName" ? { ...p, firstName: v } : { ...p, fields: { ...p.fields, [col.slice(2)]: v } });

/** The Kit list stays the spreadsheet Grid (not a DataTable): it is for bulk edits, every cell is a field, and changes save by themselves. */
function KitList({ list, setList, keep, reload }: { list: Loaded; setList: (f: (l: EmailList | null) => EmailList | null) => void; keep(p: Person): void; reload(): Promise<void> }) {
  const zone = useZone();
  const { people, columns } = list;
  const latest = useRef(people);
  latest.current = people;
  const put = useCallback((id: number, change: (p: Person) => Person) => {
    const cur = latest.current.find((p) => p.id === id);
    if (!cur) return;
    const next = change(cur);
    latest.current = latest.current.map((p) => (p.id === id ? next : p));
    keep(next);
    setList((l) => (l?.connected ? { ...l, people: l.people.map((p) => (p.id === id ? next : p)) } : l));
  }, [keep, setList]);

  // ---------- search and sort (never in the address: they hold people's names and addresses) ----------
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SheetSort | null>(null);
  const [settleKey, setSettleKey] = useState(0);
  const settle = () => setSettleKey((n) => n + 1);

  const choices = useMemo(() => new Map(columns.map((c) => [c.key, choicesOf(people.map((p) => p.fields[c.key] ?? ""))])), [columns, people]);
  // Widths come from what's there when the page opens or a column is added, so nothing jumps while typing.
  const widths = useMemo(() => new Map([["firstName", widthFor("First name", latest.current.map((p) => p.firstName))], ...columns.map((c): [string, number] => [c.key, widthFor(c.label, latest.current.map((p) => p.fields[c.key] ?? ""))])]), [columns]);
  const [back, setBack] = useState<Person | null>(null);
  const [leaving, setLeaving] = useState<Person | null>(null); // Unsubscribe asks first: fans are the one exception to Undo-instead-of-confirm
  const [picked, setPicked] = useState<string[]>([]); // ⌘C copies picked rows
  const allCols = useMemo((): GridColumn<Person>[] => [
    { key: "email", label: "Email", width: 236, clearable: false, text: (p) => p.email, edit: { kind: "text", value: (p) => p.email } },
    { key: "firstName", label: "First name", width: widths.get("firstName")!, text: (p) => p.firstName, edit: { kind: "text", value: (p) => p.firstName } },
    ...columns.map((c): GridColumn<Person> => {
      const opts = choices.get(c.key) ?? [];
      const value = (p: Person) => p.fields[c.key] ?? "";
      return {
        key: `f:${c.key}`, label: c.label, width: widths.get(c.key) ?? 130, text: value,
        edit: opts.length ? { kind: "pick", free: true, options: [["", "(Blank)"], ...opts.map((o): [string, string] => [o, o])], value } : { kind: "text", value },
      };
    }),
    { key: "state", label: "Status", width: 190, text: (p) => `${STATE_LABEL[p.state]}${whoLeft(p)}`, render: chipOf },
    { key: "addedAt", label: "Added", width: 120, text: (p) => day(p.addedAt) },
    { key: "leave", label: "Subscription", width: 130, text: (p) => (p.state === "cancelled" ? "Resubscribe" : p.state === "bounced" || p.state === "complained" ? "" : "Unsubscribe"),
      link: (p) => (p.state === "cancelled" ? { onOpen: () => setBack(p) } : p.state === "bounced" || p.state === "complained" ? null : { onOpen: () => setLeaving(p) }) },
  ], [columns, choices, widths]);

  // The person's own arrangement of the columns and grouping (src/lib/listView.ts): Email stays first.
  const lv = useListView("email-list");
  const { shown: arranged, menu } = useMemo(() => arrange(allCols.map((c) => ({ ...c, fixed: c.key === "email" })), lv.prefs), [allCols, lv.prefs]);
  const cols: GridColumn<Person>[] = arranged;
  const menuKeys = menu.map((m) => m.col.key), onKeys = new Set(menu.filter((m) => m.on).map((m) => m.col.key));
  const shownKeys = cols.map((c) => c.key).filter((k) => k !== "email");
  const saveOrder = (keys: string[], on: ReadonlySet<string> = onKeys) => lv.set(orderPatch(keys, on));
  const groupBy = lv.prefs.groupBy === "state" || lv.prefs.groupBy === "added" ? lv.prefs.groupBy : "none";

  const [only, setOnly] = useState<"all" | "unsubscribed">("all");
  const shown = useMemo(() => {
    const value = (p: Person, key: string) => (key === "addedAt" ? p.addedAt : key === "state" ? STATE_LABEL[p.state] : valueOf(p, key));
    return sortRows(people.filter((p) => (only === "all" || p.state === "cancelled" || p.state === "bounced" || p.state === "complained") && matchesSearch(p, query)), sort ?? { key: "addedAt", dir: "desc" }, value, (key) => (key === "addedAt" ? "value" : "text"), (p) => p.email);
  }, [people, query, sort, only]);
  const bands = useMemo(() => (groupBy === "none" ? [] : bandRows(shown, (p) => groupBy === "state" ? { key: p.state, label: STATE_LABEL[p.state] } : { key: (p.addedAt ?? "").slice(0, 7) || "none", label: p.addedAt ? monthLabel(p.addedAt.slice(0, 7)) : "No date" })), [shown, groupBy]);
  const items = useMemo((): SheetItem[] => groupBy === "none" ? shown.map((p) => ({ type: "row", id: String(p.id) }))
    : bands.flatMap((b) => [{ type: "band" as const, key: b.key }, ...b.rows.map((p) => ({ type: "row" as const, id: String(p.id) }))]), [shown, bands, groupBy]);
  const byId = useMemo(() => new Map(people.map((p) => [String(p.id), p])), [people]);

  // ---------- saving: each cell shows its new value at once; one person's saves go to Kit in the order they were made ----------
  const [cells, setCells] = useState<Map<string, { status: CellState; error?: string }>>(new Map());
  const cellKey = (id: string | number, col: string) => `${id}\u0000${col}`;
  const setCell = (k: string, v: { status: CellState; error?: string } | null) => setCells((m) => { const n = new Map(m); if (v) n.set(k, v); else n.delete(k); return n; });
  const queue = useRef(new Map<number, Promise<void>>());
  const undos = useRef<Edit[]>([]);
  const failed = useRef(new Map<string, Edit>());
  const save = (e: Edit, undoing = false) => {
    const person = latest.current.find((p) => p.id === e.id);
    if (!person) return;
    const before = valueOf(person, e.col), k = cellKey(e.id, e.col);
    if (before === e.value) return;
    if (e.col === "email" && !/^\S+@\S+\.\S+$/.test(e.value)) { setCell(k, { status: "failed", error: "that isn't an email address" }); return; }
    put(e.id, (p) => withValue(p, e.col, e.value));
    setCell(k, { status: "saving" });
    const patch = e.col === "email" ? { email: e.value } : e.col === "firstName" ? { firstName: e.value } : { fields: { [e.col.slice(2)]: e.value } };
    const go = async () => {
      try {
        await runCommand("emailList.update", { id: e.id, patch }, { autosave: true });
        failed.current.delete(k);
        setCell(k, { status: "saved" });
        setTimeout(() => setCells((m) => { if (m.get(k)?.status !== "saved") return m; const n = new Map(m); n.delete(k); return n; }), 1500);
        if (undoing) { toast({ key: "email-list", text: "Undone" }); return; }
        const back: Edit = { id: e.id, col: e.col, value: before };
        undos.current.push(back);
        const label = cols.find((c) => c.key === e.col)?.label ?? "";
        toast({ key: "email-list", text: `Saved ${label} · ${person.firstName || person.email}`, ms: UNDO_MS, onUndo: () => { undos.current = undos.current.filter((u) => u !== back); save(back, true); } });
      } catch (err) {
        failed.current.set(k, e);
        // Put back what Kit still has, unless the cell was changed again since.
        put(e.id, (p) => (valueOf(p, e.col) === e.value ? withValue(p, e.col, before) : p));
        const issue = err instanceof CommandError ? err.issues?.[0]?.message : undefined;
        setCell(k, { status: "failed", error: issue ?? (err instanceof Error ? err.message : "error") });
      }
    };
    queue.current.set(e.id, (queue.current.get(e.id) ?? Promise.resolve()).then(go));
  };
  const commit = (p: Person, col: string, v: EditValue) => { const t = typeof v === "string" ? v.trim() : ""; save({ id: p.id, col, value: col === "email" ? t.toLowerCase() : t }); };
  const undo = () => { const u = undos.current.pop(); if (u) save(u, true); else toast({ key: "email-list", text: "Nothing to undo on this page" }); };
  const cellNote = (id: string, col: string): ReactNode => {
    const c = cells.get(cellKey(id, col));
    return c?.status === "failed" ? <span className="sheet-bar-note bad" role="alert" data-testid="cell-failed">Not saved: {c.error}</span> : null;
  };

  // ---------- adding, and leaving ----------
  const added = (p: Person, isNew: boolean) => {
    keep(p);
    setList((l) => (l?.connected ? { ...l, people: [...l.people.filter((x) => x.id !== p.id), p] } : l));
    // Show them: a new person is on top of the whole list, someone already there is the only row.
    setSort(null); setQuery(isNew ? "" : p.email); settle();
  };
  // Unsubscribing is done at once, with Undo (nobody is deleted: they stay on the list, marked unsubscribed).
  const resub = useCommand();
  async function unsubscribe(p: Person) {
    try { await runCommand("emailList.unsubscribe", { id: p.id }); } catch (e) { toast({ key: "email-list", text: `Couldn't unsubscribe ${p.email}: ${e instanceof Error ? e.message : "error"}`, ms: 6000 }); return; }
    const me = p.unsubscribedBy ?? null;
    put(p.id, (x) => ({ ...x, state: "cancelled", unsubscribedBy: me ?? { name: null, at: new Date().toISOString() } }));
    toast({ key: "email-list", text: `Unsubscribed ${p.email}`, ms: UNDO_MS, onUndo: () => void putBack(p, true) });
    settle();
  }
  /** `undoing`: right after Unsubscribe, Kit hasn't been told yet, so this just cancels it. Anything later goes through the dialog (Kit emails them). */
  async function putBack(p: Person, undoing = false) {
    try {
      const r = await runCommand<{ resubscribed: boolean; kit: string; kitNote?: string; person: Person }>("emailList.resubscribe", { id: p.id, ...(back ? { confirmEmail: true } : {}) });
      if (r.resubscribed) {
        put(p.id, (x) => ({ ...x, state: r.person.state, unsubscribedBy: null }));
        toast({ key: "email-list", text: r.kitNote ?? `Resubscribed ${p.email}`, ms: undoing ? 6000 : UNDO_MS, ...(undoing ? {} : { onUndo: () => void unsubscribe({ ...p, state: "active", unsubscribedBy: null }) }) });
      } else toast({ key: "email-list", text: r.kitNote ?? `Kit didn't take ${p.email} back. Resubscribe them in Kit.`, ms: 10000 });
      setBack(null); settle();
    } catch (e) { resub.setError(e instanceof Error ? e.message : "error"); if (undoing) toast({ key: "email-list", text: `Couldn't resubscribe ${p.email}: ${e instanceof Error ? e.message : "error"}`, ms: 8000 }); }
  }

  return (
    <>
      <AddRow columns={columns} choices={choices} onAdded={added} />
      {list.waiting > 0 && <Waiting n={list.waiting} onSent={reload} />}
      <ListToolbar
        left={<>
          <SearchBox value={query} onChange={(v) => { setQuery(v); settle(); }} placeholder="Search names, emails, notes, anything" label="Search the email list" testid="email-list-search" />
          <Segmented label="Show" testid="email-list-filter" value={only} onChange={(v) => { setOnly(v); settle(); }} options={[{ value: "all", label: "Everyone", testid: "email-list-filter-all" }, { value: "unsubscribed", label: `Unsubscribed · ${people.filter((p) => p.state !== "active" && p.state !== "inactive").length}`, testid: "email-list-filter-unsubscribed" }]} />
          <NewColumn onAdded={(c) => setList((l) => (l?.connected && !l.columns.some((x) => x.key === c.key) ? { ...l, columns: [...l.columns, c] } : l))} />
        </>}
        count={<span data-testid="email-list-count">{query.trim() ? `${shown.length} of ${people.length}` : `${people.length} ${people.length === 1 ? "person" : "people"}`}</span>}
        group={{ groups: [{ key: "state", label: "Status" }, { key: "added", label: "Month added" }], value: groupBy, onChange: (k) => lv.set({ groupBy: k }) }}
        columns={<ColumnsMenu menu={menu} onSave={saveOrder} />} />
      <Sheet<Person> label="Email list" cols={cols} items={items} rows={byId} rowName={(p) => p.firstName || p.email} renderBand={(k) => { const b = bands.find((x) => x.key === k); return b ? <span className="band-row" data-testid={`band-${k}`}><b>{b.label}</b><span className="s">{b.rows.length} {b.rows.length === 1 ? "person" : "people"}</span></span> : null; }}
        onReorder={(from, to) => saveOrder(dropKey(menuKeys, from, to))}
        headerMenu={(k, close) => (<>
          <button type="button" role="menuitem" disabled={shownKeys.indexOf(k) <= 0} onClick={() => { saveOrder(swapWithNeighbour(menuKeys, shownKeys, k, -1)); close(); }} data-testid={`col-left-${k}`}>Move left</button>
          <button type="button" role="menuitem" disabled={shownKeys.indexOf(k) < 0 || shownKeys.indexOf(k) >= shownKeys.length - 1} onClick={() => { saveOrder(swapWithNeighbour(menuKeys, shownKeys, k, 1)); close(); }} data-testid={`col-right-${k}`}>Move right</button>
          <button type="button" role="menuitem" onClick={() => { const n = new Set(onKeys); n.delete(k); saveOrder(menuKeys, n); close(); }} data-testid={`col-hide-${k}`}>Hide column</button>
        </>)}
        sort={sort} onSort={(key) => { if (key !== "leave") { setSort(nextSort(sort, key)); settle(); } }} picked={picked} onPicked={setPicked}
        cellState={(id, col) => cells.get(cellKey(id, col))?.status} cellNote={cellNote} onCommit={commit}
        onRetry={(p, col) => { const e = failed.current.get(cellKey(p.id, col)); setCell(cellKey(p.id, col), null); if (e) save(e); }} onUndo={undo}
        onNavigate={() => {}} settleKey={settleKey} hiddenWhy="Doesn't match the search" parseDate={() => undefined} today={todayStr(zone)}
        empty={query.trim() ? <EmptyState compact testid="email-list-empty" title={`Nobody matches “${query.trim()}”.`} /> : <EmptyState testid="email-list-empty" title="Nobody is on the list yet." body="Add the first person above." />} />
      <ConfirmDialog open={!!leaving} danger title={`Unsubscribe ${leaving?.firstName ? `${leaving.firstName} (${leaving.email})` : leaving?.email ?? ""}?`} confirmLabel="Unsubscribe" testid="email-list-leave"
        body={<p>They&apos;ll stop getting your emails, and Kit only lets them back in if they confirm by email.</p>}
        onCancel={() => setLeaving(null)} onConfirm={() => { const p = leaving; setLeaving(null); if (p) void unsubscribe(p); }} />
      <Dialog open={!!back} onClose={() => { setBack(null); resub.setError(null); }} title={back?.unsubscribedBy ? `Resubscribe ${back.email}?` : `Send ${back?.email ?? ""} a confirm email?`} testid="email-list-resub">
        {back?.unsubscribedBy
          ? <p>{back.unsubscribedBy.name ?? "A band member"} unsubscribed them in Roadie. Kit puts them back on your list, and emails them a link to confirm if your signup form asks for one.</p>
          : <p>They unsubscribed themselves, so they have to opt in again. Kit emails them a link to confirm, and they&apos;re only back on your list if they click it. Only send it if they asked you to.</p>}
        <ErrorBox error={resub.error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn quiet" onClick={() => { setBack(null); resub.setError(null); }} data-testid="email-list-resub-cancel">Cancel</button>
          <button type="button" className="btn acc" onClick={() => back && void putBack(back)} data-testid="email-list-resub-ok">{back?.unsubscribedBy ? "Resubscribe" : "Send confirm email"}</button>
        </div>
      </Dialog>
    </>
  );
}

/** The always-open row: type, Tab across, Enter adds and goes back to Email for the next person. */
function AddRow({ columns, choices, onAdded }: { columns: ListColumn[]; choices: Map<string, string[]>; onAdded(p: Person, isNew: boolean): void }) {
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [note, setNote] = useState<{ bad: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const address = email.trim();
    if (busy) return;
    if (!/^\S+@\S+\.\S+$/.test(address)) { setNote({ bad: true, text: address ? "That doesn't look like an email address." : "Type their email address." }); box.current?.focus(); return; }
    setBusy(true); setNote(null);
    try {
      const filled = Object.fromEntries(Object.entries(fields).flatMap(([k, v]) => (v.trim() ? [[k, v.trim()]] : [])));
      const r = await runCommand<{ added: boolean; person: Person }>("emailList.add", { email: address, ...(firstName.trim() ? { firstName: firstName.trim() } : {}), ...(Object.keys(filled).length ? { fields: filled } : {}) });
      onAdded(r.person, r.added);
      if (r.added) { setEmail(""); setFirstName(""); setFields({}); setNote({ bad: false, text: `Added ${r.person.email}.` }); }
      else setNote({ bad: true, text: r.person.state === "active" || r.person.state === "inactive" ? `${r.person.email} is already on the list. Here's their row: change it there.` : `${r.person.email} was on the list and is ${STATE_LABEL[r.person.state].toLowerCase()}, so they can't be added back here. They can sign up again themselves.` });
    } catch (err) {
      setNote({ bad: true, text: (err instanceof CommandError && err.issues?.[0]?.message) || (err instanceof Error ? err.message : "Couldn't add them. Try again.") });
    } finally { setBusy(false); box.current?.focus(); }
  }
  return (
    <form className="card" style={{ padding: "12px 16px", gap: 8 }} onSubmit={submit} noValidate autoComplete="off" data-testid="email-add">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-[3_1_170px] gap-1"><span className="lbl">Email</span>
          <TextInput ref={box} className="min-w-0" type="email" value={email} aria-invalid={note?.bad || undefined} onChange={(e) => { setEmail(e.target.value); setNote(null); }} data-testid="email-add-email" /></label>
        <label className="grid min-w-0 flex-[1_1_90px] gap-1"><span className="lbl">First name</span>
          <TextInput className="min-w-0" value={firstName} maxLength={100} onChange={(e) => setFirstName(e.target.value)} data-testid="email-add-first-name" /></label>
        {columns.map((c) => {
          const opts = choices.get(c.key) ?? [];
          return (
            <label key={c.key} className="grid min-w-0 flex-[1_1_90px] gap-1"><span className="lbl">{c.label}</span>
              <TextInput className="min-w-0" value={fields[c.key] ?? ""} list={opts.length ? `email-add-${c.key}-list` : undefined} onChange={(e) => setFields({ ...fields, [c.key]: e.target.value })} data-testid={`email-add-${c.key}`} />
              {opts.length > 0 && <datalist id={`email-add-${c.key}-list`}>{opts.map((o) => <option key={o} value={o} />)}</datalist>}
            </label>
          );
        })}
        <button className="btn acc" disabled={busy} data-testid="email-add-submit">{busy ? "Adding…" : "Add to list"}</button>
      </div>
      <p className={note?.bad ? "err m-0" : "s m-0"} role="status" data-testid="email-add-note">{note?.text ?? "Only the email is needed. They're subscribed right away, with no email asking them to confirm."}</p>
    </form>
  );
}

/** People who signed up through Roadie and aren't in Kit: one button sends them. */
function Waiting({ n, onSent }: { n: number; onSent(): Promise<void> }) {
  const { call, busy, error } = useCommand();
  async function send() {
    const r = await call<{ sent: number; failed: number; left: number }>("fans.retryKit", {});
    if (!r) return;
    toast({ key: "email-list", text: r.failed ? `${r.sent} sent to Kit. Kit didn't take ${r.failed}.` : `${r.sent} sent to Kit.`, ms: 6000 });
    announceFansChanged();
    await onSent();
  }
  return (
    <div className="card" style={{ padding: "12px 16px" }} data-testid="email-list-waiting">
      <div className="flex flex-wrap items-center gap-3">
        <span>{n} {n === 1 ? "person who signed up isn’t" : "people who signed up aren’t"} on this list yet. Kit emails them a link to confirm.</span>
        <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void send()} data-testid="email-list-send">{busy ? "Sending…" : "Put them on the list"}</button>
      </div>
      <ErrorBox error={error} />
    </div>
  );
}

/** "+ New column": a custom field in Kit. */
function NewColumn({ onAdded }: { onAdded(c: ListColumn): void }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const { call, busy, error, setError } = useCommand();
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!label.trim()) return;
    const c = await call<ListColumn>("emailList.addColumn", { label: label.trim() });
    if (c) { onAdded(c); setOpen(false); }
  }
  return (
    <>
      <button type="button" className="btn ghost sm" onClick={() => { setLabel(""); setError(null); setOpen(true); }} data-testid="email-list-new-column">+ New column</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="New column" testid="email-list-column">
        <form className="grid gap-3" onSubmit={submit}>
          <label className="grid gap-1"><span className="lbl">Name</span>
            <TextInput autoFocus value={label} maxLength={60} placeholder="Like Favorite song" onChange={(e) => setLabel(e.target.value)} data-testid="email-list-column-name" /></label>
          <ErrorBox error={error} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn quiet" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn acc" disabled={busy || !label.trim()} data-testid="email-list-column-ok">Add column</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
