import { isValidElement, type ReactNode } from "react";

/**
 * The plain text of a rendered cell, for the grid's cell bar and ⌘C. Strings, numbers and children are read; a component that
 * draws its own text (StatusBadge, a dash) is read from its `label` or `text` prop, or counts as blank.
 */
export function nodeText(n: ReactNode): string {
  if (n === null || n === undefined || typeof n === "boolean") return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(nodeText).join("").replace(/\s+/g, " ").trim();
  if (isValidElement(n)) {
    const p = n.props as { children?: ReactNode; label?: unknown; text?: unknown; className?: unknown };
    if (p.children !== undefined) return (typeof p.className === "string" && /\b(sub|s)\b/.test(p.className) ? " " : "") + nodeText(p.children);
    if (typeof p.label === "string") return p.label;
    if (typeof p.text === "string") return p.text;
    if (typeof p.className === "string" && /\bdash\b/.test(p.className)) return "";
  }
  return "";
}
