"use client";
import { Menu } from "@/components/Menu";
import { PlusIcon } from "@/components/ui";

/**
 * Money's one New button: "New ▾" with Money in and Money out. (The cards on a show, release or tour keep their own small
 * "+ Money in" / "+ Money out" buttons: they add to that record.)
 */
export function MoneyNewMenu({ onIn, onOut, disabled }: { onIn(): void; onOut(): void; disabled?: boolean }) {
  return (
    <Menu label="New money" testid="money-new" triggerClass="btn acc" trigger={<span className="inline-flex items-center gap-1 px-1 font-semibold"><PlusIcon />New ▾</span>}
      items={[
        { key: "in", label: "Money in", testid: "money-in-open", disabled, onSelect: onIn },
        { key: "out", label: "Money out", testid: "money-out-open", disabled, onSelect: onOut },
      ]} />
  );
}
