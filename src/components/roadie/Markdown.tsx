import { Fragment } from "react";
import { parseMarkdown, type Inline } from "@/lib/markdown";

function Run({ nodes }: { nodes: Inline[] }) {
  return (
    <>
      {nodes.map((n, i) => {
        if (n.t === "text") return <Fragment key={i}>{n.text}</Fragment>;
        if (n.t === "bold") return <strong key={i}><Run nodes={n.c} /></strong>;
        if (n.t === "italic") return <em key={i}><Run nodes={n.c} /></em>;
        if (n.t === "code") return <code key={i} className="rounded bg-[var(--roadie-chip)] px-1">{n.text}</code>;
        return <a key={i} href={n.href} target="_blank" rel="noopener noreferrer" title={n.href} className="break-all underline underline-offset-2" data-testid="roadie-link">{n.text}</a>;
      })}
    </>
  );
}

/** A reply's Markdown as React elements (never raw HTML: see lib/markdown.ts). */
export function Markdown({ text }: { text: string }) {
  const blocks = parseMarkdown(text);
  return (
    <div className="grid gap-2">
      {blocks.map((b, i) => {
        if (b.t === "p") return <p key={i} className="m-0 whitespace-pre-wrap"><Run nodes={b.c} /></p>;
        const L = b.t;
        return <L key={i} className={`m-0 grid gap-1 pl-5 ${b.t === "ul" ? "list-disc" : "list-decimal"}`}>{b.items.map((it, j) => <li key={j}><Run nodes={it} /></li>)}</L>;
      })}
    </div>
  );
}
