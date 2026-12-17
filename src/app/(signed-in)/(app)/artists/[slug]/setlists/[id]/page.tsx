"use client";
import { plural } from "@/lib/format";
import { useArtistRouter as useRouter } from "@/lib/artist";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, ErrorBox, PageHeader, useCommand, useUndo, TextInput } from "@/components/ui";
import { useProfile } from "@/lib/auth";
import { DEFAULT_TRANSITION_SEC, fmtLen, setlistTotal, transitionCount, transitionsTotal } from "@/lib/music";
import { bandMembers } from "@/lib/parts";
import { SaveStatus } from "@/components/SaveStatus";
import { useAutosave } from "@/lib/autosave";
import { Missing, useMusic } from "@/components/music/common";
import { PrintDialog, PrintIcon } from "@/components/print/PrintDialog";
import { SetlistPdfButton } from "@/components/print/SetlistPdfButton";
import { BpmStrip } from "@/components/music/BpmStrip";
import { SetlistItemsEditor, itemsPayload, type SetlistItemT } from "@/components/music/SetlistItemsEditor";

export default function SetlistTemplatePage() {
  const { id } = useParams<{ id: string }>();
  const m = useMusic();
  const t = m.templates.find((s) => s.id === id);
  if (m.loading) return null;
  if (!t) return <Missing what="setlist template" />;
  return <View t={t} m={m} />;
}

/** The template editor: a reusable list of songs and breaks. A show's own setlist is edited on the show's Setlist tab. */
function View({ t, m }: { t: ReturnType<typeof useMusic>["templates"][number]; m: ReturnType<typeof useMusic> }) {
  const admin = useProfile().role === "admin";
  const router = useRouter();
  const [printing, setPrinting] = useState(false);
  const undo = useUndo();
  // Existing record = autosave through setlistTemplates.update: the name saves as you type, list changes save at once (status + Undo toast).
  const as = useAutosave({ command: "setlistTemplates.update", id: t.id, rev: t.rev, title: t.name });
  const [items, setItems] = useState<SetlistItemT[]>(t.items);
  const serverKey = JSON.stringify(t.items);
  useEffect(() => { setItems(t.items); }, [serverKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // A template has no show to take a transition from: it counts the default between each two songs in a row.
  const gaps = transitionCount(items);
  const save = (next: SetlistItemT[]) => { setItems(next); as.patch({ items: itemsPayload(next) }, { now: true }); };

  return (
    <div className="grid gap-6" data-testid="setlist-page">
      <PageHeader title={t.name} center parents={[{ label: "Setlist templates", href: "/setlists" }]}
        primary={<>
          <Button icon={<PrintIcon />} testid="print-setlist" onClick={() => setPrinting(true)}>Print</Button>
          {items.some((i) => i.type === "song") && <SetlistPdfButton setlistId={t.id} />}
        </>}
        menu={admin ? { label: "More actions", testid: "setlist-actions", listTestid: "setlist-menu", items: (
          <button type="button" role="menuitem" className="menu-item danger" disabled={undo.busy} data-testid="setlist-menu-archive"
            onClick={() => void (async () => { if (await undo.run("setlistTemplates.remove", { id: t.id }, { done: `Archived ${t.name}`, key: `archive:${t.id}` })) router.push("/setlists"); })()}>Archive template</button>
        ) } : undefined} />
      <div className="cols">
        <div className="col-main">
          <SetlistItemsEditor items={items} onChange={save} songs={m.songs} admin={admin} empty="Nothing in this template yet."
            musicians={bandMembers(m.musicians)} transitionSec={DEFAULT_TRANSITION_SEC} />
        </div>
        <div className="col-side">
          <div className="card" data-testid="setlist-total">
            <b className="tabular-nums text-xl" data-testid="total-time">{fmtLen(setlistTotal(items, DEFAULT_TRANSITION_SEC))}</b>
            <span className="s" data-testid="total-parts">{plural(items.filter((i) => i.type === "song").length, "song")}{gaps ? ` · ${gaps} ${gaps === 1 ? "transition" : "transitions"}, ${fmtLen(transitionsTotal(items, DEFAULT_TRANSITION_SEC))} between songs` : ""}</span>
            <BpmStrip items={items} songs={m.songs} />
          </div>
          {admin && (
            <div className="card">
              <div className="flex items-center gap-2">
                <TextInput aria-label="Template name" data-testid="setlist-name" {...as.bind("name", t.name, { toPatch: (v) => v.trim() })} />
                <SaveStatus {...as.statusProps} />
              </div>
            </div>
          )}
        </div>
      </div>
      <ErrorBox error={undo.error} />
      {printing && <PrintDialog setlistId={t.id} onClose={() => setPrinting(false)} />}
    </div>
  );
}
