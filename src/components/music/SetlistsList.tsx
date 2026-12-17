"use client";
import { useRef, useState } from "react";
import Link, { useArtistRouter as useRouter } from "@/lib/artist";
import { Button, ListView, Drawer, EmptyState, ErrorBox, PlusIcon, useCommand, type ListColumn, TextInput } from "@/components/ui";
import { useProfile } from "@/lib/auth";
import { fmtDur } from "@/lib/shows";
import { DEFAULT_TRANSITION_SEC, setlistTotal } from "@/lib/music";
import { newMutationId } from "@/lib/commands";
import { useMusic } from "./common";

/** New setlist template: a drawer asking its name, then the template's own page. The button is the page's primary action. */
export function NewSetlist({ testid = "new-setlist-open" }: { testid?: string } = {}) {
  const router = useRouter();
  const { call, error, busy, setError } = useCommand();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const mutationId = useRef(newMutationId());
  function close() { setOpen(false); setName(""); setError(null); }
  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const r = await call("setlistTemplates.create", { name: name.trim() }, { clientMutationId: mutationId.current });
    if (r?.id) router.push(`/setlists/${r.id}`);
  }
  return (
    <>
      <Button variant="primary" icon={<PlusIcon />} testid={testid} onClick={() => setOpen(true)}>New setlist</Button>
      <Drawer open={open} onClose={close} title="New setlist" header={<b>New setlist</b>} testid="new-setlist-drawer">
        <form className="grid gap-3 p-4" onSubmit={create}>
          <label className="grid gap-1"><span className="lbl">Name</span>
            <TextInput placeholder="Two-hour dinner set" value={name} onChange={(e) => setName(e.target.value)} autoFocus data-testid="new-setlist-name" /></label>
          <div className="flex gap-2">
            <Button variant="primary" type="submit" disabled={busy || !name.trim()} testid="new-setlist">Save</Button>
            <Button onClick={close}>Cancel</Button>
          </div>
          <ErrorBox error={error} />
        </form>
      </Drawer>
    </>
  );
}

/** The Setlist Templates page body: every template with its song count and running time. */
export function SetlistsList() {
  const admin = useProfile().role === "admin";
  const m = useMusic();
  const rows = [...m.templates].sort((a, b) => a.name.localeCompare(b.name));
  type Row = (typeof rows)[number];
  const songs = (s: Row) => s.items.filter((i) => i.type === "song").length;
  const columns: ListColumn<Row>[] = [
    { key: "name", header: "Name", priority: "title", className: "name", text: (s) => s.name, width: 280, cell: (s) => <Link href={`/setlists/${s.id}`} className="nm">{s.name}</Link>,
      edit: { kind: "text", can: () => admin, clearable: false, value: (s) => s.name, save: (s, v) => (v.trim() && v.trim() !== s.name ? { cmd: "setlistTemplates.update", input: { id: s.id, patch: { name: v.trim() } } } : null) } },
    { key: "songs", header: "Songs", align: "end", priority: 1, cell: (s) => songs(s) },
    { key: "time", header: "Time", align: "end", priority: 2, cell: (s) => fmtDur(setlistTotal(s.items, DEFAULT_TRANSITION_SEC)) },
  ];
  return (
    <div data-testid="setlists-list">
      <ListView<Row> pageKey="setlist-templates" label="Setlist templates" testid="setlists-table" rows={rows} columns={columns} loading={m.loading} rowKey={(s) => s.id} rowTestid={(s) => `setlist-${s.id}`} rowHref={(s) => `/setlists/${s.id}`}
        empty={<EmptyState title="No setlist templates yet" body="A template is a reusable list of songs and breaks you can start a show's setlist from." action={admin ? <NewSetlist testid="new-setlist-empty" /> : undefined} />} />
    </div>
  );
}
