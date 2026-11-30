"use client";
import { useEffect, useState } from "react";
import { Dialog, ErrorBox, useCommand } from "@/components/ui";
import { DialogClose } from "@/components/booking/AddContactDialog";
import { columnDefs, moveSheetColumn, sheetColumns } from "@/lib/campaignSheet/columns";
import { sheetColumn, type SheetColumn } from "@/schema/campaigns";
import type { Campaign } from "@/schema";

const LABELS = columnDefs({ configs: [], venueTypes: [], zone: "UTC" });
export const sheetLabel = (k: SheetColumn) => LABELS[k].label;

/**
 * The Spreadsheet view's column chooser (docs/designs/campaign-sheet section 5): which columns follow Name, and in what order,
 * apart from the List view's. Each tick or arrow saves (campaigns.setColumns with view "sheet"); Done closes.
 * testids: `sheet-columns-dialog`, `sheet-column-<key>`, `sheet-column-up-<key>`, `sheet-column-down-<key>`, `sheet-columns-done`.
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
  const arrow = "btn ghost min-h-8 px-2 py-0 text-sm disabled:opacity-30";
  return (
    <Dialog open={open} onClose={close} title="Spreadsheet columns" testid="sheet-columns-dialog">
      <DialogClose onClose={close} testid="sheet-columns-close" />
      <p className="s">Name always comes first. Tick the columns this campaign&apos;s spreadsheet shows; the arrows set their order. The List keeps its own.</p>
      <div className="grid gap-1">
        {[...cols, ...rest].map((k) => {
          const on = cols.includes(k), i = cols.indexOf(k);
          return (
            <div key={k} className="flex min-h-10 items-center gap-2 rounded-lg px-2 hover:bg-page">
              <label className="flex flex-1 items-center gap-2.5 font-semibold">
                <input type="checkbox" className="h-[18px] w-[18px]" checked={on} disabled={busy} data-testid={`sheet-column-${k}`}
                  onChange={() => void save(on ? cols.filter((c) => c !== k) : [...cols, k])} />{sheetLabel(k)}
              </label>
              {on && <>
                <button type="button" className={arrow} disabled={busy || i === 0} aria-label={`Move ${sheetLabel(k)} left`} data-testid={`sheet-column-up-${k}`} onClick={() => void save(moveSheetColumn(cols, k, -1))}>↑</button>
                <button type="button" className={arrow} disabled={busy || i === cols.length - 1} aria-label={`Move ${sheetLabel(k)} right`} data-testid={`sheet-column-down-${k}`} onClick={() => void save(moveSheetColumn(cols, k, 1))}>↓</button>
              </>}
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
