"use client";
import { Suspense, useMemo, useState } from "react";
import { AdminOnly } from "@/components/Guard";
import { Menu, type MenuItem } from "@/components/Menu";
import { Button, ConfirmDialog, Dialog, ErrorBox, ListView, PageHeader, PlusIcon, StatusBadge, TabBar, useTabParam, type ListColumn, type ListGroup } from "@/components/ui";
import { AddPerson } from "@/components/people/AddPerson";
import { PendingInvites } from "@/components/people/PendingInvites";
import { PersonSheet, type Removal } from "@/components/people/PersonSheet";
import { FieldError, Icons, TextField, derivePeople, firstName, guards, invalid, useAct, type Person } from "@/components/people/shared";
import { useCollection } from "@/lib/firestore-hooks";
import { useProfile } from "@/lib/auth";
import { useArtist } from "@/lib/artist";
import { PEOPLE_MESSAGES, TeamEmail, parseInstruments, type Musician, type User } from "@/schema";

export default function PeoplePage() { return <AdminOnly><Suspense fallback={null}><People /></Suspense></AdminOnly>; }

type Tab = "all" | "band" | "team" | "archived";
type Modal = { kind: Removal | "giveTeam" | "addBand"; p: Person; from: "menu" | "sheet" };

function People() {
  const me = useProfile();
  const { artistId } = useArtist();
  const users = useCollection<User>("users");
  const musicians = useCollection<Musician>("musicians");
  const [tab, setTab] = useTabParam<Tab>(["all", "band", "team", "archived"]);
  const [adding, setAdding] = useState(false);
  const [invitesKey, setInvitesKey] = useState(0);
  const [editKey, setEditKey] = useState<string | null>(null);
  const [modal, setModal] = useState<Modal | null>(null);
  const act = useAct();

  const all = useMemo(() => derivePeople(users.rows ?? [], musicians.rows ?? [], artistId, me.uid), [users.rows, musicians.rows, artistId, me.uid]);
  const live = all.filter((p) => !p.archived);
  const archived = all.filter((p) => p.archived);
  const counts = { all: live.length, band: live.filter((p) => p.band).length, team: live.filter((p) => p.role).length, archived: archived.length };
  const shown = tab === "archived" ? archived : tab === "band" ? live.filter((p) => p.band) : tab === "team" ? live.filter((p) => p.role) : live;
  const editing = editKey ? all.find((p) => p.id === editKey && !p.archived) ?? null : null;
  const loading = users.rows === null || musicians.rows === null;

  function menuFor(p: Person): MenuItem[] {
    if (p.archived) return [{ key: "restore", label: "Restore", icon: Icons.restore, onSelect: () => void restore(p) }];
    const g = guards(p, all);
    const items: MenuItem[] = [{ key: "edit", label: "Edit", icon: Icons.edit, onSelect: () => setEditKey(p.id) }];
    let first = true;
    const mid = (it: MenuItem) => { items.push(first ? { ...it, divider: true } : it); first = false; };
    if (p.band && !p.role) mid({ key: "give-team", label: "Give team access", icon: Icons.key, onSelect: () => setModal({ kind: "giveTeam", p, from: "menu" }) });
    if (p.role && !p.band) mid({ key: "add-to-band", label: "Add to band", icon: Icons.band, onSelect: () => setModal({ kind: "addBand", p, from: "menu" }) });
    if (p.role) mid({ key: "remove-team", label: "Remove team access", icon: Icons.signOut, disabled: !!g.removeTeam, hint: g.removeTeam ?? undefined, onSelect: () => setModal({ kind: "removeTeam", p, from: "menu" }) });
    if (p.band && p.role) mid({ key: "remove-band", label: "Remove from band", icon: Icons.minus, disabled: !!g.removeBand, hint: g.removeBand ?? undefined, onSelect: () => setModal({ kind: "removeBand", p, from: "menu" }) });
    if (p.band) items.push({ key: "archive", label: "Archive", icon: Icons.archive, danger: true, divider: true, disabled: !!g.archive, hint: g.archive ?? undefined, onSelect: () => setModal({ kind: "archive", p, from: "menu" }) });
    return items;
  }

  async function restore(p: Person) {
    if (p.m) await act.act("musicians.restore", { id: p.m.id });
  }

  const columns: ListColumn<Person>[] = [
    { key: "name", header: "Name", priority: "title", text: (p) => p.name, width: 240,
      // A band member's name is theirs on the roster: the same patch the person's sheet saves.
      edit: { kind: "text", clearable: false, can: (p) => !!p.m && !p.archived, value: (p) => p.name, save: (p, v) => (p.m && v.trim() && v.trim() !== p.name ? { cmd: "musicians.update", input: { id: p.m.id, patch: { name: v.trim() } } } : null) },
      cell: (p) => <><b>{p.name}</b>{p.me && <span className="s"> (you)</span>}</> },
    { key: "email", header: "Email", priority: "detail", className: "s", width: 260, text: (p) => p.email ?? "", cell: (p) => p.email },
    { key: "instruments", header: "Instruments", priority: "detail", width: 240, text: (p) => (p.m?.instruments ?? []).join(", "),
      // Plain comma-separated text, edited in the cell. Changing exactly one name renames it everywhere (song parts too); anything else saves the new list.
      edit: { kind: "text", clearable: false, can: (p) => !!p.m && p.band && !p.archived, value: (p) => (p.m?.instruments ?? []).join(", "),
        save: (p, v) => {
          if (!p.m) return null;
          const next = [...new Set(v.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean))];
          const was = p.m.instruments;
          if (!next.length || next.join("\n") === was.join("\n")) return null;
          const changed = next.map((x, i) => [was[i], x] as const).filter(([a, b]) => a !== b);
          if (next.length === was.length && changed.length === 1) return { cmd: "musicians.renameInstrument", input: { id: p.m.id, from: changed[0][0], to: changed[0][1] } };
          return { cmd: "musicians.update", input: { id: p.m.id, patch: { instruments: next } } };
        } },
      cell: instrumentsOf },
    { key: "access", header: "Team access", priority: "status", width: 190, text: (p) => (p.role ? (p.role === "admin" ? "Admin" : "Standard") : "No sign-in"), cell: (p) => p.role ? <span className="inline-flex flex-wrap items-center gap-2">{accessOf(p)}</span> : <span className="s">— no sign-in</span> },
    { key: "act", header: "", label: "Actions", className: "act", hideInCard: true, fixed: true, last: true, width: 64, cell: (p) => <Menu testid="person" label={`Actions for ${p.name}`} items={menuFor(p)} /> },
  ];

  const groups: ListGroup<Person>[] = [
    { key: "access", label: "Team access", of: (p) => ({ key: p.role ?? "none", label: p.role === "admin" ? "Admins" : p.role ? "Standard" : "No sign-in", sort: p.role === "admin" ? "0" : p.role ? "1" : "2" }) },
    { key: "band", label: "In the band", of: (p) => ({ key: p.band ? "band" : "other", label: p.band ? "Band members" : "Not in the band", sort: p.band ? "0" : "1" }) },
  ];

  return (
    <div className="grid gap-6">
      <PageHeader title="People" meta={<><b>Band members</b> play in the band. The <b>team</b> can sign in to Roadie.</>}
        primary={<Button variant="primary" icon={<PlusIcon />} onClick={() => setAdding(true)} testid="people-add-open">New person</Button>} />

      {adding && <AddPerson onClose={() => { setAdding(false); setInvitesKey((n) => n + 1); }} />}
      <PendingInvites refreshKey={invitesKey} />
      <ErrorBox error={act.error} />

      <TabBar<Tab> testid="people-tab" label="People" value={tab} onChange={setTab} options={[
        ["all", `All · ${counts.all}`], ["band", `Band members · ${counts.band}`], ["team", `Team · ${counts.team}`],
        ["archived", `Archived · ${counts.archived}`],
      ]} />

      <ListView<Person> pageKey="people" noun="people" groups={groups} label="People" testid="user-list" rows={shown} rowKey={(p) => p.id} rowTestid={(p) => `person-row-${p.key}`} loading={loading}
        empty={<p className="s" data-testid="people-empty">Nobody here.</p>} columns={columns}
        card={(p) => (
          <div className="grid gap-2">
            <div className="flex items-start justify-between gap-2">
              <div className="grid min-w-0"><b>{p.name}{p.me && <span className="s"> (you)</span>}</b><span className="s truncate">{p.email}</span></div>
              <Menu testid="person" label={`Actions for ${p.name}`} items={menuFor(p)} />
            </div>
            <div className="flex flex-wrap items-center gap-2">{accessOf(p)}</div>
            <div>{instrumentsOf(p)}</div>
          </div>
        )} />

      {archived.length > 0 && tab !== "archived" && (
        <p className="s flex flex-wrap items-center gap-2" data-testid="people-archived-note">
          {Icons.archive}
          <span>{archived.length} archived {archived.length === 1 ? "person is" : "people are"} hidden. Past shows and pay still list them.</span>
          <button type="button" className="link" onClick={() => setTab("archived")} data-testid="people-show-archived">Show archived</button>
        </p>
      )}

      {editing && <PersonSheet key={editing.id} person={editing} all={all} onClose={() => setEditKey(null)} onRemoval={(kind) => setModal({ kind, p: editing, from: "sheet" })} />}

      {modal && <PersonDialog modal={modal} onClose={() => setModal(null)} onDone={() => { if (modal.from === "sheet" || modal.kind === "archive" || modal.kind === "removeTeam") setEditKey(null); setModal(null); setInvitesKey((n) => n + 1); }} />}
    </div>
  );
}

