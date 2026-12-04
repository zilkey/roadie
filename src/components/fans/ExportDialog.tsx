"use client";
import { useCallback, useEffect, useState } from "react";
import { runCommand } from "@/lib/commands";
import { announceFansChanged, type FanExport } from "@/lib/fans-client";
import { Dialog, ErrorBox } from "@/components/ui";

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); } catch {
    const t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select();
    try { document.execCommand("copy"); } finally { t.remove(); }
  }
}

function downloadCsv(text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = document.createElement("a"); a.href = url; a.download = "new-fans.csv"; a.click();
  URL.revokeObjectURL(url);
}

/** "Export new fans": the fans not yet sent to the email provider, as a CSV. Copy or download it, import it there, then Mark as sent. */
export function ExportDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const [data, setData] = useState<FanExport | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setData(await runCommand<FanExport>("fans.forExport", {})); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : "error"); }
  }, []);
  useEffect(() => { if (open) { setData(null); setCopied(false); void load(); } }, [open, load]);

  async function mark(ids: string[]) {
    setBusy(true); setError(null);
    // Only what is on screen: someone who signed up since stays for the next export.
    try { await runCommand("fans.markSent", { ids }); await load(); announceFansChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : "error"); }
    finally { setBusy(false); }
  }
  return (
    <Dialog open={open} onClose={onClose} title="Export new fans" testid="fan-export-dialog">
      <p className="s">Import this CSV into your email provider (Kit, for example), then mark these fans as sent.</p>
      <ErrorBox error={error} />
      {data === null ? <span className="s">Loading…</span> : !data.total ? <p data-testid="fan-export-empty">Every fan has been sent.</p> : (
        <div className="grid gap-2">
          <b>{data.total} {data.total === 1 ? "fan" : "fans"}</b>
          <pre className="s m-0 max-h-64 overflow-auto rounded-xl border border-border p-3" data-testid="fan-export-csv">{data.csv}</pre>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn acc sm" data-testid="fan-export-copy" onClick={async () => { await copyText(data.csv); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied" : "Copy CSV"}</button>
            <button type="button" className="btn outline sm" data-testid="fan-export-download" onClick={() => downloadCsv(data.csv)}>Download CSV</button>
            <button type="button" className="btn outline sm" disabled={busy} data-testid="fan-export-mark" onClick={() => void mark(data.ids)}>Mark as sent</button>
          </div>
        </div>
      )}
      <div className="flex justify-end"><button type="button" className="btn" onClick={onClose} data-testid="fan-export-done">Done</button></div>
    </Dialog>
  );
}
