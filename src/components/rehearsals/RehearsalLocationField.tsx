"use client";
/**
 * The rehearsal location typeahead, used by the new-rehearsal form and the When & where card. The dropdown first lists the
 * places already used on earlier rehearsals (unique by name + address, most recent first, only ones with an address and
 * coordinates), filtered by what is typed (reh-location-saved); then geo.autocomplete's address suggestions, debounced 300 ms
 * (reh-location-suggestion). Picking a saved place calls onPick with its name, address, lat and lng at once. Picking a new
 * address calls onPick and shows a small Name input ("Hugo's", reh-location-name-input); leaving it calls onPick again with the
 * name, so it is saved with the location and appears in later rehearsals' lists. onType fires on every keystroke.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ErrorBox, useCommand, TextInput } from "@/components/ui";
import type { Rehearsal, RehearsalLocation } from "@/schema";

export interface Place { name?: string; address: string; lat: number; lng: number }
/** The shape rehearsals.setLocation and rehearsals.create take (name optional, the rest from the autocomplete). */
export const placeOf = (p: Place): RehearsalLocation => ({ ...(p.name ? { name: p.name } : {}), address: p.address, lat: p.lat, lng: p.lng });

/** Unique places from earlier rehearsals, most recent first; only those with an address and coordinates. */
export function savedPlaces(rehearsals: readonly Rehearsal[]): Place[] {
  const seen = new Set<string>();
  const out: Place[] = [];
  for (const r of [...rehearsals].sort((a, b) => b.date.localeCompare(a.date))) {
    const l = r.location;
    if (!l?.address || l.lat === undefined || l.lng === undefined) continue;
    const key = `${(l.name ?? "").toLowerCase()}|${l.address.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...(l.name ? { name: l.name } : {}), address: l.address, lat: l.lat, lng: l.lng });
  }
  return out;
}

export function RehearsalLocationField({ initial, rehearsals, onType, onPick, testid = "reh-location-input" }: {
  initial: string; rehearsals: readonly Rehearsal[]; onType?(text: string): void; onPick(p: Place): void; testid?: string;
}) {
  const { call, error } = useCommand();
  const [text, setText] = useState(initial);
  const [hits, setHits] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [fresh, setFresh] = useState<Place | null>(null); // a newly picked address awaiting its Name
  const [name, setName] = useState("");
  const seq = useRef(0);
  const skip = useRef(false); // after a pick, the label we just wrote doesn't search again
  const saved = useMemo(() => savedPlaces(rehearsals), [rehearsals]);
  const [typed, setTyped] = useState(false); // the box starts with the current place: until someone types, the list shows every saved place
  const q = typed ? text.trim().toLowerCase() : "";
  // One row per place: a bare address is left out when a named place (saved or suggested) has the same address, and a suggestion already saved is not listed twice.
  const key = (p: Place) => p.address.toLowerCase().replace(/,?\s*usa\s*$/, "").replace(/[^a-z0-9]+/g, " ").trim();
  const savedHits = saved.filter((p) => !q || `${p.name ?? ""} ${p.address}`.toLowerCase().includes(q));
  const shownSaved = savedHits.filter((p) => p.name || !savedHits.some((o) => o.name && key(o) === key(p)));
  const savedKeys = new Set(shownSaved.map((p) => `${(p.name ?? "").toLowerCase()}|${key(p)}`));
  const namedHere = new Set([...shownSaved, ...hits].filter((p) => p.name).map(key));
  const shownHits = hits.filter((p) => !savedKeys.has(`${(p.name ?? "").toLowerCase()}|${key(p)}`) && (p.name || !namedHere.has(key(p))));

  useEffect(() => {
    if (skip.current) { skip.current = false; return; }
    if (!typed) return; // the place already there is not a search
    const t0 = text.trim();
    const my = ++seq.current;
    if (t0.length < 3) { setHits([]); return; }
    const t = setTimeout(async () => {
      const r = await call<{ suggestions: Place[] }>("geo.autocomplete", { q: t0 });
      if (my === seq.current) { setHits(r?.suggestions ?? []); setOpen(true); }
    }, 300);
    return () => clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps

  function label(p: Place) { return p.name && !p.address.startsWith(p.name) ? `${p.name}, ${p.address}` : p.address; }
  function pick(p: Place, isNew: boolean) {
    skip.current = true; seq.current++;
    setText(label(p));
    setHits([]); setOpen(false);
    setFresh(isNew ? p : null); setName(isNew ? (p.name ?? "") : "");
    onPick(p);
  }
  function commitName() {
    if (!fresh) return;
    const n = name.trim();
    if (n === (fresh.name ?? "")) return;
    const next = { ...fresh, ...(n ? { name: n } : { name: undefined }) };
    setFresh(next);
    onPick(next);
  }

  const showList = open && (shownSaved.length > 0 || shownHits.length > 0);
  const row = "w-full cursor-pointer rounded-control border-0 bg-transparent px-3 py-2 text-left";
  return (
    <div className="relative grid gap-1">
      <TextInput value={text} placeholder="Start typing an address or place…" autoComplete="off" aria-label="Rehearsal address" data-testid={testid}
        onChange={(e) => { setText(e.target.value); setTyped(true); setFresh(null); setOpen(true); onType?.(e.target.value); }}
        onFocus={(e) => { setOpen(true); e.currentTarget.select(); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)} />
      {showList && (
        <ul role="listbox" className="absolute top-[calc(var(--ctl-h)+4px)] right-0 left-0 z-10 m-0 grid max-h-64 list-none gap-1 overflow-auto rounded-control border p-1 shadow-raised" style={{ background: "var(--surface)", borderColor: "var(--input-border)" }}>
          {shownSaved.map((h, i) => (
            <li key={`saved-${h.lat},${h.lng},${i}`} role="option" aria-selected={false} data-testid="reh-location-saved">
              <button type="button" className={row} style={{ color: "var(--ink)", font: "inherit" }} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(h, false)}>
                {h.name && <b>{h.name}</b>}{h.name ? " " : ""}<span className="s">{h.address}</span>
              </button>
            </li>
          ))}
          {shownHits.map((h, i) => (
            <li key={`${h.lat},${h.lng},${i}`} role="option" aria-selected={false} data-testid="reh-location-suggestion">
              <button type="button" className={row} style={{ color: "var(--ink)", font: "inherit" }} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(h, true)}>
                {h.name && <b>{h.name}</b>}{h.name ? " " : ""}<span className="s">{h.address}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {fresh && (
        <label className="grid gap-1"><span className="lbl">Name</span>
          <TextInput value={name} placeholder="e.g. Hugo's" autoComplete="off" data-testid="reh-location-name-input"
            onChange={(e) => setName(e.target.value)} onBlur={commitName}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitName(); } }} />
        </label>
      )}
      <ErrorBox error={error} />
    </div>
  );
}
