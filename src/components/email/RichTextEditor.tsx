"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { sanitizeHtml, textToHtml } from "@/lib/email-html";
import { Button, Dialog, TextInput } from "@/components/ui";
import { Icon } from "@/components/ui/icons";

/** The one place that touches document.execCommand (deprecated but supported everywhere), so it can be swapped later. */
function exec(command: string, value?: string): boolean {
  return document.execCommand(command, false, value);
}

const isBlank = (html: string) => !/<a[\s>]/i.test(html) && html.replace(/<[^>]*>|&nbsp;|\s+/g, "") === "";
/** What a person typed in a link prompt, as a safe address: http(s) and mailto as is, an address with an @ as mailto, a bare domain as https. */
function linkTarget(v: string): string | null {
  const s = v.trim();
  if (!s) return null;
  if (/^(https?:|mailto:)/i.test(s)) return s;
  if (/^[^\s@:/]+@[^\s@:/]+\.[^\s@:/]+$/.test(s)) return `mailto:${s}`;
  if (/^[^\s:/]+\.[^\s:/]+(\/\S*)?$/.test(s)) return `https://${s}`;
  return null;
}

/** The keyboard shortcut for each toolbar action, Gmail's: ⌘/Ctrl + B, I, U, K, and Shift+7 / Shift+8 for the lists. */
const KEYS: Record<string, string> = { bold: "B", italic: "I", underline: "U", link: "K", ol: "Shift+7", ul: "Shift+8", clear: "\\" };
function shortcutAction(e: React.KeyboardEvent): string | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  if (e.shiftKey) return e.code === "Digit7" ? "ol" : e.code === "Digit8" ? "ul" : null;
  const k = e.key.toLowerCase();
  return k === "b" ? "bold" : k === "i" ? "italic" : k === "u" ? "underline" : k === "k" ? "link" : k === "\\" ? "clear" : null;
}

const TOOLS = [
  ["Bold", "bold", "bold"],
  ["Italic", "italic", "italic"],
  ["Underline", "underline", "underline"],
  ["Insert link", "link", "link"],
  ["Bulleted list", "ul", "list"],
  ["Numbered list", "ol", "numberedList"],
  ["Clear formatting", "clear", "clearFormat"],
] as const;

/**
 * A small rich text field for mail: bold, italic, underline, links, lists. `value` and `onChange` are HTML (sanitized by
 * sanitizeHtml: only p, br, div, b, strong, i, em, u, a, ul, ol, li, blockquote survive); "" when the field is empty.
 * Pasted content is sanitized the same way, so bold, italic and underline pasted from Gmail or Google Docs (often spans
 * with a style) stay. Enter starts a new paragraph. ⌘/Ctrl + B, I, U and K (link), Shift+7/8 (lists) and \\ (clear) work like Gmail.
 */
