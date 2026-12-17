"use client";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { useArtist } from "@/lib/artist";
import { useAuth } from "@/lib/auth";
import { clientDb } from "@/lib/firebase-client";
import { runCommand } from "@/lib/commands";
import { effectivePrefs, mergePrefs, readListViews, type ListViewPrefs } from "@/lib/listView";

/**
 * The signed-in person's list-page choices (src/lib/listView.ts), read live from userPrefs/{uid} (owner-only read) and shared
 * by every list on the page, so moving between lists never flashes. `set` shows the change at once and saves it
 * (prefs.setListView); the next snapshot takes over.
 */
interface Store { uid: string | null; data: unknown; loaded: boolean; local: Map<string, ListViewPrefs> }
let store: Store = { uid: null, data: undefined, loaded: false, local: new Map() };
let unsub: (() => void) | null = null;
const subs = new Set<() => void>();
const emit = () => { store = { ...store }; subs.forEach((f) => f()); };

function attach(uid: string) {
  if (store.uid === uid) return;
  unsub?.();
  store = { uid, data: undefined, loaded: false, local: new Map() };
  emit();
  unsub = onSnapshot(doc(clientDb(), "userPrefs", uid), (s) => { store.data = s.data(); store.loaded = true; store.local = new Map(); emit(); }, () => { store.loaded = true; emit(); });
}

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const snapshot = () => store;
const SERVER: Store = { uid: null, data: undefined, loaded: false, local: new Map() };

/** One page's prefs (the person's "*" view behind its own), whether they have been read yet, and `set` to change them. */
export function useListView(page: string) {
  const { state } = useAuth();
  const { artistId } = useArtist();
  const uid = state.status === "ready" ? state.profile.uid : null;
  useEffect(() => { if (uid) attach(uid); }, [uid]);
  const s = useSyncExternalStore(subscribe, snapshot, () => SERVER);
  const key = `${artistId}/${page}`;
  const all = readListViews(s.data, artistId);
  const mine = s.local.get(key);
  if (mine) all[page] = mergePrefs(all[page], mine);
  const prefs = effectivePrefs(all, page);
  const set = useCallback((patch: ListViewPrefs) => {
    store.local = new Map(store.local).set(key, mergePrefs(store.local.get(key), patch));
    emit();
    runCommand("prefs.setListView", { page, ...patch }).catch(() => { store.local = new Map(store.local); store.local.delete(key); emit(); });
  }, [key, page]);
  return { prefs, loaded: s.loaded && s.uid === uid, set };
}