function instrumentsOf(p: Person) {
  return p.m && p.band ? <span className={p.archived ? "s" : undefined} data-testid="instruments-text">{p.m.instruments.join(", ")}</span> : <span className="s">— not in band</span>;
}
function accessOf(p: Person) {
  return p.role ? <>
    <StatusBadge status={p.role === "admin" ? "admin" : "standard"} tone={p.role === "admin" ? "active" : "neutral"} label={p.role === "admin" ? "Admin" : "Standard"} testid="person-role" />
    {p.mcp && <StatusBadge status="ai" tone="neutral" label="AI" />}
  </> : <span className="s">— no sign-in</span>;
}

function PersonDialog({ modal, onClose, onDone }: { modal: Modal; onClose(): void; onDone(): void }) {
  const { kind, p } = modal;
  if (kind === "giveTeam") return <GiveTeam p={p} onClose={onClose} onDone={onDone} />;
  if (kind === "addBand") return <AddToBand p={p} onClose={onClose} onDone={onDone} />;
  return <Confirm kind={kind} p={p} onClose={onClose} onDone={onDone} />;
}

function Confirm({ kind, p, onClose, onDone }: { kind: Removal; p: Person; onClose(): void; onDone(): void }) {
  const { act, busy, error } = useAct();
  const text = {
    removeTeam: { title: `Remove team access for ${p.name}?`, ok: "Remove access", body: p.band ? `${p.name} can't sign in anymore. They stay a Band Member.` : `${p.name} can't sign in anymore. They'll be removed from People.` },
    removeBand: { title: `Remove ${p.name} from the band?`, ok: "Remove from band", body: `${p.name} will be dropped from future lineups. They keep Team access.` },
    archive: { title: `Archive ${p.name}?`, ok: "Archive", body: `${firstName(p.name)} loses their access and is hidden from People. Past shows and pay keep their name. You can restore them later.` },
  }[kind];
  async function go() {
    const r = kind === "removeTeam" ? await act("users.remove", { id: p.u!.id })
      : kind === "removeBand" ? await act("musicians.removeFromBand", { id: p.m!.id })
      : await act("musicians.archive", { id: p.m!.id });
    if (r) onDone();
  }
  return (
    <ConfirmDialog open title={text.title} confirmLabel={text.ok} danger={kind === "archive"} busy={busy} onConfirm={() => void go()} onCancel={onClose}
      body={<><p>{text.body}</p>{error && <div className="err" role="alert" data-testid="confirm-error">{error}</div>}</>} />
  );
}

