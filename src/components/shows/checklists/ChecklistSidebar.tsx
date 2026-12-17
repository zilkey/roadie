"use client";
import { useState } from "react";
import Link from "@/lib/artist";
import { EmptyState, ErrorBox, useCommand, TextInput } from "@/components/ui";
import { checklistCount, templateKind, type ChecklistKind, type ChecklistLike } from "@/lib/shows";
import { Menu } from "@/components/Menu";
import { ChecklistCard } from "./ChecklistCard";
import { useDragReorder } from "@/lib/drag-reorder";
import { moved, useChecklistTemplates } from "./shared";
import { Icon } from "@/components/ui/icons";

/** What the lists hang off: a show, a release, a song, or the Social Media sidebar (id = the artist's). */
export interface ChecklistHost {
  kind: ChecklistKind;
  id: string;
  artistId?: string;
  checklists: ChecklistLike[];
}

export interface ChecklistSidebarProps {
  host: ChecklistHost;
  admin: boolean;
  /** The heading: "Checklists" unless given (a song's say "To dos"). */
  title?: string;
}

const Chevron = ({ up }: { up?: boolean }) => (
  <Icon name={up ? "chevronUp" : "chevronDown"} size={16} />
);

export function ChecklistSidebar({ host, admin, title = "Checklists" }: ChecklistSidebarProps) {
  const lists = host.checklists;
  const { templates: all } = useChecklistTemplates(host.artistId, admin);
  const templates = all.filter((t) => templateKind(t) === host.kind);
  const at = { kind: host.kind, id: host.id };
  const { call, busy, error, setError } = useCommand();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [freshId, setFreshId] = useState<string>();
  const [draft, setDraft] = useState<string[] | null>(null);
  const liveTemplates = new Set(all.map((t) => t.id));
  const { done, total } = checklistCount(lists);
  // While reordering: the draft order, dropping lists since deleted and appending ones since added.
  const byId = new Map(lists.map((l) => [l.id, l]));
  const order = (draft ?? []).filter((id) => byId.has(id));
  if (draft) for (const l of lists) if (!order.includes(l.id)) order.push(l.id);
  const dr = useDragReorder((from, to) => setDraft(moved(order, from, to)));

  async function addTemplate(templateId: string) {
    await call("checklists.add", { ...at, templateId });
  }
  async function addBlank() {
    const n = name.trim();
    if (!n) return;
    const r = await call<{ id: string; listId: string }>("checklists.add", { ...at, name: n });
    if (!r) return;
    setFreshId(r.listId);
    setName("");
    setNaming(false);
  }

  // One "New list" dropdown: each template (in order), then Blank list, which becomes a name input + Add.
  const newListRow = naming ? (
    <>
      <TextInput className="!w-44" aria-label="List name" placeholder="List name" autoFocus value={name} data-testid="new-list-name"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") { setNaming(false); setName(""); }
          else if (e.key === "Enter") { e.preventDefault(); void addBlank(); }
        }} />
      <button type="button" className="btn acc" disabled={busy || !name.trim()} onClick={addBlank} data-testid="new-list-add">Add</button>
    </>
  ) : (
    <Menu label="New list" testid="new-list" trigger={<>+ New list <span aria-hidden>▾</span></>} items={[
      ...templates.map((t) => ({ key: `template-${t.id}`, label: t.name, onSelect: () => void addTemplate(t.id) })),
      { key: "blank", label: "Blank list", divider: templates.length > 0, onSelect: () => setNaming(true) },
    ]} />
  );

  if (draft) {
    const save = async () => {
      if (await call("checklists.reorder", { ...at, listIds: order })) setDraft(null);
    };
    return (
      <section className="card editing" data-testid="checklists" data-reordering="1">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-extrabold">{title}</h2>
          <span className="badge neutral sm">Reordering</span>
        </div>
        <p className="s muted">Drag lists to reorder them. Edit items right on the list — no need to come here.</p>
        <ul className="grid gap-2">
          {order.map((id, i) => {
            const l = byId.get(id)!;
            return (
              <li key={id} className="flex items-center gap-3 rounded-card border border-[var(--border)] bg-[var(--surface)] px-3 py-3"
                data-testid={`reorder-row-${id}`} {...dr.row(i)} {...dr.handle(i)}>
                <Icon name="grip" size={18} weight={3.2} className="shrink-0 cursor-grab text-[var(--muted)]" />
                <b className="min-w-0 flex-1 truncate">{l.name}</b>
                <span className="s muted shrink-0">{l.items.length} {l.items.length === 1 ? "item" : "items"}</span>
                <button type="button" className="icon-btn" aria-label={`Move ${l.name} up`} disabled={i === 0} onClick={() => setDraft(moved(order, i, i - 1))} data-testid={`reorder-up-${id}`}><Chevron up /></button>
                <button type="button" className="icon-btn" aria-label={`Move ${l.name} down`} disabled={i === order.length - 1} onClick={() => setDraft(moved(order, i, i + 1))} data-testid={`reorder-down-${id}`}><Chevron /></button>
              </li>
            );
          })}
        </ul>
        <ErrorBox error={error} />
        <div className="flex justify-end gap-3">
          <button type="button" className="btn ghost" onClick={() => { setDraft(null); setError(null); }} data-testid="reorder-cancel">Cancel</button>
          <button type="button" className="btn acc" disabled={busy} onClick={save} data-testid="reorder-save">Save order</button>
        </div>
      </section>
    );
  }

  return (
    <section className="grid gap-4" data-testid="checklists">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold">
          {title}{total > 0 && <> · <span data-testid="checklists-count">{done} of {total}</span></>}
        </h2>
        {admin && (
          <div className="flex items-center gap-2">
            <Link href={`/admin/checklists?tab=${host.kind}`} className="s underline" data-testid="manage-templates">Checklist templates</Link>
            {lists.length >= 2 && (
              <button type="button" className="card-edit" onClick={() => { setDraft(lists.map((l) => l.id)); setError(null); }} data-testid="checklists-edit">Edit</button>
            )}
          </div>
        )}
      </div>
      {lists.length === 0 ? (
        admin ? (
          <>
            <EmptyState compact testid="checklists-empty" title="No checklists yet." body="Start from one of your templates, or make a blank list."
              action={<div className="flex flex-wrap items-center gap-3" data-testid="new-list-row">{newListRow}</div>} />
            <p className="s muted">
              Templates live in <Link href={`/admin/checklists?tab=${host.kind}`} className="underline" data-testid="checklist-templates-link">Artist settings › Checklist templates</Link>
            </p>
          </>
        ) : (
          <EmptyState compact testid="checklists-empty" title="No checklists yet." />
        )
      ) : (
        <div className="grid gap-4">
          {lists.map((l) => (
            <ChecklistCard key={l.id} host={host} list={l} admin={admin} templateLive={!!l.templateId && liveTemplates.has(l.templateId)} autoFocusAdd={l.id === freshId} />
          ))}
        </div>
      )}
      {admin && lists.length > 0 && <div className="flex flex-wrap items-center justify-end gap-3" data-testid="new-list-row">{newListRow}</div>}
      <ErrorBox error={error} />
    </section>
  );
}
