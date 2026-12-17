"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link, { useArtist, useArtistRouter as useRouter } from "@/lib/artist";
import { useFanCounts, useFanList } from "@/lib/fans-client";
import { PageHeader } from "@/components/ui";
import { date } from "@/lib/format";
import { AddFan } from "./AddFan";
import { ExportDialog } from "./ExportDialog";
import { FanList } from "./FanList";

/** The Email list page of a band without Kit: the people who signed up through Roadie, "+ New fan" from a paper sheet, and the export for an email provider. */
export function RoadieList() {
  const sites = !!useArtist().doc?.features?.sites;
  const router = useRouter();
  const sp = useSearchParams();
  const counts = useFanCounts();
  const fans = useFanList(true);
  const [adding, setAdding] = useState(false);
  const openAdd = useCallback(() => setAdding(true), []);
  const [exporting, setExporting] = useState(false);
  // The show page's banner links here with ?export=1.
  useEffect(() => { if (sp.get("export") === "1") setExporting(true); }, [sp]);
  const closeExport = () => { setExporting(false); if (sp.get("export")) router.replace("/email-list"); };
  const showLabels = useMemo(() => new Map((counts?.byShow ?? []).map((s) => [s.showId, s.label.replace(/(\d{4}-\d{2}-\d{2})$/, (d) => date(d, { year: true }))])), [counts]);
  return (
    <>
      <PageHeader title="Email list" center primary={<>
        <button type="button" className="btn acc" onClick={() => setAdding((a) => !a)} data-testid="fan-add">+ New fan</button>
        <button type="button" className="btn ghost" onClick={() => setExporting(true)} data-testid="fan-export-open">Export new fans{counts ? ` · ${counts.notSent}` : ""}</button>
      </>} />
      {sites && <p className="s">Connect Kit in <Link href="/website" className="link">Website</Link>, Forms to see your whole list here as a spreadsheet, with its custom fields.</p>}
      <AddFan open={adding} onOpen={openAdd} onClose={() => setAdding(false)} />
      {fans ? <FanList fans={fans} showLabels={showLabels} /> : <span className="s">Loading…</span>}
      <ExportDialog open={exporting} onClose={closeExport} />
    </>
  );
}
