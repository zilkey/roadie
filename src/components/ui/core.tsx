"use client";
import { isValidElement, useEffect, useRef, useState } from "react";
import { CommandError, runCommand, type CommandMeta } from "@/lib/commands";
import { BackLink } from "@/components/BackLink";
import { Breadcrumbs, usePageLabel, useCrumbs } from "./Breadcrumbs";
import { Icon } from "./icons";

/**
 * The older page header (new pages use PageHeader): the breadcrumbs, the title with a status pill beside it, the meta line
 * (date · place) under it, and the header actions on the right. Destructive actions go in a "More ▾" menu among `actions`.
 * A `back` BackLink becomes the breadcrumbs (the path actually taken, else the BackLink's page as the one parent); any
 * other `back` (Booking's own trail) shows as it is.
 */
export function PageTitle({ title, sub, back, pill, actions, center, label }: {
  title: React.ReactNode; sub?: React.ReactNode; back?: React.ReactNode; pill?: React.ReactNode; actions?: React.ReactNode;
  /** Actions vertically centered on the title (a title-only header) instead of on its bottom line. */
  center?: boolean;
  /** The page's name as plain text when `title` isn't (the phone's top bar and the crumbs read it). */
  label?: string;
}) {
  const name = label ?? (typeof title === "string" ? title : undefined);
  usePageLabel(name);
  const link = isValidElement<{ href: string; label: string }>(back) && back.type === BackLink ? back.props : null;
  const own = !back || !!link; // Booking passes its own trail as `back`
  const parents = link ? [{ label: link.label.replace(/^All (\w)/, (_, c: string) => c.toUpperCase()), href: link.href }] : [];
  const crumbs = useCrumbs(parents);
  const showCrumbs = own && crumbs.length > 0;
  return (
    <div className={center ? "page-head center" : "page-head"}>
      <div className="grid min-w-0 gap-1">
        {showCrumbs && <Breadcrumbs current={name} parents={parents} />}
        {showCrumbs ? <span className="tablet:hidden">{back}</span> : back}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="page-title" data-testid="page-title">{title}</h1>
          {pill}
        </div>
        {sub && <p className="page-meta">{sub}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function useCommand() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function call<T = { id?: string }>(name: string, input: unknown, meta?: CommandMeta): Promise<T | undefined> {
    setBusy(true); setError(null);
    try {
      return await runCommand<T>(name, input, meta);
    } catch (e) {
      const ce = e as CommandError;
      setError(ce.issues?.length ? `${ce.message}: ${ce.issues.map((i) => `${i.path} ${i.message}`).join("; ")}` : ce.message);
    } finally { setBusy(false); }
  }
  return { call, error, busy, setError };
}
export const ErrorBox = ({ error }: { error: string | null }) => (error ? <div className="err" role="alert" data-testid="error">{error}</div> : null);

/** A single choice from a list. Chips are for picking several; this is for picking one. */
export function Select<T extends string>({ value, options, onChange, placeholder, testid, label, disabled, className }: {
  value: T | ""; options: readonly (readonly [T, string])[]; onChange(v: T): void; placeholder?: string; testid?: string; label?: string; disabled?: boolean; className?: string;
}) {
  return (
    <select className={`select${className ? ` ${className}` : ""}`} value={value} disabled={disabled} aria-label={label} data-testid={testid} onChange={(e) => onChange(e.target.value as T)}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

/** One toggle in a multiselect: pressed shows a check mark. Pass `on` and flip it in onToggle. */
export function PickChip({ on, onToggle, testid, children }: { on: boolean; onToggle(): void; testid?: string; children: React.ReactNode }) {
  return <button type="button" className="pick" aria-pressed={on} data-testid={testid} onClick={onToggle}>{children}</button>;
}

/** A modal question: the native <dialog>, so focus is trapped and Escape closes it. `onClose` runs for Escape and for the backdrop. */
export function Dialog({ open, onClose, title, testid, closeTestid, children }: { open: boolean; onClose(): void; title: string; testid?: string; /** Adds a Close button at the top right of the title row, with this test id. */ closeTestid?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="dlg" data-testid={testid} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {open && (
        <div className="grid gap-3">
          {closeTestid
            ? <div className="flex items-start justify-between gap-3"><h2 className="text-lg">{title}</h2><button type="button" className="icon-btn -mr-2 -mt-2 shrink-0" aria-label="Close" data-testid={closeTestid} onClick={onClose}><Icon name="close" size={20} /></button></div>
            : <h2 className="text-lg">{title}</h2>}
          {children}
        </div>
      )}
    </dialog>
  );
}
