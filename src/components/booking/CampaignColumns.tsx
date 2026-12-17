"use client";
import { useEffect, useState } from "react";
import { Dialog, ErrorBox, useCommand } from "@/components/ui";
import { DialogClose } from "@/components/booking/AddContactDialog";
import { CAMPAIGN_COLUMNS, campaignColumns, columnLabel, moveColumn } from "@/lib/campaignTable";
import type { Campaign } from "@/schema";
import type { CampaignColumn } from "@/schema/campaigns";
import { Icon } from "@/components/ui/icons";

/**
 * ⋮ → Columns on a campaign page (Jeff, 2026-11-28): which columns follow Name, and in what order. Each tick or arrow saves
 * (campaigns.setColumns); Done closes. The chosen ones are listed first, in order; the rest follow, unticked.
 * testids: `campaign-columns-dialog`, `column-<key>`, `column-up-<key>`, `column-down-<key>`, `campaign-columns-done`.
 */
export function CampaignColumnsDialog({ open, onClose, campaign }: { open: boolean; onClose(): void; campaign: Campaign }) {
  const { call, error, busy } = useCommand();
  // Shown at once while the save goes through; the campaign's own list takes over when it lands.
  const [local, setLocal] = useState<CampaignColumn[] | null>(null);
  const saved = JSON.stringify(campaign.columns ?? null);
  useEffect(() => setLocal(null), [saved]);
  const cols = local ?? campaignColumns(campaign);
  const save = async (next: CampaignColumn[]) => {
    setLocal(next);
    if (!(await call("campaigns.setColumns", { id: campaign.id, columns: next }))) setLocal(null);
  };
  const rest = CAMPAIGN_COLUMNS.map(([k]) => k).filter((k) => !cols.includes(k));
  const close = () => { setLocal(null); onClose(); };
  const arrow = "btn ghost min-h-8 px-2 py-0 text-sm disabled:opacity-30";
  return (
    <Dialog open={open} onClose={close} title="Columns" testid="campaign-columns-dialog">
      <DialogClose onClose={close} testid="campaign-columns-close" />
      <p className="s">Name always comes first. Tick the columns this campaign shows; the arrows set their order.</p>
      <div className="grid gap-1">
        {[...cols, ...rest].map((k) => {
          const on = cols.includes(k), i = cols.indexOf(k);
          return (
            <div key={k} className="flex min-h-10 items-center gap-2 rounded-control px-2 hover:bg-page">
              <label className="flex flex-1 items-center gap-3 font-semibold">
                <input type="checkbox" className="h-[18px] w-[18px]" checked={on} disabled={busy} data-testid={`column-${k}`}
                  onChange={() => void save(on ? cols.filter((c) => c !== k) : [...cols, k])} />{columnLabel(k)}
              </label>
              {on && <>
                <button type="button" className={arrow} disabled={busy || i === 0} aria-label={`Move ${columnLabel(k)} left`} data-testid={`column-up-${k}`} onClick={() => void save(moveColumn(cols, k, -1))}><Icon name="arrowUp" size={16} /></button>
                <button type="button" className={arrow} disabled={busy || i === cols.length - 1} aria-label={`Move ${columnLabel(k)} right`} data-testid={`column-down-${k}`} onClick={() => void save(moveColumn(cols, k, 1))}><Icon name="arrowDown" size={16} /></button>
              </>}
            </div>
          );
        })}
      </div>
      <ErrorBox error={error} />
      <div className="flex justify-end">
        <button type="button" className="btn acc" onClick={close} data-testid="campaign-columns-done">Done</button>
      </div>
    </Dialog>
  );
}
