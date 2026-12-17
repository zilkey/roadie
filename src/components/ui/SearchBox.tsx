"use client";
import { Icon } from "./icons";

/**
 * The one search box: a magnifier, a compact field (320px, 220px when `narrow`, the full row on a phone) and a Clear button
 * once something is typed. Every list's search uses it, in the toolbar's left end (ListView's `toolbar`).
 */
export function SearchBox({ value, onChange, placeholder = "Search", label, testid, clearTestid, narrow, className, autoFocus }: {
  value: string; onChange(v: string): void; placeholder?: string; label?: string; testid?: string; clearTestid?: string; narrow?: boolean; className?: string; autoFocus?: boolean;
}) {
  return (
    <label className={`search-field${narrow ? " narrow" : ""}${className ? ` ${className}` : ""}`}>
      <Icon name="search" size={18} className="search-ic" />
      <input className="input" type="search" placeholder={placeholder} aria-label={label ?? placeholder} value={value} onChange={(e) => onChange(e.target.value)} data-testid={testid} autoFocus={autoFocus} />
      {value.trim() && <button type="button" className="search-clear" onClick={() => onChange("")} data-testid={clearTestid}>Clear</button>}
    </label>
  );
}
