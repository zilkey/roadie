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
import { Dialog, ErrorBox, PageTitle, useCommand } from "@/components/ui";
import { RoadieList } from "./RoadieList";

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
  return (
    <div className="grid gap-3" data-testid="email-list">
      <PageTitle title="Email list" sub={people ? `${people.length} ${people.length === 1 ? "person" : "people"}, ${getting === people.length ? "all" : getting} getting your emails` : undefined} />
      {role !== "admin" ? <div className="card"><span className="s">Only the band&apos;s admins see the email list.</span></div>
        : !on ? <div className="card" data-testid="email-list-off"><span className="s">The fan list is turned off for this band. Turn on Fans in <Link href="/admin/artist" className="link">General Settings</Link>.</span></div>
        : <>
          {error && <div className="flex flex-wrap items-center gap-3"><ErrorBox error={error} /><button type="button" className="btn outline sm" onClick={() => void load()} data-testid="email-list-retry">Try again</button></div>}
          {!list ? !error && <span className="s">Loading…</span>
            : list.connected ? <KitList list={list} setList={setList} keep={keep} reload={load} /> : <RoadieList />}
        </>}
    </div>
  );
}

type Loaded = Extract<EmailList, { connected: true }>;
type Edit = { id: number; col: string; value: string };
const chipOf = (p: Person) => <span className={`chip ${p.state === "active" ? "g" : p.state === "inactive" ? "y" : ""}`}>{STATE_LABEL[p.state]}</span>;
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");
const valueOf = (p: Person, col: string) => (col === "email" ? p.email : col === "firstName" ? p.firstName : p.fields[col.slice(2)] ?? "");
const withValue = (p: Person, col: string, v: string): Person => (col === "email" ? { ...p, email: v } : col === "firstName" ? { ...p, firstName: v } : { ...p, fields: { ...p.fields, [col.slice(2)]: v } });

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
  const [leaving, setLeaving] = useState<Person | null>(null);
  const [picked, setPicked] = useState<string[]>([]); // ⌘C copies picked rows
  const cols = useMemo((): GridColumn<Person>[] => [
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
    { key: "state", label: "Status", width: 130, text: (p) => STATE_LABEL[p.state], render: chipOf },
    { key: "addedAt", label: "Added", width: 120, text: (p) => day(p.addedAt) },
    { key: "leave", label: "Remove", width: 110, text: (p) => (p.state === "cancelled" ? "" : "Unsubscribe"), link: (p) => (p.state === "cancelled" ? null : { onOpen: () => setLeaving(p) }) },
  ], [columns, choices, widths]);

  const shown = useMemo(() => {
    const value = (p: Person, key: string) => (key === "addedAt" ? p.addedAt : key === "state" ? STATE_LABEL[p.state] : valueOf(p, key));
    return sortRows(people.filter((p) => matchesSearch(p, query)), sort ?? { key: "addedAt", dir: "desc" }, value, (key) => (key === "addedAt" ? "value" : "text"), (p) => p.email);
  }, [people, query, sort]);
  const items = useMemo((): SheetItem[] => shown.map((p) => ({ type: "row", id: String(p.id) })), [shown]);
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
  const leave = useCommand();
  async function unsubscribe() {
    if (!leaving || !(await leave.call("emailList.unsubscribe", { id: leaving.id }))) return;
    put(leaving.id, (p) => ({ ...p, state: "cancelled" }));
    toast({ key: "email-list", text: `${leaving.email} won't get your emails any more.` });
    setLeaving(null); settle();
  }

  return (
    <>
      <AddRow columns={columns} choices={choices} onAdded={added} />
      {list.waiting > 0 && <Waiting n={list.waiting} onSent={reload} />}
      <div className="flex flex-wrap items-center gap-3">
        <input className="input min-w-0 flex-[1_1_280px]" style={{ maxWidth: 480 }} type="search" placeholder="Search names, emails, notes, anything" aria-label="Search the email list" value={query}
          onChange={(e) => { setQuery(e.target.value); settle(); }} data-testid="email-list-search" />
        <span className="s" role="status" data-testid="email-list-count">{query.trim() ? `${shown.length} of ${people.length}` : ""}</span>
        <NewColumn onAdded={(c) => setList((l) => (l?.connected && !l.columns.some((x) => x.key === c.key) ? { ...l, columns: [...l.columns, c] } : l))} />
      </div>
      <Sheet<Person> label="Email list" cols={cols} items={items} rows={byId} rowName={(p) => p.firstName || p.email} renderBand={() => null}
        sort={sort} onSort={(key) => { if (key !== "leave") { setSort(nextSort(sort, key)); settle(); } }} picked={picked} onPicked={setPicked}
        cellState={(id, col) => cells.get(cellKey(id, col))?.status} cellNote={cellNote} onCommit={commit}
        onRetry={(p, col) => { const e = failed.current.get(cellKey(p.id, col)); setCell(cellKey(p.id, col), null); if (e) save(e); }} onUndo={undo}
        onNavigate={() => {}} settleKey={settleKey} hiddenWhy="Doesn't match the search" parseDate={() => undefined} today={todayStr(zone)}
        hint="Click a cell and type to change it. Changes save by themselves."
        empty={<div className="empty" data-testid="email-list-empty"><span>{query.trim() ? `Nobody matches “${query.trim()}”.` : "Nobody is on the list yet. Add the first person above."}</span></div>} />
      <Dialog open={!!leaving} onClose={() => setLeaving(null)} title={`Unsubscribe ${leaving?.email ?? ""}?`} testid="email-list-leave">
        <p>They stop getting your emails. You can&apos;t undo this: only they can sign up again.</p>
        <ErrorBox error={leave.error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn text" onClick={() => setLeaving(null)} data-testid="email-list-leave-cancel">Cancel</button>
          <button type="button" className="btn danger" disabled={leave.busy} onClick={() => void unsubscribe()} data-testid="email-list-leave-ok">Unsubscribe</button>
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
    <form className="card" style={{ padding: "12px 16px", gap: 6 }} onSubmit={submit} noValidate autoComplete="off" data-testid="email-add">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-[3_1_170px] gap-1"><span className="lbl">Email</span>
          <input ref={box} className="input min-w-0" type="email" value={email} aria-invalid={note?.bad || undefined} onChange={(e) => { setEmail(e.target.value); setNote(null); }} data-testid="email-add-email" /></label>
        <label className="grid min-w-0 flex-[1_1_90px] gap-1"><span className="lbl">First name</span>
          <input className="input min-w-0" value={firstName} maxLength={100} onChange={(e) => setFirstName(e.target.value)} data-testid="email-add-first-name" /></label>
        {columns.map((c) => {
          const opts = choices.get(c.key) ?? [];
          return (
            <label key={c.key} className="grid min-w-0 flex-[1_1_90px] gap-1"><span className="lbl">{c.label}</span>
              <input className="input min-w-0" value={fields[c.key] ?? ""} list={opts.length ? `email-add-${c.key}-list` : undefined} onChange={(e) => setFields({ ...fields, [c.key]: e.target.value })} data-testid={`email-add-${c.key}`} />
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
    <div className="card" style={{ padding: "10px 16px" }} data-testid="email-list-waiting">
      <div className="flex flex-wrap items-center gap-3">
        <span>{n} {n === 1 ? "person who signed up isn’t" : "people who signed up aren’t"} on this list yet. Kit emails them a link to confirm.</span>
        <button type="button" className="btn outline sm" disabled={busy} onClick={() => void send()} data-testid="email-list-send">{busy ? "Sending…" : "Put them on the list"}</button>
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
      <button type="button" className="btn outline ml-auto" onClick={() => { setLabel(""); setError(null); setOpen(true); }} data-testid="email-list-new-column">+ New column</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="New column" testid="email-list-column">
        <form className="grid gap-3" onSubmit={submit}>
          <label className="grid gap-1"><span className="lbl">Name</span>
            <input className="input" autoFocus value={label} maxLength={60} placeholder="Like Favorite song" onChange={(e) => setLabel(e.target.value)} data-testid="email-list-column-name" /></label>
          <ErrorBox error={error} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn text" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn acc" disabled={busy || !label.trim()} data-testid="email-list-column-ok">Add column</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
