"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { useArtist } from "@/lib/artist";
import { useAuth } from "@/lib/auth";
import { clientDb } from "@/lib/firebase-client";
import { runCommand } from "@/lib/commands";

/**
 * The edition year the signed-in user filters Festivals & series by in this artist (userPrefs/{uid}.festivalYear[artistId]; owner-only
 * read), null = all years. `loaded` is false until the pref is read, so the list doesn't fetch every year first. `set` saves it
 * (command festivals.setYear) and changes at once; a failed save puts it back.
 */
export function useFestivalYear() {
  const { state } = useAuth();
  const { artistId } = useArtist();
  const uid = state.status === "ready" ? state.profile.uid : null;
  const [year, setYear] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const cur = useRef<number | null>(null);
  cur.current = year;
  useEffect(() => {
    if (!uid) return;
    return onSnapshot(doc(clientDb(), "userPrefs", uid), (s) => {
      const v = s.data()?.festivalYear?.[artistId];
      setYear(typeof v === "number" && Number.isInteger(v) ? v : null);
      setLoaded(true);
    }, () => setLoaded(true));
  }, [uid, artistId]);
  const set = useCallback((v: number | null) => {
    const prev = cur.current;
    setYear(v);
    runCommand("festivals.setYear", { year: v }).catch(() => setYear(prev));
  }, []);
  return { year, loaded, set };
}
