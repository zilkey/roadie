"use client";
import { celebrateShowAdded } from "@/components/Celebrate";
import { CommandError, runCommandFull } from "@/lib/commands";
import { useEffect, useRef, useState } from "react";
import { runCommandQuiet } from "@/lib/commands";
import { useSearchParams } from "next/navigation";
import Link, { useArtistRouter } from "@/lib/artist";
import { useCollection } from "@/lib/firestore-hooks";
import { Button, ErrorBox, IconButton, PlusIcon, StatusBadge, useCommand, useUndo } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import { date } from "@/lib/format";
import { DRAFT_TITLE, FINISH, missingFor, type DraftKind } from "@/lib/recordDrafts";

/**
 * "New" = create, then edit. Pressing New makes the record at once, as a draft (drafts.start), and opens its page with ?new=1 so the
 * title is focused. The page shows a Draft badge and its own finish button ("Add show"); nothing is ever added by itself.
 */
export function useNewRecord(kind: DraftKind) {
  const { call, busy, error } = useCommand();
  const router = useArtistRouter();
  async function start(extra: { pitchId?: string; date?: string; writing?: boolean } = {}, replace = false, query = "") {
    const r = await call<{ id: string }>("drafts.start", { kind, ...extra });
    if (r?.id) (replace ? router.replace : router.push)(`${FINISH[kind].list}/${r.id}?new=1${query}`);
    return r?.id;
  }
  return { start, busy, error };
}

/** The "New show" button: the view's one primary action (or the empty state's). */
export function NewRecordButton({ kind, label, testid, extra, variant = "primary" }: {
  kind: DraftKind; label?: string; testid?: string; extra?: { pitchId?: string; date?: string; writing?: boolean }; variant?: "primary" | "secondary";
}) {
  const n = useNewRecord(kind);
  return <Button variant={variant} icon={<PlusIcon />} testid={testid} disabled={n.busy} onClick={() => void n.start(extra)}>{label ?? `New ${FINISH[kind].noun}`}</Button>;
}

/** True on the page a New button just opened (?new=1): focus its title. */
export function useJustCreated(): boolean {
  return useSearchParams().get("new") === "1";
}

const leaving = new Map<string, ReturnType<typeof setTimeout>>();
/**
 * "New" makes the draft at once, but a draft nobody typed into is not kept: leaving its page (or closing the tab) throws it away, so
 * opening New and walking off leaves nothing behind. The server only drops a draft that has never been edited (drafts.dropUntouched),
 * and drafts.start sweeps any a closed tab left. The short delay lets React's dev double-mount (and a quick back-and-forth) keep it.
 */
function useDropUntouched(kind: DraftKind, id: string, draft: boolean) {
  useEffect(() => {
    if (!draft) return;
    const key = `${kind}/${id}`;
    clearTimeout(leaving.get(key));
    const drop = () => void runCommandQuiet("drafts.dropUntouched", { kind, id }).catch(() => undefined);
    window.addEventListener("pagehide", drop);
    return () => { window.removeEventListener("pagehide", drop); leaving.set(key, setTimeout(drop, 3000)); };
  }, [kind, id, draft]);
}

/**
 * What a record page needs while its record is a draft: the badge, the finish button (disabled, with the reason, until the record
 * has what it needs), a "Discard draft" menu row, and the line saying what is missing. `onAdded` runs after it is added.
 */
export function useDraftParts(kind: DraftKind, record: { id: string; draft?: boolean } & Record<string, unknown>, opts: { onAdded?(): void; onDiscarded?(): void } = {}) {
  const { busy: cmdBusy, error, setError } = useCommand();
  const [adding, setAdding] = useState(false);
  const busy = cmdBusy || adding;
  useDropUntouched(kind, record.id, !!record.draft);
  const undo = useUndo();
  const router = useArtistRouter();
  const f = FINISH[kind];
  const draft = !!record.draft;
  const missing = missingFor(kind, record);
  async function add(status?: "hold" | "confirmed") {
    setError(null);
    setAdding(true);
    let runId: string | undefined;
    try { runId = (await runCommandFull("drafts.publish", { kind, id: record.id, ...(status ? { status } : {}) })).runId; }
    catch (e) { const ce = e as CommandError; setError(ce.issues?.length ? `${ce.message}: ${ce.issues.map((i) => `${i.path} ${i.message}`).join("; ")}` : ce.message); }
    finally { setAdding(false); }
    if (runId) {
      opts.onAdded?.();
      if (kind === "shows") {
        const r = record as { venue?: { name?: string }; editionName?: string; place?: { city?: string }; date?: string };
        celebrateShowAdded(r.venue?.name ?? r.editionName ?? r.place?.city ?? "the show", r.date ?? "", runId);
      }
      // No longer new: the address says so (a reload or a shared link must not reopen it as a fresh record).
      const q = new URLSearchParams(window.location.search);
      if (q.get("new") === "1") { q.delete("new"); router.replace(`${f.list}/${record.id}${q.size ? `?${q}` : ""}`); }
    }
  }
  async function discard() {
    if (await undo.run("drafts.discard", { kind, id: record.id }, { done: "Draft discarded", key: `discard:${record.id}` })) {
      opts.onDiscarded?.();
      router.replace(f.list);
    }
  }
  return {
    draft, missing,
    badge: draft ? <StatusBadge status="draft" label="Draft" testid="draft-badge" /> : undefined,
    // A show is added as a hold (the safe default) or, when it is booked, confirmed; the rest have one button.
    primary: draft ? <Button variant="primary" testid={f.testid} disabled={busy || !!missing} title={missing ?? undefined} onClick={() => void add(kind === "shows" ? "hold" : undefined)}>{kind === "shows" ? "Add as hold" : f.label}</Button> : undefined,
    secondary: draft && kind === "shows" ? <Button variant="secondary" testid="show-save-confirmed" disabled={busy || !!missing} title={missing ?? undefined} onClick={() => void add("confirmed")}>Add confirmed</Button> : undefined,
    discardItem: draft ? <button type="button" role="menuitem" className="menu-item danger" disabled={undo.busy} onClick={() => void discard()} data-testid="draft-discard">Discard draft</button> : undefined,
    note: draft ? <span data-testid="draft-note">{missing ? `Not added yet. ${missing} to add this ${f.noun}.` : `Not added yet. Add it when it is ready.`}</span> : undefined,
    error: error ?? undo.error,
  };
}

