import { randomBytes } from "node:crypto";
import { AppError } from "@/server/errors";
import { readBodyCapped } from "@/server/readBody";
import { confirmContact, contact, subscribe, type FormResult } from "@/server/sites/forms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A 5,000-character message is at most 20,000 bytes of UTF-8, and form encoding can triple that. */
const MAX_BYTES = 60_000;
const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The endpoint's own small page: errors, and success when the visitor's origin isn't one of the site's hosts. */
function page(status: number, title: string, text: string, home?: string) {
  const back = home ? `<p><a href="${esc(home)}">Back to the website</a></p>` : `<p>Use your browser’s Back button to try again.</p>`;
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title></head>`
    + `<body style="font:17px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;text-align:center"><h1>${esc(title)}</h1><p>${esc(text)}</p>${back}</body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'" } },
  );
}

/**
 * "Sending…": the half of a contact message a bot that only posts forms never does. The page's script posts the message's id and
 * token straight back (confirm), which emails it and redirects to the site's thank-you page. The token is only in the script,
 * never in a form field, so a bot reading the page's forms finds nothing to send. With scripts off, the visitor is told.
 */
function sending(artistId: string, check: NonNullable<FormResult["check"]>) {
  const nonce = randomBytes(16).toString("base64");
  const action = `/api/site-forms/${encodeURIComponent(artistId)}/confirm`;
  const data = JSON.stringify({ id: check.id, token: check.token }).replace(/</g, "\\u003c");
  const script = `(function(){var d=${data},f=document.getElementById("f");for(var k in d){var i=document.createElement("input");i.type="hidden";i.name=k;i.value=d[k];f.appendChild(i)}f.submit()})()`;
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Sending…</title></head>`
    + `<body style="font:17px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;text-align:center"><h1>Sending…</h1>`
    + `<noscript><p>Your browser has JavaScript turned off, so this message wasn’t sent. Turn JavaScript on, then go back and send it again.</p></noscript>`
    + `<form id="f" method="post" action="${esc(action)}"></form><script nonce="${nonce}">${script}</script></body></html>`,
    { status: 200, headers: {
      "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer",
      // form-action covers the post's redirect too: back to the site the visitor came from.
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'${check.origin ? ` ${check.origin}` : ""}`,
    } },
  );
}

/** Public, no login: a plain HTML form post from an artist's website (docs/designs/sites/forms-email.md). */
export async function POST(req: Request, { params }: { params: Promise<{ artistId: string; form: string }> }) {
  const { artistId, form } = await params;
  const handle = form === "contact" ? contact : form === "signup" ? subscribe : form === "confirm" ? confirmContact : null;
  if (!handle) return page(404, "Not found", "There’s no form here.");
  try {
    if (!req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) throw new AppError("invalid_input", "Send this from the form on the website.", 415);
    const text = await readBodyCapped(req, MAX_BYTES);
    if (text === null) throw new AppError("invalid_input", "That’s too long to send.", 413);
    const fields = Object.fromEntries(new URLSearchParams(text));
    const r: FormResult = await handle(artistId, fields, { origin: req.headers.get("origin"), forwardedFor: req.headers.get("x-forwarded-for") });
    if (r.check) return sending(artistId, r.check);
    if (r.redirect) return new Response(null, { status: 303, headers: { location: r.redirect, "cache-control": "no-store" } });
    return form !== "signup"
      ? page(200, "Message sent", `Thanks for writing to ${r.artistName}.`, r.home)
      : r.confirm ? page(200, "Check your email", `Click the link we sent to finish signing up with ${r.artistName}.`, r.home)
        : page(200, "You’re on the list", `Thanks for signing up with ${r.artistName}.`, r.home);
  } catch (e) {
    if (e instanceof AppError) return page(e.status, "That didn’t go through", e.message);
    console.error(e);
    return page(500, "That didn’t go through", "Something went wrong on our side. Please try again in a minute.");
  }
}