export function RichTextEditor({ value, onChange, placeholder, testid }: {
  value: string; onChange(html: string): void; placeholder?: string; testid?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const emitted = useRef<string | null>(null); // the last HTML this editor reported, so typing doesn't reset the caret
  const [empty, setEmpty] = useState(isBlank(value));
  const saved = useRef<Range | null>(null); // the selection when "Insert link" was pressed: the dialog takes the focus
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkText, setLinkText] = useState("");
  const [linkBad, setLinkBad] = useState(false);
  const [pendingUrl, setPendingUrl] = useState<string | null>(null);
  const [mod, setMod] = useState("Ctrl+"); // the shortcut prefix shown in the toolbar tips: ⌘ on a Mac
  useEffect(() => { if (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) setMod("⌘"); }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || value === emitted.current) return;
    el.innerHTML = sanitizeHtml(value);
    emitted.current = value;
    setEmpty(isBlank(value));
  }, [value]);
  useEffect(() => { try { exec("defaultParagraphSeparator", "p"); } catch { /* old browsers keep div */ } }, []);

  function report() {
    const el = ref.current;
    if (!el) return;
    const clean = sanitizeHtml(el.innerHTML);
    const html = isBlank(clean) ? "" : clean;
    setEmpty(html === "");
    if (html === emitted.current) return;
    emitted.current = html;
    onChange(html);
  }

  function insertLink() {
    const el = ref.current;
    const sel = window.getSelection();
    if (!el || !sel) return;
    el.focus();
    const range = sel.rangeCount ? sel.getRangeAt(0) : null;
    saved.current = range && el.contains(range.commonAncestorContainer) ? range.cloneRange() : null;
    setLinkText("");
    setLinkOpen(true);
  }

  function applyLink() {
    const url = linkTarget(linkText);
    if (!url) { setLinkBad(true); return; }
    setLinkBad(false); setLinkOpen(false); setPendingUrl(url);
  }
  // The link goes in once the dialog has closed: a modal dialog keeps the page behind it from taking focus or a selection.
  useEffect(() => {
    const el = ref.current;
    if (!pendingUrl || !el) return;
    const url = pendingUrl;
    setPendingUrl(null);
    el.focus();
    const range = saved.current;
    if (range) { const sel = window.getSelection(); sel?.removeAllRanges(); sel?.addRange(range); }
    if (range && !range.collapsed) exec("createLink", url);
    else exec("insertHTML", `<a href="${url.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">${url.replace(/^mailto:/, "").replace(/&/g, "&amp;").replace(/</g, "&lt;")}</a>`);
    report();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingUrl]);

  function run(action: string) {
    ref.current?.focus();
    if (action === "bold") exec("bold");
    else if (action === "italic") exec("italic");
    else if (action === "underline") exec("underline");
    else if (action === "ul") exec("insertUnorderedList");
    else if (action === "ol") exec("insertOrderedList");
    else if (action === "clear") { exec("removeFormat"); exec("unlink"); }
    else return insertLink();
    report();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const action = shortcutAction(e);
    if (!action) return;
    e.preventDefault(); // the browser's own ⌘B/⌘K (bookmarks, search bar) would otherwise win, or skip report()
    run(action);
  }

  function onPaste(e: React.ClipboardEvent) {
    e.preventDefault();
    const html = e.clipboardData.getData("text/html");
    const clean = html ? sanitizeHtml(html) : textToHtml(e.clipboardData.getData("text/plain"));
    if (clean) exec("insertHTML", clean);
    report();
  }

  return (
    <div className="rte">
      <div className="rte-bar" role="toolbar" aria-label="Formatting">
        {TOOLS.map(([label, action, icon]) => (
          <button key={action} type="button" className="rte-btn" aria-label={label} title={`${label} (${mod}${KEYS[action]})`} aria-keyshortcuts={`Control+${KEYS[action]} Meta+${KEYS[action]}`}
            onMouseDown={(e) => e.preventDefault()} onClick={() => run(action)}>
            <Icon name={icon} size={18} />
          </button>
        ))}
      </div>
      <div className="rte-field">
        {empty && placeholder && <div className="rte-placeholder" aria-hidden="true">{placeholder}</div>}
        <div ref={ref} className="rte-body" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={placeholder || "Message"}
          data-testid={testid} onInput={report} onBlur={report} onPaste={onPaste} onKeyDown={onKeyDown} />
      </div>
      <Dialog open={linkOpen} onClose={() => setLinkOpen(false)} title="Insert link" testid="rte-link-dialog">
        <div className="grid gap-3">
          <label className="grid gap-1 text-sm">Link address
            <TextInput autoFocus value={linkText} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyLink(); } }} onChange={(e) => { setLinkText(e.target.value); setLinkBad(false); }} placeholder="example.com or name@example.com" data-testid="rte-link-input" />
          </label>
          {linkBad && <p className="text-sm" style={{ color: "var(--danger)" }}>Enter a web address or an email address.</p>}
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={() => setLinkOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={applyLink} testid="rte-link-ok">Insert</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
