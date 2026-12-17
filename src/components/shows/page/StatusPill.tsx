"use client";
import { useEffect, useId, useRef, useState } from "react";
import { ErrorBox, StatusBadge, useCommand, TextArea } from "@/components/ui";
import type { ShowRow } from "../common";
import { Icon } from "@/components/ui/icons";

type Choice = "hold" | "confirmed" | "canceled" | "dropped";
const LABEL: Record<string, string> = { hold: "Hold", confirmed: "Confirmed", played: "Played", canceled: "Canceled", dropped: "Dropped" };
const OPTIONS: [Choice, string][] = [
  ["hold", "penciled in, not locked"],
  ["confirmed", "it's happening"],
  ["canceled", "the venue called it off"],
  ["dropped", "we called it off"],
];
/** A played show can only be called off after the fact: no going back to Hold or Confirmed. */
const PLAYED_OPTIONS = OPTIONS.filter(([v]) => v === "canceled" || v === "dropped");

/** The status pill beside the title. Admins press it to open "Change status"; members see it plain. A played show offers only Canceled and Dropped. */
export function StatusPill({ show, admin }: { show: ShowRow; admin: boolean }) {
  const status = show.status;
  const label = LABEL[status] ?? status;
  const lastReason = (status === "canceled" || status === "dropped")
    ? [...(show.statusHistory ?? [])].reverse().find((h) => h.status === status)?.reason
    : undefined;
  const reasonNote = lastReason ? <span className="s" data-testid="show-reason">{lastReason}</span> : null;

  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<Choice>("hold");
  const [reason, setReason] = useState("");
  const { call, error, busy, setError } = useCommand();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialogId = useId();

  function close() { setOpen(false); setError(null); trigger.current?.focus(); }
  function toggle() {
    if (open) return close();
    setPick((status === "hold" || status === "confirmed" || status === "canceled" || status === "dropped" ? status : status === "played" ? "dropped" : "hold") as Choice);
    setReason("");
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const onDown = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) { setOpen(false); setError(null); } };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onDown); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    const r = await call("shows.setStatus", { id: show.id, status: pick, ...(pick !== "confirmed" && reason.trim() ? { reason: reason.trim() } : {}) });
    if (r !== undefined) { setOpen(false); trigger.current?.focus(); }
  }

  if (!admin) {
    return <span className="inline-flex items-center gap-2"><StatusBadge status={status} label={label} testid="show-status" />{reasonNote}</span>;
  }

  return (
    <div className="relative inline-flex items-center gap-2" ref={root}>
      <button
        ref={trigger} type="button" className="badge-btn inline-flex items-center" style={{ minHeight: "var(--ctl-h)" }}
        aria-label={`Change status, currently ${label}`} aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? dialogId : undefined}
        onClick={toggle} data-testid="show-status"
      >
        <StatusBadge status={status} label={label}><Icon name={open ? "chevronUp" : "chevronDown"} size={14} /></StatusBadge>
      </button>
      {reasonNote}
      {open && (
        <div
          id={dialogId} role="dialog" aria-label="Change status" data-testid="status-menu" className="card"
          style={{ position: "absolute", top: "calc(100% + 8px)", left: 0, zIndex: 30, width: "min(560px, calc(100vw - 32px))", padding: 16, gap: 4, boxShadow: "0 12px 32px rgba(40,30,10,.16)" }}
        >
          <span className="lbl" style={{ padding: "4px 16px 8px" }}>Change status</span>
          <div role="radiogroup" aria-label="Status" className="grid gap-1">
            {(status === "played" ? PLAYED_OPTIONS : OPTIONS).map(([v, hint]) => (
              <label key={v} className="flex items-center gap-3 cursor-pointer rounded-control px-4" style={{ minHeight: 48, background: pick === v ? "var(--divider)" : undefined }}>
                <input type="radio" name="show-status-choice" value={v} checked={pick === v} onChange={() => setPick(v)} data-testid={`status-opt-${v}`} style={{ width: 18, height: 18, accentColor: "var(--accent)" }} />
                <StatusBadge status={v} label={LABEL[v]} />
                <span className="s">({hint})</span>
              </label>
            ))}
          </div>
          {pick !== "confirmed" && (
            <div className="grid gap-2" style={{ padding: "8px 16px 4px" }}>
              <label className="lbl" htmlFor={`${dialogId}-why`}>Reason <span className="s">(optional)</span></label>
              <TextArea id={`${dialogId}-why`}  rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="status-reason" />
            </div>
          )}
          <div style={{ padding: "0 16px" }}><ErrorBox error={error} /></div>
          <div className="flex justify-end gap-3" style={{ padding: "8px 16px 4px" }}>
            <button type="button" className="btn ghost" onClick={close} data-testid="status-cancel">Cancel</button>
            <button type="button" className="btn acc" disabled={busy || pick === status} onClick={() => void save()} data-testid="status-save">Change to {LABEL[pick]}</button>
          </div>
        </div>
      )}
    </div>
  );
}
