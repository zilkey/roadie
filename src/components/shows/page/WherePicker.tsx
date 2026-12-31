"use client";
import { useRef, useState } from "react";
import { TextInput } from "@/components/ui";

export interface PlaceOption { kind: "venue" | "festival" | "house" | "new"; id: string; label: string; sub?: string }

/**
 * One picker for where a show is: type to search the venues and the festivals and series (grouped), or choose "Private event" or
 * "+ New venue". Replaces the old Where select, venue select and festival select. Rows are `where-option` (data-kind, data-id).
 */
export function WherePicker({ venues, festivals, value, onPick, autoFocus, testid = "where-pick" }: {
  venues: PlaceOption[]; festivals: PlaceOption[];
  /** What is chosen now, as it reads in the box ("" = nothing yet). */
  value: string;
  onPick(o: PlaceOption): void; autoFocus?: boolean; testid?: string;
}) {
  const [q, setQ] = useState<string | null>(null); // null = not typing: the box shows `value`
  const [hi, setHi] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const skipFocus = useRef(!!autoFocus); // a box focused for you (a new draft) does not drop its list down
  // Leaving the box closes the list a moment later. Coming back, or typing, before then keeps it open.
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stay = () => clearTimeout(closing.current);
  const open = q !== null;
  const t = (q ?? "").trim().toLowerCase();
  const match = (o: PlaceOption) => !t || `${o.label} ${o.sub ?? ""}`.toLowerCase().includes(t);
  const rank = (o: PlaceOption) => (o.label.toLowerCase().startsWith(t) ? 0 : 1);
  const vs = venues.filter(match).sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label)).slice(0, 8);
  const fs = festivals.filter(match).sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label)).slice(0, 6);
  const house: PlaceOption = { kind: "house", id: "", label: "Private event", sub: "a house concert or other private show" };
  const fresh: PlaceOption = { kind: "new", id: "", label: t ? `New venue “${(q ?? "").trim()}”` : "New venue" };
  const flat = [...vs, ...fs, ...(!t || "private event house".includes(t) ? [house] : []), fresh];

  function pick(o: PlaceOption) { setQ(null); setHi(0); onPick(o); }
  const row = (o: PlaceOption) => {
    const i = flat.indexOf(o);
    return (
      <li key={`${o.kind}:${o.id}`} role="option" aria-selected={i === hi} data-testid="where-option" data-kind={o.kind} data-id={o.id}>
        <button type="button" className={`flex min-h-[36px] w-full cursor-pointer items-baseline gap-2 rounded-control border-0 px-3 py-1.5 text-left ${i === hi ? "bg-soft" : "bg-transparent"} ${o.kind === "new" ? "font-semibold" : ""}`}
          style={{ color: "var(--ink)", font: "inherit" }} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setHi(i)} onClick={() => pick(o)}>
          {o.kind === "new" && <span aria-hidden>+</span>}{o.label}{o.sub && <span className="s truncate">{o.sub}</span>}
        </button>
      </li>
    );
  };
  const group = (name: string, list: PlaceOption[]) => list.length > 0 && (
    <li key={name} role="presentation"><div className="s px-3 pt-1 font-semibold">{name}</div><ul role="group" aria-label={name} className="m-0 grid list-none p-0">{list.map(row)}</ul></li>
  );

  return (
    <div className="relative">
      <TextInput ref={input} value={open ? q : value} placeholder="Search venues and festivals…" autoComplete="off" aria-label="Where" role="combobox" autoFocus={autoFocus}
        aria-expanded={open} data-testid={testid}
        onChange={(e) => { stay(); setQ(e.target.value); setHi(0); }}
        onFocus={(e) => { stay(); if (skipFocus.current) { skipFocus.current = false; return; } setQ(""); e.currentTarget.select(); }}
        onClick={() => { stay(); setQ((x) => x ?? ""); }}
        onBlur={() => { stay(); closing.current = setTimeout(() => setQ(null), 150); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, flat.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === "Enter") { e.preventDefault(); if (open && flat[hi]) pick(flat[hi]); }
          else if (e.key === "Escape") { setQ(null); }
        }} />
      {open && (
        <ul role="listbox" className="absolute top-full right-0 left-0 z-10 m-0 mt-1 grid max-h-[320px] list-none gap-0.5 overflow-auto rounded-control border p-1 shadow-raised"
          style={{ background: "var(--surface)", borderColor: "var(--input-border)" }}>
          {group("Venues", vs)}
          {group("Festivals & series", fs)}
          {group("Other", [...(!t || "private event house".includes(t) ? [house] : []), fresh])}
        </ul>
      )}
    </div>
  );
}
