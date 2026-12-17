/**
 * The little Markdown Roadie's replies use: **bold**, *italic* / _italic_, `code`, [links](https://...), bare links, bullet and
 * numbered lists, headings (read as bold lines). Parsed to a small tree that the chat draws as React elements, so no reply
 * can put HTML, a script or a javascript: link on the page: tags are just text, and a link must be http(s).
 */
import { trimUrl } from "./linkify";

export type Inline =
  | { t: "text"; text: string }
  | { t: "bold"; c: Inline[] }
  | { t: "italic"; c: Inline[] }
  | { t: "code"; text: string }
  | { t: "link"; text: string; href: string };
export type Block =
  | { t: "p"; c: Inline[] }
  | { t: "ul" | "ol"; items: Inline[][] };

// One alternation, earliest match wins: `code`, [label](https://url), **bold**, __bold__, *italic*, _italic_, a bare https:// URL.
const TOKEN = new RegExp([
  "`([^`\\n]+)`",
  "\\[([^\\]\\n]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)",
  "\\*\\*(?!\\s)(.+?)(?<!\\s)\\*\\*",
  "(?<![A-Za-z0-9_])__(?!\\s)(.+?)(?<!\\s)__(?![A-Za-z0-9_])",
  "\\*(?![\\s*])([^*\\n]+?)(?<![\\s*])\\*",
  "(?<![A-Za-z0-9_])_(?![\\s_])([^_\\n]+?)(?<![\\s_])_(?![A-Za-z0-9_])",
  "https?:\\/\\/[^\\s<>\"]+",
].join("|"), "gi");

const text = (s: string): Inline[] => (s ? [{ t: "text", text: s }] : []);

/** Inline Markdown in one run of text. */
export function inline(src: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  const push = (...n: Inline[]) => { for (const x of n) { const last = out[out.length - 1]; if (x.t === "text" && last?.t === "text") last.text += x.text; else out.push(x); } };
  for (const m of src.matchAll(TOKEN)) {
    if (m.index < at) continue; // swallowed by a trimmed URL
    push(...text(src.slice(at, m.index)));
    const [whole, code, label, href, bold, bold2, ital, ital2] = m;
    if (code !== undefined) { push({ t: "code", text: code }); at = m.index + whole.length; }
    else if (label !== undefined) { push({ t: "link", text: label, href }); at = m.index + whole.length; }
    else if (bold !== undefined || bold2 !== undefined) { push({ t: "bold", c: depth < 3 ? inline(bold ?? bold2, depth + 1) : text(bold ?? bold2) }); at = m.index + whole.length; }
    else if (ital !== undefined || ital2 !== undefined) { push({ t: "italic", c: depth < 3 ? inline(ital ?? ital2, depth + 1) : text(ital ?? ital2) }); at = m.index + whole.length; }
    else { const url = trimUrl(whole); push({ t: "link", text: url, href: url }); at = m.index + url.length; }
  }
  push(...text(src.slice(at)));
  return out;
}

const BULLET = /^\s{0,3}(?:[-*•+])\s+(.*)$/;
const NUMBER = /^\s{0,3}\d{1,3}[.)]\s+(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;

/** Blocks of a reply: paragraphs (single line breaks kept), lists, headings as bold lines. */
export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: { t: "ul" | "ol"; items: Inline[][] } | null = null;
  const endPara = () => { if (para.length) blocks.push({ t: "p", c: inline(para.join("\n")) }); para = []; };
  const endList = () => { if (list) blocks.push(list); list = null; };
  for (const line of src.replace(/\r\n?/g, "\n").split("\n")) {
    const b = BULLET.exec(line), n = b ? null : NUMBER.exec(line), h = b || n ? null : HEADING.exec(line);
    if (b || n) {
      endPara();
      const t = b ? "ul" : "ol";
      if (list && list.t !== t) endList();
      list ??= { t, items: [] };
      list.items.push(inline((b ?? n)![1]));
    } else if (!line.trim()) { endPara(); endList(); }
    else if (h) { endPara(); endList(); blocks.push({ t: "p", c: [{ t: "bold", c: inline(h[1]) }] }); }
    else if (list && /^\s{2,}\S/.test(line)) list.items[list.items.length - 1].push(...inline(` ${line.trim()}`)); // a wrapped list item
    else { endList(); para.push(line); }
  }
  endPara(); endList();
  return blocks;
}
