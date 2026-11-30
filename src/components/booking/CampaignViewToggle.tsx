"use client";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { doc, onSnapshot } from "firebase/firestore";
import { useArtist } from "@/lib/artist";
import { useAuth } from "@/lib/auth";
import { clientDb } from "@/lib/firebase-client";
import { runCommand } from "@/lib/commands";
import { pickView, switchedSearch, type CampaignView } from "@/lib/campaignSheet/view";

/**
 * The campaign pages' view (docs/designs/campaign-sheet section 2): List (today's table) or Spreadsheet, the signed-in person's
 * own choice per band (userPrefs/{uid}.campaignView[artistId], owner-only read), List until they pick. `?view=` in the address
 * wins for this load and isn't saved. `loaded` is false until the choice is read, so the page doesn't flash the other view.
 * `set` saves it (prefs.setCampaignView), switches at once, and drops the other view's address params.
 */
export function useCampaignView() {
  const { state } = useAuth();
  const { artistId } = useArtist();
  const uid = state.status === "ready" ? state.profile.uid : null;
  const params = useSearchParams();
  const [saved, setSaved] = useState<unknown>(undefined);
  const [loaded, setLoaded] = useState(false);
  const [param, setParam] = useState<string | null>(() => params.get("view"));
  useEffect(() => {
    if (!uid) return;
    return onSnapshot(doc(clientDb(), "userPrefs", uid), (s) => { setSaved(s.data()?.campaignView?.[artistId]); setLoaded(true); }, () => setLoaded(true));
  }, [uid, artistId]);
  const view = pickView(saved, param);
  const set = useCallback((v: CampaignView) => {
    const prev = saved;
    setSaved(v);
    setParam(null);
    window.history.replaceState(null, "", `${window.location.pathname}${switchedSearch(window.location.search)}`);
    runCommand("prefs.setCampaignView", { view: v }).catch(() => setSaved(prev));
  }, [saved]);
  return { view, loaded: loaded || param === "list" || param === "sheet", set };
}

/** The two icon buttons at the right of a campaign page's header: List and Spreadsheet. */
export function CampaignViewToggle({ view, onChange }: { view: CampaignView; onChange(v: CampaignView): void }) {
  return (
    <span className="seg-icons" role="group" aria-label="View">
      <button type="button" className={view === "list" ? "on" : undefined} aria-pressed={view === "list"} title="List" aria-label="List" onClick={() => view !== "list" && onChange("list")} data-testid="view-list">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M8 6h13M8 12h13M8 18h13" /><circle cx="3.5" cy="6" r="1" /><circle cx="3.5" cy="12" r="1" /><circle cx="3.5" cy="18" r="1" /></svg>
      </button>
      <button type="button" className={view === "sheet" ? "on" : undefined} aria-pressed={view === "sheet"} title="Spreadsheet" aria-label="Spreadsheet" onClick={() => view !== "sheet" && onChange("sheet")} data-testid="view-sheet">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M3 15h18M9 4v16M15 4v16" /></svg>
      </button>
    </span>
  );
}
