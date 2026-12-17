"use client";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { doc, onSnapshot } from "firebase/firestore";
import { useArtist } from "@/lib/artist";
import { useAuth } from "@/lib/auth";
import { clientDb } from "@/lib/firebase-client";
import { runCommand } from "@/lib/commands";
import { defaultView, pickView, switchedSearch, type CampaignView } from "@/lib/campaignSheet/view";
import { readListViews } from "@/lib/listView";
import { usePhone } from "@/components/ui/DataTable";
import { ViewToggle } from "@/components/ui/ListView";

/**
 * The campaign pages' view (docs/designs/campaign-sheet section 2): List (today's table) or Spreadsheet, the signed-in person's
 * own choice per band (userPrefs/{uid}.campaignView[artistId], owner-only read), the Spreadsheet on a desktop and the List on a phone until they pick. `?view=` in the address
 * wins for this load and isn't saved. `loaded` is false until the choice is read, so the page doesn't flash the other view.
 * `set` saves it (prefs.setCampaignView), switches at once, and drops the other view's address params.
 */
export function useCampaignView() {
  const { state } = useAuth();
  const { artistId } = useArtist();
  const uid = state.status === "ready" ? state.profile.uid : null;
  const params = useSearchParams();
  const phone = usePhone();
  const [saved, setSaved] = useState<unknown>(undefined);
  const [any, setAny] = useState<"grid" | "list" | undefined>(undefined);
  const [loaded, setLoaded] = useState(false);
  const [param, setParam] = useState<string | null>(() => params.get("view"));
  useEffect(() => {
    if (!uid) return;
    return onSnapshot(doc(clientDb(), "userPrefs", uid), (s) => { setSaved(s.data()?.campaignView?.[artistId]); setAny(readListViews(s.data(), artistId)["*"]?.view); setLoaded(true); }, () => setLoaded(true));
  }, [uid, artistId]);
  const view = pickView(saved, param, defaultView(phone, any), phone);
  const set = useCallback((v: CampaignView) => {
    const prev = saved;
    setSaved(v);
    setParam(null);
    window.history.replaceState(null, "", `${window.location.pathname}${switchedSearch(window.location.search)}`);
    runCommand("prefs.setCampaignView", { view: v }).catch(() => setSaved(prev));
  }, [saved]);
  return { view, loaded: loaded || param === "list" || param === "sheet", set };
}

/** The campaign pages' Grid / List toggle: the toolbar's, with the campaign testids (`view-sheet` is the grid). */
export function CampaignViewToggle({ view, onChange }: { view: CampaignView; onChange(v: CampaignView): void }) {
  return <ViewToggle view={view === "sheet" ? "grid" : "list"} onChange={(v) => onChange(v === "grid" ? "sheet" : "list")} testids={{ grid: "view-sheet", list: "view-list" }} />;
}
