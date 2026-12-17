"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { date } from "@/lib/format";
import { Icon } from "@/components/ui/icons";
import { TextInput } from "@/components/ui/Fields";

/**
 * A sheet cell's editor (docs/designs/campaign-sheet section 6, Editing): text, a pick list, a date, or a list of dates. It
 * floats over the cell (fixed, so the scroll box never clips it); under 768 px it is a bottom sheet with ↑ Row, Row ↓ and Done.
 * Enter saves and moves down, Tab saves and moves right (Shift-Tab left), Esc cancels, a click elsewhere saves.
 * Dates are read by `parseDate` (the sheet passes parseCellDate in the artist's zone).
 */
export type EditorSpec =
  | { kind: "text" }
  /** `free`: something not in the list can be typed too (the Email list's columns, whose choices are just what's been used so far). */
  | { kind: "pick"; options: readonly (readonly [string, string])[]; free?: boolean }
  | { kind: "date" }
  | { kind: "dates" };
export type EditValue = string | string[] | null;
export type Then = "down" | "right" | "left" | "up" | "stay";

const pad = (n: number) => String(n).padStart(2, "0");
const fmt = (d: string) => date(d, { year: true });

export function CellEditor({ spec, start, fresh, anchor, label, parseDate, today, onCommit, onCancel }: {
  spec: EditorSpec;
  /** The value it opens with: the cell's (Enter) or the key typed (fresh). Pick lists: the current key; dates: YYYY-MM-DD; date lists: their days. */
  start: string | string[];
  fresh: boolean;
  /** The cell it floats over. */
  anchor: HTMLElement | null;
  label: string;
  parseDate(text: string): string | null | undefined;
  today: string;
  onCommit(v: EditValue, then: Then): void;
  onCancel(): void;
}) {
  const done = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState<CSSProperties>({});
  useLayoutEffect(() => {
    const r = anchor?.getBoundingClientRect();
    if (r) setPos({ left: Math.max(4, r.left), top: r.top, minWidth: Math.max(r.width, spec.kind === "text" ? 240 : 200) });
  }, [anchor, spec.kind]);
  useEffect(() => { input.current?.focus(); if (!fresh) input.current?.select(); }, [fresh]);

  // Pick list: the typed text filters the options; arrows move the active one.
  const opts = spec.kind === "pick" ? spec.options : [];
  const free = spec.kind === "pick" && !!spec.free;
  // Pick lists and date lists open on an empty box (the typed key when opened by typing); text and dates on the value.
  const [text, setText] = useState(() => (spec.kind === "pick" || spec.kind === "dates" ? (fresh ? String(start) : "") : String(start)));
  const shown = useMemo(() => { const t = text.trim().toLowerCase(); return t ? opts.filter(([, l]) => (free ? l.toLowerCase().startsWith(t) : l.toLowerCase().includes(t))) : opts; }, [opts, text, free]);
  const [active, setActive] = useState(() => Math.max(0, spec.kind === "pick" && !fresh ? opts.findIndex(([k]) => k === start) : 0));
  useEffect(() => { if (spec.kind === "pick" && text) setActive(0); }, [text, spec.kind]);
  const [days, setDays] = useState<string[]>(() => (spec.kind === "dates" && Array.isArray(start) ? start : []));
  const [bad, setBad] = useState("");

  const finish = (v: EditValue, then: Then) => { if (done.current) return; done.current = true; onCommit(v, then); };
  const cancel = () => { if (done.current) return; done.current = true; onCancel(); };
  /** What saving now would save; undefined when the text can't be read (the editor stays open and says so). */
  const valueNow = (): EditValue | undefined => {
    if (spec.kind === "text") return text;
    if (spec.kind === "pick") return shown[active]?.[0] ?? (text.trim() ? (free ? text : undefined) : String(start));
    if (spec.kind === "date") { const d = parseDate(text); if (d === undefined) setBad("Can't read that date. Try Dec 2, 12/2, fri or +1w."); return d; }
    const extra = text.trim() ? splitDates(text).map(parseDate) : [];
    if (extra.some((d) => d === undefined)) { setBad("Can't read one of those dates."); return undefined; }
    return [...new Set([...days, ...extra.filter((d): d is string => !!d)])].sort();
  };
  const save = (then: Then) => { const v = valueNow(); if (v !== undefined) finish(v, then); };

  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); cancel(); return; }
    if (e.key === "Tab") { e.preventDefault(); save(e.shiftKey ? "left" : "right"); return; }
    if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      // A date list: Enter with text adds it; Enter on an empty box saves the list.
      if (spec.kind === "dates" && text.trim()) { const v = valueNow(); if (Array.isArray(v)) { setDays(v); setText(""); setBad(""); } return; }
      save("down"); return;
    }
    if (spec.kind === "pick" && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setActive((i) => Math.max(0, Math.min(shown.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
    }
  };
  // A click outside saves (a date that can't be read is dropped rather than trapping the click).
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (box.current?.contains(e.target as Node)) return;
      const v = valueNow();
      if (v !== undefined) finish(v, "stay"); else cancel();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  });

  const quick = (d: string | null) => finish(spec.kind === "dates" ? (d ? [...new Set([...days, d])].sort() : []) : d, "down");
  const plus = (n: number) => { const [y, m, d] = today.split("-").map(Number); const x = new Date(Date.UTC(y, m - 1, d + n)); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`; };
  const listId = "sheet-editor-list";

  return (
    <div ref={box} className="sheet-editor" style={pos} role="dialog" aria-label={`Edit ${label}`} data-testid="cell-editor" onKeyDown={onKey}>
      <div className="sheet-editor-head"><b>{label}</b></div>
      {spec.kind === "pick" ? (<>
        <TextInput ref={input}  value={text} onChange={(e) => setText(e.target.value)} placeholder={free ? "Pick one, or type" : "Type to filter"} aria-label={`Filter ${label}`}
          role="combobox" aria-expanded aria-controls={listId} aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined} data-testid="cell-editor-input" />
        <ul className="sheet-picks" role="listbox" id={listId} aria-label={label}>
          {shown.map(([k, l], i) => (
            <li key={k || "none"} id={`${listId}-${i}`} role="option" aria-selected={i === active} className={i === active ? "on" : undefined}
              onPointerDown={(e) => { e.preventDefault(); finish(k, "down"); }} data-testid={`cell-option-${k || "none"}`}>{l}</li>
          ))}
          {!shown.length && <li className="s" aria-disabled>{free ? <>Enter saves “{text.trim()}”</> : "Nothing matches"}</li>}
        </ul>
      </>) : spec.kind === "dates" ? (<>
        <div className="flex flex-wrap gap-1">
          {days.map((d) => <span key={d} className="chip w">{fmt(d)}<button type="button" aria-label={`Remove ${fmt(d)}`} onClick={() => setDays((x) => x.filter((y) => y !== d))}><Icon name="close" size={16} /></button></span>)}
          {!days.length && <span className="s">No dates yet</span>}
        </div>
        <TextInput ref={input}  value={text} onChange={(e) => { setText(e.target.value); setBad(""); }} placeholder="Add a date: Dec 2, fri, +1w" aria-label={`Add to ${label}`} data-testid="cell-editor-input" />
      </>) : (
        <TextInput ref={input}  value={text} onChange={(e) => { setText(e.target.value); setBad(""); }} aria-label={label}
          placeholder={spec.kind === "date" ? "Dec 2, 12/2, fri, +1w" : undefined} data-testid="cell-editor-input" />
      )}
      {(spec.kind === "date" || spec.kind === "dates") && (
        <div className="sheet-quick">
          <button type="button" onClick={() => quick(plus(1))}>Tomorrow</button>
          <button type="button" onClick={() => quick(plus(7))}>In a week</button>
          <button type="button" onClick={() => quick(plus(14))}>In two weeks</button>
          <label className="sheet-pick-date">Pick a date<TextInput bare type="date" aria-label="Pick a date" onChange={(e) => e.target.value && (spec.kind === "dates" ? (setDays((x) => [...new Set([...x, e.target.value])].sort()), input.current?.focus()) : quick(e.target.value))} /></label>
          <button type="button" onClick={() => quick(null)}>Clear</button>
        </div>
      )}
      {bad && <p className="sheet-editor-bad" role="alert">{bad}</p>}
      <div className="sheet-editor-walk">
        <button type="button" onClick={() => save("up")}>↑ Row</button>
        <button type="button" onClick={() => save("down")}>Row ↓</button>
        <button type="button" className="acc" onClick={() => save("stay")}>Done</button>
      </div>
    </div>
  );
}

/** "Dec 2; Dec 9", "12/2, 12/9", "December 2, 2027": several dates in one box (a lone year joins the date before it). */
export function splitDates(text: string): string[] {
  const parts = text.split(/[;,]/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const p of parts) { if (/^\d{4}$/.test(p) && out.length) out[out.length - 1] += `, ${p}`; else out.push(p); }
  return out;
}
