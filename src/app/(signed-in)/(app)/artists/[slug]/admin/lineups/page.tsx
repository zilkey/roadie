"use client";
import { draftPath } from "@/schema/drafts";
import { useEffect, useRef, useState } from "react";
import { AdminOnly } from "@/components/Guard";
import { DataTable, ErrorBox, PageHeader, PickChip, useCommand, TextInput } from "@/components/ui";
import { Icons } from "@/components/people/shared";
import { useCollection } from "@/lib/firestore-hooks";
import { SaveStatus } from "@/components/SaveStatus";
import { DraftNote } from "@/components/drafts/UnfinishedCard";
import { useAutosave } from "@/lib/autosave";
import { useDraft } from "@/lib/drafts";
import { newMutationId } from "@/lib/commands";
import { useArtist } from "@/lib/artist";
import type { Artist, Musician } from "@/schema";
import { Icon } from "@/components/ui/icons";

type Cfg = { id?: string; name: string; billingName: string; musicianIds: string[] };

export default function LineupsPage() { return <AdminOnly><LineupsEditor /></AdminOnly>; }

/** Band Configurations: the lineups shows are booked under. Autosaved on its own, apart from the General page's links. */
function LineupsEditor() {
  const musicians = useCollection<Musician>("musicians");
  const { call, error, busy } = useCommand();
  const artist = useArtist().doc ?? undefined;
  const [cfgs, setCfgs] = useState<Cfg[]>([]);
  const ms = (musicians.rows ?? []).filter((m) => m.active).sort((a, b) => a.name.localeCompare(b.name));
  const resetFrom = (a: Artist) => setCfgs(a.configurations);
  const as = useAutosave({
    command: "artists.update", id: artist?.id ?? "", rev: artist?.rev, scope: "lineups", title: artist?.name, onUseTheirs: () => artist && resetFrom(artist),
    // Unsaved lineups from a page that closed before they were sent: show them while they go out.
    onRestore: (p) => { if (Array.isArray(p.configurations)) setCfgs(p.configurations as Cfg[]); },
  });
  const cfgDraft = useDraft(draftPath.newIn("configurations"), { name: "", billingName: "", musicianIds: [] as string[] }, { title: (v) => `New configuration${v.name ? ` · ${v.name}` : ""}` });
  const cfgMutation = useRef(newMutationId());
  const hasDraft = cfgDraft.restoredAt !== null;
  const [form, setForm] = useState<{ kind: "new" } | { kind: "edit"; key: string } | null | undefined>(undefined);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  // Follow the live document (someone else's edit, an Undo, the ids the server gave) whenever nothing of ours is waiting to be saved.
  // One that arrives while a save is still being wrapped up is taken once that save is done.
  const liveKey = JSON.stringify(artist ? artist.configurations : null);
  const skipped = useRef(false);
  useEffect(() => {
    if (!artist) return;
    if (as.isBusy()) { skipped.current = true; return; }
    skipped.current = false;
    resetFrom(artist);
  }, [liveKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (skipped.current && artist && !as.isBusy()) { skipped.current = false; resetFrom(artist); }
  }, [as.status]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!artist) return null;
  const name = artist.name;

  function editCfgs(next: Cfg[]) {
    setCfgs(next);
    const bad = next.find((c) => !c.name.trim() || !c.billingName.trim());
    if (bad) return as.hold("each configuration needs a name and a billing name");
    as.patch({ configurations: next });
  }
  const setCfg = (i: number, p: Partial<Cfg>) => editCfgs(cfgs.map((c, j) => (j === i ? { ...c, ...p } : c)));
  async function addConfig() {
    await cfgDraft.settle();
    await as.flush();
    const v = cfgDraft.value;
    const r = await call("artists.update", { id: artist!.id, patch: { configurations: [...cfgs, { name: v.name.trim(), billingName: v.billingName.trim() || name, musicianIds: v.musicianIds ?? [] }] } },
      { clientMutationId: cfgMutation.current, clearDraft: cfgDraft.draftId });
    // Close the new-configuration form, but only that: on a slow server the new row shows (live) before this answer,
    // and an Edit opened on it meanwhile must stay open.
    if (r) { await cfgDraft.clear({ reset: true }); cfgMutation.current = newMutationId(); setForm((f) => (f && f.kind === "edit" ? f : null)); }
  }
  const keyOf = (c: Cfg, i: number) => c.id ?? String(i);
  const cur = form === undefined ? (hasDraft ? { kind: "new" as const } : null) : form;
  const editI = cur?.kind === "edit" ? cfgs.findIndex((c, i) => keyOf(c, i) === cur.key) : -1;
  const open = cur?.kind === "new" || editI >= 0;
  const editC = editI >= 0 ? cfgs[editI] : null;
  const allMs = musicians.rows ?? [];
  const toggle = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const dv = cfgDraft.value;
  const fields = (p: string, v: { name: string; billingName: string }, set: (x: { name?: string; billingName?: string }) => void) => (
    <div className="cfg-fields">
      <div><label htmlFor={`${p}-name`}>Name</label><TextInput id={`${p}-name`}  placeholder="e.g. Quartet" value={v.name} onChange={(e) => set({ name: e.target.value })} data-testid={`${p}-name`} /></div>
      <div><label htmlFor={`${p}-billing`}>Billed as</label><TextInput id={`${p}-billing`}  placeholder={name} value={v.billingName} onChange={(e) => set({ billingName: e.target.value })} data-testid={`${p}-billing`} /></div>
    </div>
  );
  const members = (ids: string[], set: (ids: string[]) => void) => (
    <fieldset><legend>Who&apos;s usually playing</legend>
      <div className="cfg-members">{ms.map((m) => <PickChip key={m.id} on={ids.includes(m.id)} onToggle={() => set(toggle(ids, m.id))} testid={`config-member-${m.id}`}>{m.name}</PickChip>)}</div>
    </fieldset>
  );
  function done() {
    if (!editC) return;
    if (!editC.billingName.trim()) setCfg(editI, { billingName: name });
    setForm(null);
  }

  return (
    <div className="grid gap-6" onBlur={() => void as.flush()}>
      <PageHeader title="Lineups" meta="The band configurations you book under. Each show uses one." status={<SaveStatus {...as.statusProps} />} />
      <ErrorBox error={error} />
      <section className="card" data-testid="configs" aria-labelledby="cfg-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 id="cfg-title" className="text-lg font-extrabold">Lineups</h2>
          {!open && <button type="button" className="btn ghost" data-testid="add-config" onClick={() => setForm({ kind: "new" })}>
            <Icon name="plus" size={16} /> New configuration</button>}
        </div>
        {cur?.kind === "new" && cfgDraft.ready && (
          <form className="cfg-form" data-testid="new-config" onSubmit={(e) => { e.preventDefault(); void addConfig(); }}>
            <h3>New configuration</h3>
            {fields("new-config", dv, (x) => cfgDraft.setValue({ ...dv, ...x }))}
            {members(dv.musicianIds ?? [], (ids) => cfgDraft.setValue({ ...dv, musicianIds: ids }))}
            <DraftNote restoredAt={cfgDraft.restoredAt} status={cfgDraft.status} onStartOver={() => void cfgDraft.clear({ reset: true })} />
            <div className="cfg-actions">
              <button type="button" className="btn quiet" data-testid="new-config-cancel" onClick={() => { void cfgDraft.clear({ reset: true }); setForm(null); }}>Cancel</button>
              <button className="btn acc" disabled={busy || !dv.name.trim()} data-testid="new-config-add">Create configuration</button>
            </div>
          </form>
        )}
        {editC && (
          <form className="cfg-form" data-testid="edit-config" onSubmit={(e) => { e.preventDefault(); if (editC.name.trim()) done(); }}>
            <h3>Edit {editC.name}</h3>
            {fields("edit-config", editC, (x) => setCfg(editI, x))}
            {members(editC.musicianIds, (ids) => setCfg(editI, { musicianIds: ids }))}
            <div className="cfg-actions"><button className="btn acc" disabled={!editC.name.trim()} data-testid="edit-config-done">Done</button></div>
          </form>
        )}
        <DataTable<Cfg> label="Lineups" testid="configs-table" rows={cfgs} rowKey={(c) => keyOf(c, cfgs.indexOf(c))} rowTestid={(c) => `config-${keyOf(c, cfgs.indexOf(c))}`}
          rowAttrs={(c) => ({ "data-editing": editI === cfgs.indexOf(c) ? "1" : undefined })}
          empty={<p className="s text-center" data-testid="configs-empty">No lineups yet. Add one to start booking shows.</p>}
          columns={[
            { key: "name", header: "Name", priority: "title", className: "nm", cell: (c) => c.name },
            { key: "billed", header: "Billed as", priority: 1, cell: (c) => c.billingName },
            { key: "who", header: "Who's usually playing", priority: 2, className: "mem", cell: (c) => {
              const found = c.musicianIds.map((id) => allMs.find((m) => m.id === id)).filter((m): m is Musician => !!m);
              return found.length ? <span className="inline-flex flex-wrap gap-1">{found.map((m) => <span key={m.id} className="chip a">{m.name}</span>)}</span> : <span className="s">No one yet</span>;
            } },
            { key: "act", header: "", label: "Actions", priority: "detail", className: "act", cell: (c) => {
              const i = cfgs.indexOf(c), key = keyOf(c, i), isEditing = editI === i;
              return confirmKey === key ? (
                <><span>Remove {c.name}?</span>
                  <button type="button" className="btn danger sm" data-testid={`config-remove-yes-${key}`} onClick={() => { editCfgs(cfgs.filter((_, j) => j !== i)); setConfirmKey(null); if (isEditing) setForm(null); }}>Remove</button>{" "}
                  <button type="button" className="btn quiet sm" data-testid={`config-remove-keep-${key}`} onClick={() => setConfirmKey(null)}>Keep</button></>
              ) : (
                <><button type="button" className="icon-btn" aria-label={`Edit ${c.name}`} data-testid={`config-edit-${key}`} onClick={() => { setConfirmKey(null); setForm({ kind: "edit", key }); }}>{Icons.edit}</button>
                  <button type="button" className="icon-btn danger" aria-label={`Remove ${c.name}`} data-testid={`config-remove-${key}`} onClick={() => setConfirmKey(key)}>{Icons.trash}</button></>
              );
            } },
          ]} />
      </section>
    </div>
  );
}
