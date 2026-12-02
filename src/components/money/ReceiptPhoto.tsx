"use client";
import { useRef } from "react";
import { ErrorBox } from "@/components/ui";
import { useUpload } from "@/components/music/Upload";

export interface UploadedReceipt { driveFileId: string; url: string; name: string }

/**
 * "Add a photo": pick a picture of the receipt (on a phone the chooser offers the camera and the photo library) or a PDF, and
 * it uploads at once to Receipts/{year} in the band folder (/api/receipts). `onUploaded` gets the Drive file to save as the
 * expense's receipt. `date` (YYYY-MM-DD) and `to` name the file. Test ids: `${testid}` (the button), `${testid}-input`.
 */
export function ReceiptPhoto({ date, to, onUploaded, testid, label = "Add a photo", small }: {
  date?: string; to?: string; onUploaded(r: UploadedReceipt): void; testid: string; label?: string; small?: boolean;
}) {
  const { upload, pct, error } = useUpload<UploadedReceipt>({ url: "/api/receipts", tooBig: "Try a smaller photo.", onUploaded });
  const input = useRef<HTMLInputElement>(null);
  const busy = pct !== null;
  return (
    <span className="grid gap-1 justify-self-start">
      <label className={`btn ${small ? "outline sm" : "ghost sm"} justify-self-start${busy ? " pointer-events-none opacity-50" : ""}`} data-testid={testid}>
        {busy ? `Uploading… ${pct}%` : label}
        <input ref={input} type="file" accept="image/*,application/pdf" className="sr-only" disabled={busy} data-testid={`${testid}-input`}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f, { ...(date ? { date } : {}), ...(to ? { to } : {}) }, () => { if (input.current) input.current.value = ""; });
          }} />
      </label>
      <ErrorBox error={error} />
    </span>
  );
}
