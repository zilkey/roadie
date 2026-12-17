"use client";
import { useEffect, useRef } from "react";
import { Drawer } from "@/components/ui";
import { EntityForm, type Field, type SubmitMeta, type Values } from "@/components/booking/common";

/**
 * "New contact", "New venue"...: a small record (three or four fields) is made in a drawer, with a Save button, then its own
 * page opens for the rest. Bigger records (a show, a song, a release...) are created at once and edited on their page instead.
 * `testid` is the form's (`<testid>-name`, `<testid>-submit`); the drawer's is `<testid>-drawer`.
 */
export function NewRecordDrawer({ title, testid, fields, initial, build, onSubmit, onClose, note, draft, onValues }: {
  title: string; testid: string; fields: Field[]; initial: Values; build(v: Values): Record<string, unknown>;
  /** Keeps what was typed as a draft (restored when the drawer opens again); Cancel and a successful Save drop it. Closing any other way (Escape, the backdrop, Close) keeps it. */
  draft?: { path: string; title?(v: Values): string };
  onSubmit(data: Record<string, unknown>, meta: SubmitMeta): Promise<boolean | void>; onClose(): void; note?: React.ReactNode;
  /** Told the typed values as they change (see EntityForm). */
  onValues?(v: Values, draftId?: string): void;
}) {
  const body = useRef<HTMLDivElement>(null);
  // The first field is ready to type in (the drawer opens in its own effect, and a draft form appears once the draft has loaded: keep looking for a few frames).
  useEffect(() => {
    let f = 0, tries = 0;
    const look = () => {
      const el = body.current?.querySelector<HTMLElement>("input, select, textarea");
      // Never steal focus from a field someone has already started typing in (the form can appear late, after a draft loads).
      const a = document.activeElement;
      if (el) { if (!(a && body.current?.contains(a) && a.matches("input, select, textarea"))) el.focus(); }
      else if (tries++ < 120) f = requestAnimationFrame(look);
    };
    f = requestAnimationFrame(look);
    return () => cancelAnimationFrame(f);
  }, []);
  return (
    <Drawer open onClose={onClose} title={title} header={<b>{title}</b>} testid={`${testid}-drawer`}>
      <div ref={body} className="grid gap-3 p-4">
        <EntityForm testid={testid} fields={fields} initial={initial} build={build} submitLabel="Save" onSubmit={onSubmit} onCancel={onClose} draft={draft} onValues={onValues} />
        {note}
      </div>
    </Drawer>
  );
}
