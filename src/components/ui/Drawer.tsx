"use client";
import { useEffect, useRef } from "react";
import { Icon } from "./icons";

/**
 * A drawer: a native <dialog> pinned to the right edge (full screen on phones). Focus is trapped and Escape closes it;
 * so does a click on the backdrop. `header` goes beside the Close button. `flush` drops the body padding for content that
 * brings its own (a form with a footer bar). Content only renders while open.
 */
export function Drawer({ open, onClose, title, header, testid, closeTestid, flush, children }: { open: boolean; onClose(): void; title: string; header?: React.ReactNode; testid?: string; closeTestid?: string; flush?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="sheet" data-testid={testid} aria-label={title} onCancel={(e) => {
      e.preventDefault();
      // Escape belongs to an open list inside the drawer first (a combobox, a menu): it closes that, not the drawer.
      if (ref.current?.querySelector('[aria-expanded="true"]:focus, [aria-expanded="true"] :focus')) return;
      onClose();
    }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {open && (
        <div className={`sheet-body${flush ? " flush" : ""}`}>
          <div className="sheet-head">
            <div className="min-w-0 grow">{header}</div>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose} data-testid={closeTestid ?? (testid ? `${testid}-close` : undefined)}><CloseIcon /></button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

export const CloseIcon = () => <Icon name="close" size={20} />;

/** The old name. */
export const Sheet = Drawer;
