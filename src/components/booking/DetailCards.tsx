"use client";
import { usePageLabel } from "@/components/ui/Breadcrumbs";
import { useCallback, useId, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import { useArtist } from "@/lib/artist";
import { FlagIcon } from "./common";
import { PencilButton } from "@/components/InlineValue";
import { AskToEdit } from "./AskToEdit";

/** Shown at the top of an editing shared card. */
export const SHARED_WARN = "Every band on Roadie sees these details.";
/** The venue version points at the band's private notes. */
export const VENUE_SHARED_WARN = "Every band on Roadie sees these details. Keep private notes in “Our notes” below.";

const Svg = ({ children, size = 16 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">{children}</svg>
);
const GlobeIcon = ({ size }: { size?: number }) => <Svg size={size}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" /></Svg>;
const AlertIcon = ({ size }: { size?: number }) => <Svg size={size}><path d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" /><path d="M12 9v4M12 17h.01" /></Svg>;
const LockIcon = ({ size }: { size?: number }) => <Svg size={size}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 018 0v3" /></Svg>;

/**
 * A record page: the kit's PageHeader (path-accurate breadcrumbs, the title with its StatusBadge, one primary action, the ⋯ menu,
 * the meta line), then the page's content. On a wide screen the cards sit in two columns; the tab bar, group labels and anything
 * that isn't a card span both. `parents` are the crumbs for a visit with no trail (a shared link); the way actually taken wins.
 * Pages outside Booking still pass the older `back` / `pill` / `more`, which keep the older header until they move to the kit.
 */
export function DetailPage({ parents, back, title, label, status, pill, meta, primary, menu, more, tab, children, testid, wide, recordId }: {
  parents?: { label: string; href: string }[]; back?: ReactNode; title: ReactNode; /** The page's name as plain text, when `title` isn't (the phone's top bar, the crumbs). */ label?: string;
  status?: ReactNode; /** @deprecated older header only */ pill?: ReactNode; meta?: ReactNode; primary?: ReactNode; menu?: ComponentProps<typeof PageHeader>["menu"]; /** @deprecated older header only */ more?: ReactNode;
  tab?: { label: string; href: string }; children: ReactNode; testid?: string;
  /** The record's id, as data-record-id (the place pages: the same page opens from the place's route and its pitch's). */
  recordId?: string;
  /** A page that lays cards side by side (a tour's Plan tab): up to 1240 px instead of one 860 px column. */
  wide?: boolean;
}) {
  usePageLabel(label ?? (typeof title === "string" ? title : undefined));
  if (back === undefined) {
    return (
      <div className="d-page cols2" data-testid={testid} data-record-id={recordId}>
        <PageHeader title={title} label={label} status={status} primary={primary} menu={menu} meta={meta} parents={parents} tab={tab} />
        {children}
      </div>
    );
  }
  return (
    <div className={wide ? "d-page wide" : "d-page"} data-testid={testid} data-record-id={recordId}>
      <header className="d-head">
        {back}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="page-title" data-testid="page-title">{title}</h1>
              {pill ?? status}
            </div>
            {meta && <span className="text-base text-muted">{meta}</span>}
          </div>
          {more}
        </div>
      </header>
      {children}
    </div>
  );
}

/** The "On the Pitch List" pill: filled flag, pitch color. */
export function PitchedPill() {
  return <span className="d-pitched"><FlagIcon filled />On the Pitch List</span>;
}

/** The label row above a run of cards: shared with every band, or private to this artist. Cards stay direct children of the page grid. */
export function CardGroup({ kind, children }: { kind: "shared" | "private"; children: ReactNode }) {
  const { name } = useArtist();
  const priv = kind === "private";
  return (
    <>
      <div className={`d-grp${priv ? "" : " shared"}`}>
        {priv ? <LockIcon /> : <GlobeIcon />}
        {priv ? `Only ${name} sees this` : "Shared with every band on Roadie"}
      </div>
      {children}
    </>
  );
}

/** Only one card edits at a time; opening another replaces the current one. */
export function useSingleEdit<K extends string>() {
  const [editing, setEditing] = useState<K | null>(null);
  const open = useCallback((k: K) => setEditing(k), []);
  const close = useCallback(() => setEditing(null), []);
  const is = useCallback((k: K) => editing === k, [editing]);
  return useMemo(() => ({ editing, open, close, is }), [editing, open, close, is]);
}

/**
 * A card (yellow top bar when shared with every band, plain when `private`) with a title and, if `editKey` + `edit` are given, a pencil (`aria-label="Edit <title>"`; `editLabel` when the title is a node) that swaps `children` for `editChildren` plus a Done footer.
 * `warn` (editing only) shows a caution banner at the top. `headerExtra` sits beside the Edit link/tag. Autosave: Done just closes (after `onDone`).
 * `locked` (a shared card the person isn't approved to change: useCanEditShared) shows "Ask to edit" instead of the pencil.
 */
export function DetailCard<K extends string = string>({ title, editLabel, icon, private: priv, wide, editKey, edit, warn, onDone, testid, editTestid, doneTestid, headerExtra, children, editChildren, locked }: {
  title: ReactNode; editLabel?: string; icon?: ReactNode; private?: boolean; /** Spans both columns of the page (a table). */ wide?: boolean; editKey?: K; edit?: ReturnType<typeof useSingleEdit<K>>; warn?: ReactNode;
  onDone?(): void; testid?: string; editTestid?: string; doneTestid?: string; headerExtra?: ReactNode; children?: ReactNode; editChildren?: ReactNode; locked?: boolean;
}) {
  const id = useId();
  const canEdit = editKey !== undefined && !!edit && !locked;
  const editing = canEdit && edit.is(editKey);
  return (
    <section className={`d-card${priv ? "" : " shared"}${editing ? " editing" : ""}${wide ? " wide" : ""}`} aria-labelledby={id} data-testid={testid}>
      <div className="d-ch">
        <h2 id={id} className="d-ct">{icon}{title}</h2>
        <div className="flex items-center gap-2">
          {headerExtra}
          {locked && editKey !== undefined && <AskToEdit />}
          {editing ? <span className="d-tag">Editing</span>
            : canEdit && <PencilButton label={`Edit ${editLabel ?? (typeof title === "string" ? title : "")}`.trim()} onClick={() => edit.open(editKey)} testid={editTestid} />}
        </div>
      </div>
      {editing ? (
        <>
          {warn && <div className="d-warn" role="note"><AlertIcon size={18} /><span><b>Proceed with caution.</b> {warn}</span></div>}
          {editChildren}
          <div className="d-foot">
            <button type="button" className="btn acc" data-testid={doneTestid} onClick={() => { onDone?.(); edit.close(); }}>Done</button>
          </div>
        </>
      ) : children}
    </section>
  );
}

/** Label/value rows; an empty value shows a muted dash. Rows may carry a testid for the value. */
export function KV({ rows }: { rows: [string, ReactNode, string?][] }) {
  return (
    <dl className="d-kv m-0">
      {rows.map(([k, v, testid]) => (
        <div key={k} className="contents">
          <dt className="d-k">{k}</dt>
          <dd className="m-0 min-w-0" data-testid={testid}>{v === null || v === undefined || v === false || v === "" ? <span className="d-muted">—</span> : v}</dd>
        </div>
      ))}
    </dl>
  );
}