function GiveTeam({ p, onClose, onDone }: { p: Person; onClose(): void; onDone(): void }) {
  const { act, busy, error, fields } = useAct();
  const [f, setF] = useState({ email: p.email, role: "member", mcp: false });
  const [local, setLocal] = useState<Record<string, string>>({});
  const errs = { ...fields, ...local };
  async function go(e: React.FormEvent) {
    e.preventDefault();
    const bad: Record<string, string> = {};
    if (!TeamEmail.safeParse(f.email).success) bad.email = PEOPLE_MESSAGES.email;
    setLocal(bad);
    if (Object.keys(bad).length) return;
    const r = await act("users.add", { email: f.email, name: p.name, role: f.role, mcpAccess: f.role === "admin" && f.mcp, musicianId: p.m!.id });
    if (r) onDone();
  }
  return (
    <Dialog open onClose={onClose} title={`Give ${p.name} Team access`} testid="give-team-dialog">
      <form onSubmit={go} noValidate className="grid gap-3">
        <TextField id="gt-email" label="Email" type="email" value={f.email} onChange={(v) => { setF({ ...f, email: v }); setLocal({}); }} error={errs.email} field="email" testid="give-email" hint="They sign in with this address. Nothing is emailed." />
        <fieldset className="grid gap-2 border-0 p-0 m-0 min-w-0">
          <legend className="lbl p-0 mb-1">Access level</legend>
          <label className="opt"><input type="radio" name="gt-role" checked={f.role === "member"} onChange={() => setF({ ...f, role: "member", mcp: false })} data-testid="give-role-member" /><span className="grid"><b>Standard</b><span className="s">Can see their earnings and expenses and shows, but can&apos;t book or see other finances</span></span></label>
          <label className="opt"><input type="radio" name="gt-role" checked={f.role === "admin"} onChange={() => setF({ ...f, role: "admin" })} data-testid="give-role-admin" /><span className="grid"><b>Admin</b><span className="s">Everything, including people, money and band settings.</span></span></label>
          {f.role === "admin" && (
            <label className="check ml-8"><input type="checkbox" id="gt-mcp" checked={f.mcp} onChange={(e) => setF({ ...f, mcp: e.target.checked })} data-testid="give-mcp" {...invalid("gt-mcp", errs.mcpAccess)} /><span className="grid"><b>AI (MCP) access</b><span className="s">Lets this Admin connect an AI assistant to the band&apos;s data and see Roadie. Admins only.</span></span></label>
          )}
          <FieldError id="gt-mcp" field="mcpAccess" error={errs.mcpAccess} />
        </fieldset>
        {error && <div className="err" role="alert" data-testid="confirm-error">{error}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn quiet" onClick={onClose} data-testid="give-cancel">Cancel</button>
          <button className="btn acc" disabled={busy} data-testid="give-submit">Give team access</button>
        </div>
      </form>
    </Dialog>
  );
}

function AddToBand({ p, onClose, onDone }: { p: Person; onClose(): void; onDone(): void }) {
  const { act, busy, error, fields } = useAct();
  const [text, setText] = useState("");
  const [local, setLocal] = useState<string>();
  const err = fields.instruments ?? local;
  async function go(e: React.FormEvent) {
    e.preventDefault();
    const list = parseInstruments(text);
    if (!list.length) return setLocal(PEOPLE_MESSAGES.instruments);
    const r = await act("users.addToBand", { id: p.u!.id, instruments: list });
    if (r) onDone();
  }
  return (
    <Dialog open onClose={onClose} title={`Add ${p.name} to the band`} testid="add-band-dialog">
      <form onSubmit={go} noValidate className="grid gap-3">
        <TextField id="ab-instruments" label="Instruments · required" value={text} onChange={(v) => { setText(v); setLocal(undefined); }} error={err} field="instruments" testid="band-instruments" hint="Separate with commas." />
        {error && <div className="err" role="alert" data-testid="confirm-error">{error}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn quiet" onClick={onClose} data-testid="band-cancel">Cancel</button>
          <button className="btn acc" disabled={busy} data-testid="band-submit">Add to band</button>
        </div>
      </form>
    </Dialog>
  );
}
