"use client";
import { Dialog } from "./core";
import { Button } from "./Button";

/**
 * A question before something that leaves Roadie and can't be taken back from Undo: sending an email, publishing the
 * website, changing a Google Sheet or Drive. Everything that stays inside Roadie is done at once with Undo (useUndo)
 * instead. One deliberate exception: unsubscribing a fan asks first (danger) and also keeps its Undo toast: fans are the band's
 * most valuable data, and Kit only lets them back in if they confirm by email. Don't "fix" it back to undo-only. `danger` makes the confirm button red, for actions that destroy something. Escape and the backdrop cancel.
 */
export function ConfirmDialog({ open, title, body, confirmLabel, danger, busy, onConfirm, onCancel, testid = "confirm" }: {
  open: boolean; title: string; body?: React.ReactNode; confirmLabel: string; danger?: boolean; busy?: boolean;
  onConfirm(): void; onCancel(): void; testid?: string;
}) {
  return (
    <Dialog open={open} onClose={onCancel} title={title} testid={`${testid}-dialog`}>
      {body && <div className="grid gap-2 text-base text-muted" data-testid={`${testid}-body`}>{body}</div>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="quiet" onClick={onCancel} testid={`${testid}-cancel`}>Cancel</Button>
        <Button variant={danger ? "danger" : "primary"} disabled={busy} onClick={onConfirm} testid={`${testid}-ok`}>{confirmLabel}</Button>
      </div>
    </Dialog>
  );
}
