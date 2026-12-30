"use client";
import { InlineValue } from "@/components/InlineValue";
import { PitchStatus, type PitchRow } from "@/components/booking/common";
import { useCommand } from "@/components/ui";
import { STATUSES, STATUS_LABEL } from "@/lib/booking";

/**
 * A pitch's status, changed where it's shown (campaign pages): the chip opens its menu, and picking one moves the pitch. Booked is
 * not just a label: it goes to `onBooked`, which opens Booked it.
 */
export function PitchStatusEdit({ pitch, testid, onBooked }: { pitch: PitchRow; testid: string; onBooked(p: PitchRow): void }) {
  const { call, error } = useCommand();
  return <InlineValue testid={testid} label="Status" kind="select" value={pitch.status} canEdit error={error}
    display={<PitchStatus status={pitch.status} />} options={STATUSES.map((s) => [s, STATUS_LABEL[s]] as const)}
    onSave={async (v) => {
      if (v === pitch.status) return true;
      if (v === "booked") { onBooked(pitch); return true; }
      return !!(await call("pitches.move", { id: pitch.id, status: v }));
    }} />;
}