/**
 * The draft strip for pages that are not on PageHeader yet: badge, what is missing, Add and Discard in one row under the title.
 * (PageHeader pages pass the same parts to `status`, `primary` and `menu`.)
 */
export function DraftBar({ kind, record, onAdded }: { kind: DraftKind; record: { id: string; draft?: boolean } & Record<string, unknown>; onAdded?(): void }) {
  const d = useDraftParts(kind, record, { onAdded });
  if (!d.draft) return null;
  return (
    <div className="card flex flex-wrap items-center gap-3" data-testid="draft-bar">
      {d.badge}
      <span className="s min-w-0 grow">{d.note}</span>
      {d.primary}
      <DiscardLink kind={kind} id={record.id} />
      <ErrorBox error={d.error} />
    </div>
  );
}

function DiscardLink({ kind, id }: { kind: DraftKind; id: string }) {
  const undo = useUndo();
  const router = useArtistRouter();
  return <Button variant="quiet" disabled={undo.busy} testid="draft-discard" onClick={() => void (async () => { if (await undo.run("drafts.discard", { kind, id }, { done: "Draft discarded", key: `discard:${id}` })) router.replace(FINISH[kind].list); })()}>Discard draft</Button>;
}

const COLLECTION: Record<DraftKind, string> = { shows: "shows", songs: "songs", releases: "releases", tours: "tours", rehearsals: "rehearsals" };
function draftTitle(kind: DraftKind, d: Record<string, unknown>): string {
  const own = (v: unknown, placeholder: string) => (typeof v === "string" && v.trim() && v !== (DRAFT_TITLE as Record<string, string>)[kind] ? v : placeholder);
  switch (kind) {
    case "shows": {
      const venue = d.venue as { name?: string } | undefined;
      const where = venue?.name ?? (typeof d.editionName === "string" ? d.editionName : (d.place as { city?: string } | undefined)?.city);
      return [where ?? "Untitled show", d.date ? date(String(d.date)) : ""].filter(Boolean).join(" · ");
    }
    case "songs": return own(d.title, "Untitled song");
    case "releases": return own(d.title, "Untitled release");
    case "tours": return own(d.name, "Untitled tour");
    case "rehearsals": return `Untitled rehearsal${d.date ? ` · ${date(String(d.date))}` : ""}`;
  }
}

/**
 * Drafts of a kind, for admins only (every list and total leaves them out): one quiet "N drafts" row that opens to each draft's
 * name (or "Untitled"), when it was created and a trash icon (Undo brings it back). Each opens its page, where it is finished.
 * Nothing shows when there are none.
 */
export function DraftsStrip({ kind }: { kind: DraftKind }) {
  const rows = (useCollection<Record<string, unknown>>(COLLECTION[kind], { includeDrafts: true }).rows ?? []).filter((d) => d.draft && ((d.rev as number | undefined) ?? 1) > 1); // one nobody typed into is on its way out: not listed
  const [open, setOpen] = useState(false);
  const undo = useUndo();
  if (!rows.length) return null;
  const made = (d: Record<string, unknown>) => { const t = d.createdAt as { toMillis?(): number } | undefined; return t?.toMillis ? date(t.toMillis()) : ""; };
  return (
    <section className="rounded-card border border-border bg-surface" aria-label="Drafts" data-testid={`${kind}-drafts`}>
      <button type="button" className="flex h-control w-full items-center gap-2 bg-transparent px-3 text-left text-sm font-semibold text-muted" aria-expanded={open} data-testid={`${kind}-drafts-toggle`} onClick={() => setOpen(!open)}>
        <Icon name={open ? "chevronDown" : "chevronRight"} size={16} />
        <StatusBadge status="draft" label="Draft" />
        {rows.length} {rows.length === 1 ? "draft" : "drafts"}
      </button>
      {open && (
        <ul className="m-0 grid list-none gap-0 border-t border-border p-0" data-testid={`${kind}-drafts-list`}>
          {rows.map((d) => (
            <li key={d.id as string} className="flex min-h-[40px] items-center gap-3 px-3 text-sm">
              <Link href={`${FINISH[kind].list}/${d.id}`} className="min-w-0 truncate font-semibold" data-testid="draft-link">{draftTitle(kind, d)}</Link>
              {made(d) && <span className="s shrink-0">created {made(d)}</span>}
              <span className="grow" />
              <IconButton label={`Discard ${draftTitle(kind, d)}`} testid="draft-trash" disabled={undo.busy}
                onClick={() => void undo.run("drafts.discard", { kind, id: d.id }, { done: "Draft discarded", key: `discard:${d.id}` })}><Icon name="trash" size={16} /></IconButton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The old /new URL: makes the draft and goes to its page (once, even when React runs the effect twice). */
export function NewRedirect({ kind, extra, query }: { kind: DraftKind; extra?: { pitchId?: string; date?: string; writing?: boolean }; query?: string }) {
  const n = useNewRecord(kind);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void n.start(extra, true, query);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div data-testid="new-redirect"><ErrorBox error={n.error} /></div>;
}
