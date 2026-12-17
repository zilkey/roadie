"use client";
import { useEffect, useRef, useState } from "react";

/** A button that opens a `.menu-list` under it. Any click inside the list closes it; so do Escape and a click outside. */
export function Dropdown({ label, testid, trigger, className, listTestid, left, children }: {
  label: string; testid: string; trigger: React.ReactNode; className: string; listTestid?: string; left?: boolean; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  return (
    <div className="menu" ref={root} onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); btn.current?.focus(); } }}>
      <button ref={btn} type="button" className={className} aria-label={label} aria-haspopup="menu" aria-expanded={open} data-testid={testid} onClick={() => setOpen(!open)}>{trigger}</button>
      {open && <div className="menu-list" role="menu" aria-label={label} data-testid={listTestid} style={left ? { left: 0, right: "auto" } : undefined} onClick={() => setOpen(false)}>{children}</div>}
    </div>
  );
}

