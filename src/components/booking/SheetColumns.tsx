"use client";
import { useEffect, useState } from "react";
import { Dialog, ErrorBox, useCommand } from "@/components/ui";
import { DialogClose } from "@/components/booking/AddContactDialog";
import { columnDefs, sheetColumns } from "@/lib/campaignSheet/columns";
import { dropKey } from "@/lib/listView";
import { sheetColumn, type SheetColumn } from "@/schema/campaigns";
import type { Campaign } from "@/schema";
import { Icon } from "@/components/ui/icons";

const LABELS = columnDefs({ configs: [], venueTypes: [], zone: "UTC" });
export const sheetLabel = (k: SheetColumn) => LABELS[k].label;

/**
 * The Spreadsheet view's column chooser (docs/designs/campaign-sheet section 5): which columns follow Name, and in what order,
 * apart from the List view's. Each tick or drag saves (campaigns.setColumns with view "sheet"); Done closes. Drag a column (or
 * Alt+↑ / Alt+↓ on its handle) to move it.
 * testids: `sheet-columns-dialog`, `sheet-column-<key>`, `sheet-column-handle-<key>`, `sheet-columns-done`.
 */
export function SheetColumnsDialog({ open, onClose, campaign }: { open: boolean; onClose(): void; campaign: Campaign }) {
  const { call, error, busy } = useCommand();
  const [local, setLocal] = useState<SheetColumn[] | null>(null);
  const saved = JSON.stringify(campaign.sheetColumns ?? null);
  useEffect(() => setLocal(null), [saved]);
  const cols = local ?? sheetColumns(campaign);
  const save = async (next: SheetColumn[]) => {
    setLocal(next);
    if (!(await call("campaigns.setColumns", { id: campaign.id, view: "sheet", columns: next }))) setLocal(null);
  };
  const rest = sheetColumn.options.filter((k) => !cols.includes(k));
  const close = () => { setLocal(null); onClose(); };
  const [from, setFrom] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const move = (k: SheetColumn, to: SheetColumn) => { if (k !== to) void save(dropKey(cols, k, to) as SheetColumn[]); };
  return (
    <Dialog open={open} onClose={close} title="Spreadsheet columns" testid="sheet-columns-dialog">
      <DialogClose onClose={close} testid="sheet-columns-close" />
      <p className="s">Name always comes first. Tick the columns this campaign&apos;s spreadsheet shows; drag one to move it. The List keeps its own.</p>
      <div className="grid gap-1">
        {[...cols, ...rest].map((k) => {
          const on = cols.includes(k), i = cols.indexOf(k);
          return (
            <div key={k} className={`flex min-h-10 items-center gap-2 rounded-control px-2 hover:bg-page${over === k && from !== k ? " lv-drop" : ""}`} draggable={on}
              onDragStart={(e) => { e.dataTransfer.setData("text/plain", k); e.dataTransfer.effectAllowed = "move"; setFrom(k); }}
              onDragOver={(e) => { if (from && on) { e.preventDefault(); if (over !== k) setOver(k); } }}
              onDrop={(e) => { e.preventDefault(); if (from && on) move(from as SheetColumn, k); setFrom(null); setOver(null); }} onDragEnd={() => { setFrom(null); setOver(null); }}>
              {on
                ? <button type="button" className="lv-grip" aria-label={`Move ${sheetLabel(k)}: Alt and the up or down arrow`} data-testid={`sheet-column-handle-${k}`}
                    onKeyDown={(e) => { if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return; e.preventDefault(); const j = i + (e.key === "ArrowUp" ? -1 : 1); if (j >= 0 && j < cols.length) move(k, cols[j]); }}><Icon name="grip" size={18} /></button>
                : <span className="lv-grip" aria-hidden />}
              <label className="flex flex-1 items-center gap-3 font-semibold">
                <input type="checkbox" className="h-[18px] w-[18px]" checked={on} disabled={busy} data-testid={`sheet-column-${k}`}
                  onChange={() => void save(on ? cols.filter((c) => c !== k) : [...cols, k])} />{sheetLabel(k)}
              </label>
            </div>
          );
        })}
      </div>
      <ErrorBox error={error} />
      <div className="flex justify-end">
        <button type="button" className="btn acc" onClick={close} data-testid="sheet-columns-done">Done</button>
      </div>
    </Dialog>
  );
}
