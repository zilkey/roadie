/**
 * render() (docs/designs/sites, Decision 3): the one function behind the preview and every published version. Pure: the files,
 * the block data and the options in; pages, the Hosting files, the Hosting config and `blockInputs` out.
 *
 * Steps: sanitize the author's source, wrap each page in the header and footer partials, then insert the generated, trusted
 * nodes (blocks, canonical, Open Graph, JSON-LD), then write sitemap.xml and robots.txt, then build the Hosting config.
 */
import { createHash } from "node:crypto";
import { Script } from "node:vm";
import * as cheerio from "cheerio";
import { sanitizeCss, sanitizeHtml, EMBED_HOSTS } from "./sanitize";
import { prepareYoutube, YOUTUBE_SCRIPT, YOUTUBE_SCRIPT_PATH } from "./youtube";
import { SiteConfig, kindOfPath, urlOfPage, type SiteFileKind, type SiteTarget } from "@/schema/sites";
import { longDateYear } from "@/lib/format";

export interface SiteFile { path: string; kind: SiteFileKind; body: string }
export interface PublicShow { date: string; name: string; place?: string; ticketUrl?: string; time?: string }
export interface PublicLink { key: string; label: string; url: string }
/** Where the forms post (docs/designs/sites/forms-email.md): the app's endpoints. `list` only when the artist's fan list is on. */
export interface FormActions {
  contact: string; list?: string;
  /** Kit is connected: the signup posts to Roadie, which adds the address to Kit. "confirm": Kit emails a confirmation link first. */
  kit?: "confirm" | "direct";
}
export interface BlockData { artistName: string; shows: PublicShow[]; links: PublicLink[]; forms?: FormActions }

export interface RenderOpts {
  mode: "public" | "preview";
  target: SiteTarget;
  /** The host canonical tags use when site.json names none: the live site's web.app host. */
  defaultHost: string;
  /** Preview: the URL an image is shown from (a signed app link). */
  imageUrl?: (path: string, sha: string) => string;
  /** Today in the artist's zone (YYYY-MM-DD), for the sitemap's lastmod. */
  today?: string;
}

export interface HostingHeader { glob: string; headers: Record<string, string> }
export interface HostingConfig {
  cleanUrls: boolean;
  trailingSlashBehavior: "REMOVE";
  redirects: { glob: string; statusCode: number; location: string }[];
  headers: HostingHeader[];
}

export interface Rendered {
  /** Hosting path ("/about.html", "/img/a.jpg") → the file: text, or an image's asset hash (the caller supplies its bytes). */
  files: Record<string, { text: string; type: string } | { asset: string; type: string }>;
  config: HostingConfig;
  blockInputs: string;
  /** What the sanitizer took out, by draft path. */
  removed: Record<string, string[]>;
}

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** JSON for a <script type="application/ld+json">: every < written as <, so nothing can close the tag. */
const jsonLd = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
export const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

export function parseConfig(body: string | undefined): SiteConfig {
  if (!body) return SiteConfig.parse({});
  try { return SiteConfig.parse(JSON.parse(body)); } catch { return SiteConfig.parse({}); }
}

/** The hash of exactly the data the blocks use: a refresh rebuilds only when it changes (Decision 5). */
/** Raise when the renderer itself changes what a site serves (2: the /check-email page), so every site is rebuilt at the next refresh. */
const RENDER_VERSION = 2;
export const blockInputsOf = (d: BlockData) => sha256(JSON.stringify({ shows: d.shows, links: d.links, name: d.artistName, forms: d.forms, v: RENDER_VERSION }));

const MIME: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml" };
export const mimeOf = (path: string) => MIME[path.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";

/** The draft images something refers to (a page, a partial, the CSS, site.json), plus the favicon: the ones a version publishes. */
export function referencedImages(files: SiteFile[]): Set<string> {
  const text = files.filter((f) => f.kind !== "image").map((f) => f.body).join("\n");
  const used = new Set([...text.matchAll(/img\/[a-z0-9][a-z0-9._-]{0,80}\.(?:jpg|jpeg|png|webp|gif|svg)/g)].map((m) => m[0]));
  used.add("img/favicon.png");
  return new Set(files.filter((f) => f.kind === "image" && used.has(f.path)).map((f) => f.path));
}

/** /img/x.jpg → /img/x.jpg?v=<hash>: a replaced photo keeps its path, and browsers cache images for a day. */
const versioned = (by: Map<string, SiteFile>, url: string) => {
  const p = url.replace(/^\//, "");
  const f = by.get(p);
  return f?.kind === "image" ? `/${p}?v=${f.body.slice(0, 8)}` : url;
};
const versionedCss = (by: Map<string, SiteFile>, css: string) =>
  css.replace(/url\(\s*(['"]?)\/?(img\/[^'")\s?#]+)\1\s*\)/g, (m, _q, p: string) => (by.get(p)?.kind === "image" ? `url("${versioned(by, `/${p}`)}")` : m));

function fmtDate(d: string) {
  return longDateYear(d);
}

function showsBlock(d: BlockData, limit: number, preview: boolean) {
  const list = d.shows.slice(0, Math.max(1, Math.min(limit || 20, 100)));
  if (!list.length) return `<p class="roadie-shows-empty">No shows announced yet.</p>`;
  const li = list.map((s) => `<li class="roadie-show"><span class="roadie-show-date">${esc(fmtDate(s.date))}</span> <span class="roadie-show-name">${esc(s.name)}</span>${s.place ? ` <span class="roadie-show-place">${esc(s.place)}</span>` : ""}${s.ticketUrl ? ` <a class="roadie-show-tickets" href="${preview ? "#" : esc(s.ticketUrl)}" rel="noopener">Tickets</a>` : ""}</li>`);
  return `<ul class="roadie-shows">${li.join("")}</ul>`;
}

function linksBlock(d: BlockData, preview: boolean) {
  if (!d.links.length) return "";
  return `<ul class="roadie-links">${d.links.map((l) => `<li><a class="roadie-link roadie-link-${esc(l.key.toLowerCase())}" href="${preview ? "#" : esc(l.url)}" rel="noopener">${esc(l.label)}</a></li>`).join("")}</ul>`;
}

/** What the forms on a page post to, for the CSP's form-action. */
export interface FormUse { /** The app's endpoints (contact, Roadie's list). */ roadie: string[]; /** The list provider's form. */ provider: string[] }

/** A field no person sees: a bot that fills every box gives itself away. */
export const HONEYPOT = "website";
const honeypot = `<div style="position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden" aria-hidden="true"><label>Leave this empty<input type="text" name="${HONEYPOT}" tabindex="-1" autocomplete="off"></label></div>`;
export const consentText = (artistName: string) => `Get emails from ${artistName} about shows and music. Unsubscribe any time.`;
/** Plain defaults for the forms, at no specificity, so the site's own CSS wins. */
const FORM_CSS = `:where(.roadie-form){display:grid;gap:12px;max-width:30rem;margin:16px auto;text-align:left}:where(.roadie-form label){display:grid;gap:4px}:where(.roadie-form input,.roadie-form textarea){font:inherit;padding:10px 12px;border:1px solid #bbb;background:#fff;color:#111;width:100%;box-sizing:border-box}:where(.roadie-form button){font:inherit;font-weight:700;padding:12px 28px;border:0;background:#222;color:#fff;cursor:pointer;justify-self:start}:where(.roadie-form-note){font-size:.85em;opacity:.8;margin:0}`;

function contactBlock(d: BlockData, preview: boolean, use: FormUse) {
  if (!d.forms) return "";
  use.roadie.push(d.forms.contact);
  return `<form class="roadie-form roadie-contact" method="post" action="${preview ? "#" : esc(d.forms.contact)}" accept-charset="utf-8">`
    + `<label>Name<input type="text" name="name" required maxlength="100" autocomplete="name"></label>`
    + `<label>Email<input type="email" name="email" required maxlength="254" autocomplete="email"></label>`
    + `<label>Message<textarea name="message" required maxlength="5000" rows="6"></textarea></label>`
    + `${honeypot}<button type="submit">Send</button></form>`;
}

/** First match wins: with Kit connected, Roadie's form (which passes it on to Kit); the provider's form; a link to a hosted signup page; Roadie's own list; nothing. */
function signupBlock(cfg: SiteConfig, d: BlockData, preview: boolean, use: FormUse) {
  const label = esc(cfg.signupLabel || "Join the mailing list");
  const link = cfg.signupUrl ? `<a class="roadie-signup-button" href="${preview ? "#" : esc(cfg.signupUrl)}" rel="noopener">${label}</a>` : "";
  const form = (action: string, field: string, extra: string, under: string) =>
    `<div class="roadie-signup"><form class="roadie-form roadie-signup-form" method="post" action="${preview ? "#" : esc(action)}" accept-charset="utf-8">`
    + `<label>Email<input type="email" name="${esc(field)}" required maxlength="254" autocomplete="email"></label>${extra}`
    + `<button type="submit" class="roadie-signup-button">${label}</button></form>${under}</div>`;
  const own = (list: string) => {
    use.roadie.push(list);
    return form(list, "email", `${honeypot}<p class="roadie-form-note">${esc(consentText(d.artistName))}</p>`, "");
  };
  if (d.forms?.kit && d.forms.list) return own(d.forms.list);
  const p = cfg.signupForm;
  if (p) {
    use.provider.push(p.action);
    const hidden = Object.entries(p.hidden ?? {}).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("");
    const under = cfg.signupUrl ? `<p class="roadie-form-note"><a href="${preview ? "#" : esc(cfg.signupUrl)}" rel="noopener">Or use the signup page</a></p>` : "";
    return form(p.action, p.emailField, hidden, under);
  }
  if (cfg.signupUrl) return `<div class="roadie-signup">${link}</div>`;
  return d.forms?.list ? own(d.forms.list) : "";
}

/** form-action: 'none' with no form; else the site itself (the thank-you redirect) and each place a form posts. */
export function formActionSources(use: FormUse): string[] {
  const origins = new Set<string>();
  for (const a of [...use.roadie, ...use.provider]) {
    try {
      const u = new URL(a);
      origins.add(u.origin);
      // Browsers check a post's redirects too: Kit still answers from either of its two hosts.
      if (/(^|\.)(kit|convertkit)\.com$/.test(u.hostname)) { origins.add("https://app.kit.com"); origins.add("https://app.convertkit.com"); }
    } catch { /* not a URL: nothing to allow */ }
  }
  return origins.size ? ["'self'", ...[...origins].sort()] : ["'none'"];
}

/** The fixed security headers (Security: Site headers), plus staging's noindex. `scripts`: the site serves a script file of its own. */
export function securityHeaders(target: SiteTarget, formActions: string[] = ["'none'"], scripts = false): Record<string, string> {
  const csp = [
    "default-src 'none'", `script-src ${scripts ? "'self'" : "'none'"}`, "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:", `frame-src ${EMBED_HOSTS.map((h) => `https://${h}`).join(" ")}`, `form-action ${formActions.join(" ")}`, "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
  ].join("; ");
  return {
    "Content-Security-Policy": csp, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin",
    ...(target === "staging" ? { "X-Robots-Tag": "noindex" } : {}),
  };
}

/**
 * The preview's CSP, in the page: the site's own rules where the frame can keep them, so a script that calls another site fails
 * here as it would on the site. Images come from the app's signed links, whose host this doesn't know.
 */
const PREVIEW_CSP = [
  "default-src 'none'", "script-src data:", "style-src 'unsafe-inline' https://fonts.googleapis.com", "font-src https://fonts.gstatic.com",
  "img-src http: https: data:", `frame-src ${EMBED_HOSTS.map((h) => `https://${h}`).join(" ")}`, "form-action 'none'", "base-uri 'none'",
].join("; ");

/** The author's script, when there is one with something in it. */
const scriptOf = (by: Map<string, SiteFile>) => { const js = by.get("script.js")?.body; return js?.trim() ? js : undefined; };

function hostingConfig(cfg: SiteConfig, target: SiteTarget, formActions: string[], scripts: boolean): HostingConfig {
  return {
    cleanUrls: true, trailingSlashBehavior: "REMOVE",
    // Redirects that leave the site go first (first match wins), so a same-site one can't shadow them.
    redirects: [...(cfg.redirects ?? [])].sort((a, b) => Number(a.to.startsWith("/")) - Number(b.to.startsWith("/"))).map((r) => ({ glob: r.from, statusCode: 301, location: r.to })),
    headers: [
      { glob: "**", headers: securityHeaders(target, formActions, scripts) },
      { glob: "**/*.@(jpg|jpeg|png|webp|gif|svg)", headers: { "Cache-Control": "public, max-age=86400" } },
    ],
  };
}

interface PageParts { title?: string; description?: string; body: string }

/** Sanitize a page fragment and lift its <title> and <meta name="description"> out of the body. */
function pageParts(src: string): PageParts & { removed: string[] } {
  const s = sanitizeHtml(src);
  const $ = cheerio.load(s.html, null, false);
  const title = $("title").first().text().trim() || undefined;
  const description = $('meta[name="description"]').first().attr("content")?.trim() || undefined;
  $("title").remove(); $("meta").remove();
  return { title, description, body: $.html(), removed: [...s.removed, ...s.unknownBlocks.map((b) => `<${b}> (unknown block)`)] };
}

export interface RenderInput { files: SiteFile[]; data: BlockData }

const thanks = (title: string, text: string) => `<title>${title}</title><div style="max-width:40rem;margin:0 auto;padding:4rem 1rem;text-align:center"><h1>${title}</h1><p>${text}</p><p><a href="/">Back to the home page</a></p></div>`;
/** The pages Roadie's endpoints redirect to, by the endpoint that does. */
export const THANKS = [
  { path: "message-sent.html", action: "/contact", body: thanks("Message sent", "Thanks for writing. You’ll hear back by email.") },
  { path: "subscribed.html", action: "/signup", body: thanks("You’re on the list", "Thanks for signing up.") },
  // Where a signup lands when Kit emails a confirmation link: it isn't finished until they click it.
  { path: "check-email.html", action: "/signup", body: thanks("Check your email", "Click the link we sent to finish signing up.") },
];

/** One page, assembled (header + page + footer) with the generated nodes. */
export function renderPage(input: RenderInput, path: string, opts: RenderOpts): { html: string; removed: string[]; forms: FormUse; youtube: boolean } {
  const by = new Map(input.files.map((f) => [f.path, f]));
  const page = by.get(path);
  if (!page || page.kind !== "page") throw new Error(`No page ${path}`);
  const cfg = parseConfig(by.get("site.json")?.body);
  const host = cfg.canonicalHost || opts.defaultHost;
  const preview = opts.mode === "preview";
  const parts = pageParts(page.body);
  const header = by.get("partials/header.html") ? pageParts(by.get("partials/header.html")!.body) : undefined;
  const footer = by.get("partials/footer.html") ? pageParts(by.get("partials/footer.html")!.body) : undefined;
  const removed = [...parts.removed, ...(header?.removed ?? []), ...(footer?.removed ?? [])];

  const $ = cheerio.load(`<div id="__roadie">${header?.body ?? ""}<main>${parts.body}</main>${footer?.body ?? ""}</div>`, null, false);
  const root = $("#__roadie");
  // A page that already has its own <main> keeps it; don't nest two.
  const mains = root.find("main");
  if (mains.length > 1) mains.first().replaceWith(mains.first().contents());

  // Step 3: generated, trusted nodes.
  let usedShows = false, usedLinks = false;
  root.find("roadie-shows").each((_, el) => { usedShows = true; $(el).replaceWith(showsBlock(input.data, Number($(el).attr("limit") ?? 20), preview)); });
  root.find("roadie-links").each((_, el) => { usedLinks = true; $(el).replaceWith(linksBlock(input.data, preview)); });
  const forms: FormUse = { roadie: [], provider: [] };
  root.find("roadie-signup").each((_, el) => { $(el).replaceWith(signupBlock(cfg, input.data, preview, forms)); });
  root.find("roadie-contact").each((_, el) => { $(el).replaceWith(contactBlock(input.data, preview, forms)); });
  const formStyle = forms.roadie.length || forms.provider.length ? `<style>${FORM_CSS}</style>` : "";

  // Images: public files are served at /img/…; the preview shows them through signed app links.
  root.find("img[src], source[src], video[poster]").each((_, el) => {
    const attr = el.tagName === "video" ? "poster" : "src";
    const src = $(el).attr(attr) ?? "";
    const p = src.replace(/^\//, "");
    const f = by.get(p);
    if (preview && f?.kind === "image" && opts.imageUrl) $(el).attr(attr, opts.imageUrl(p, f.body));
    else if (!preview && src) $(el).attr(attr, versioned(by, src));
  });
  if (!preview) root.find("img[srcset], source[srcset]").each((_, el) => {
    $(el).attr("srcset", $(el).attr("srcset")!.split(",").map((part) => { const [u, ...rest] = part.trim().split(/\s+/); return [versioned(by, u), ...rest].join(" "); }).join(", "));
  });
  if (preview) root.find("a[href]").each((_, el) => { $(el).attr("href", "#"); $(el).removeAttr("target"); });

  // Two or more YouTube videos: starting one pauses the others. Not in the preview, whose frame YouTube won't play in.
  const youtube = !preview && prepareYoutube($, root);

  const url = urlOfPage(path);
  const title = parts.title || cfg.title || input.data.artistName;
  const description = parts.description || cfg.description || "";
  const canonical = `https://${host}${url}`;
  const ogImage = cfg.image && by.get(cfg.image)?.kind === "image" ? `https://${host}${preview ? `/${cfg.image}` : versioned(by, `/${cfg.image}`)}` : undefined;
  const fonts = (cfg.fonts ?? []).length
    ? `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?${cfg.fonts!.map((f) => `family=${encodeURIComponent(f).replace(/%20/g, "+")}:ital,wght@0,400;0,600;0,700;1,400`).join("&")}&display=swap">`
    : "";
  let css = sanitizeCss(by.get("style.css")?.body ?? "");
  // The preview frame has no site origin: CSS images (/img/…) go through the same signed links as <img>.
  if (preview && opts.imageUrl) css = css.replace(/url\(\s*(['"]?)\/?(img\/[^'")\s]+)\1\s*\)/g, (m, _q, p: string) => { const f = by.get(p); return f?.kind === "image" ? `url("${opts.imageUrl!(p, f.body)}")` : m; });
  else if (!preview) css = versionedCss(by, css);
  const style = preview ? `<style>${css}</style>` : css ? `<link rel="stylesheet" href="/style.css?v=${sha256(css).slice(0, 10)}">` : "";

  // The preview frame can't load a file of the site's, so there the script is in the page (as data:, so nothing in it can close a tag).
  const js = scriptOf(by);
  const tag = (src: string) => `<script defer src="${src}"></script>`;
  const scripts = [
    youtube ? tag(`${YOUTUBE_SCRIPT_PATH}?v=${sha256(YOUTUBE_SCRIPT).slice(0, 10)}`) : "",
    js ? tag(preview ? `data:text/javascript;base64,${Buffer.from(js).toString("base64")}` : `/script.js?v=${sha256(js).slice(0, 10)}`) : "",
  ];

  const ld: unknown[] = [];
  if (usedLinks || url === "/") ld.push({ "@context": "https://schema.org", "@type": "MusicGroup", name: input.data.artistName, url: `https://${host}/`, sameAs: input.data.links.map((l) => l.url) });
  if (usedShows) for (const s of input.data.shows.slice(0, 20)) {
    ld.push({
      "@context": "https://schema.org", "@type": "MusicEvent", name: `${input.data.artistName} at ${s.name}`, startDate: s.time ? `${s.date}T${s.time}` : s.date,
      eventStatus: "https://schema.org/EventScheduled", location: { "@type": "Place", name: s.name, ...(s.place ? { address: s.place } : {}) },
      performer: { "@type": "MusicGroup", name: input.data.artistName }, ...(s.ticketUrl ? { offers: { "@type": "Offer", url: s.ticketUrl } } : {}),
    });
  }

  const head = [
    `<meta charset="utf-8">`, preview ? `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">` : "",
    `<meta name="viewport" content="width=device-width, initial-scale=1">`, `<title>${esc(title)}</title>`,
    description ? `<meta name="description" content="${esc(description)}">` : "",
    preview ? "" : `<link rel="canonical" href="${esc(canonical)}">`,
    `<meta property="og:type" content="website">`, `<meta property="og:title" content="${esc(title)}">`, `<meta property="og:url" content="${esc(canonical)}">`,
    description ? `<meta property="og:description" content="${esc(description)}">` : "", ogImage ? `<meta property="og:image" content="${esc(ogImage)}">` : "",
    `<meta name="twitter:card" content="${ogImage ? "summary_large_image" : "summary"}">`,
    by.get("img/favicon.png") ? `<link rel="icon" href="/img/favicon.png">` : "",
    fonts, formStyle, style, ...scripts,
    ...ld.map((j) => `<script type="application/ld+json">${jsonLd(j)}</script>`),
  ].filter(Boolean).join("\n");
  const html = `<!doctype html>\n<html lang="en">\n<head>\n${head}\n</head>\n<body class="page-${esc(path.replace(/\.html$/, ""))}">\n${root.html()}\n</body>\n</html>\n`;
  return { html, removed, forms, youtube };
}

/** Every file of a version: pages, style.css, script.js, images, sitemap.xml, robots.txt and the Hosting config. */
export function renderSite(input: RenderInput, opts: RenderOpts): Rendered {
  const by = new Map(input.files.map((f) => [f.path, f]));
  const cfg = parseConfig(by.get("site.json")?.body);
  const host = cfg.canonicalHost || opts.defaultHost;
  const files: Rendered["files"] = {};
  const removed: Record<string, string[]> = {};
  const pages = input.files.filter((f) => f.kind === "page").sort((a, b) => a.path.localeCompare(b.path));
  const use: FormUse = { roadie: [], provider: [] };
  let youtube = false;
  const add = (from: RenderInput, path: string) => {
    const r = renderPage(from, path, { ...opts, mode: "public" });
    files[`/${path}`] = { text: r.html, type: "text/html; charset=utf-8" };
    use.roadie.push(...r.forms.roadie); use.provider.push(...r.forms.provider);
    if (r.removed.length) removed[path] = r.removed;
    youtube ||= r.youtube;
  };
  for (const p of pages) add(input, p.path);
  // Where a form sends the visitor afterwards, in the site's own header and style, unless the author wrote that page.
  const posts = [...use.roadie];
  for (const t of THANKS) {
    if (by.has(t.path) || !posts.some((a) => a.endsWith(t.action))) continue;
    add({ ...input, files: [...input.files, { path: t.path, kind: "page", body: t.body }] }, t.path);
  }
  if (!by.has("404.html")) {
    files["/404.html"] = { text: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not found</title>${by.get("style.css") ? `<link rel="stylesheet" href="/style.css">` : ""}</head><body><main style="padding:4rem 1rem;text-align:center"><h1>Page not found</h1><p><a href="/">Go to the home page</a></p></main></body></html>\n`, type: "text/html; charset=utf-8" };
  }
  const css = by.get("style.css");
  if (css) files["/style.css"] = { text: versionedCss(by, sanitizeCss(css.body)), type: "text/css; charset=utf-8" };
  const js = scriptOf(by);
  if (js) files["/script.js"] = { text: js, type: "text/javascript; charset=utf-8" };
  if (youtube) files[YOUTUBE_SCRIPT_PATH] = { text: YOUTUBE_SCRIPT, type: "text/javascript; charset=utf-8" };
  const used = referencedImages(input.files);
  for (const f of input.files) if (f.kind === "image" && used.has(f.path)) files[`/${f.path}`] = { asset: f.body, type: mimeOf(f.path) };
  const lastmod = opts.today ? `<lastmod>${opts.today}</lastmod>` : "";
  files["/sitemap.xml"] = {
    text: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.filter((p) => p.path !== "404.html" && !THANKS.some((t) => t.path === p.path)).map((p) => `  <url><loc>https://${host}${urlOfPage(p.path)}</loc>${lastmod}</url>`).join("\n")}\n</urlset>\n`,
    type: "application/xml",
  };
  // Never `Disallow`: that would hide staging's noindex header from crawlers.
  files["/robots.txt"] = { text: `User-agent: *\nAllow: /\n\nSitemap: https://${host}/sitemap.xml\n`, type: "text/plain" };
  return { files, config: hostingConfig(cfg, opts.target, formActionSources(use), !!js || youtube), blockInputs: blockInputsOf(input.data), removed };
}

/** Refuse a script.js that can't run. Parsed as the classic script a page loads, never run. */
function checkScript(body: string) {
  if (/^\s*<script\b/i.test(body)) throw new Error("script.js holds only JavaScript: leave out the <script> tags");
  try { new Script(body, { filename: "script.js" }); } catch (e) {
    const line = /^script\.js:(\d+)/.exec(String((e as Error).stack))?.[1];
    throw new Error(`script.js has a mistake${line ? ` on line ${line}` : ""}: ${(e as Error).message}`);
  }
}

/** Validate a draft write: the kind from its path, sanitized HTML, a parseable site.json. Returns the body to store. */
export function prepareSource(path: string, body: string): { kind: SiteFileKind; body: string; removed: string[] } {
  const kind = kindOfPath(path);
  if (kind === "config") {
    let v: unknown;
    try { v = JSON.parse(body); } catch { throw new Error("site.json isn't valid JSON"); }
    const r = SiteConfig.safeParse(v);
    if (!r.success) throw new Error(`site.json: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    return { kind, body: JSON.stringify(v, null, 2), removed: [] };
  }
  if (kind === "css") {
    const c = sanitizeCss(body);
    return { kind, body: c, removed: c === body ? [] : ["@import / unsafe url()"] };
  }
  if (kind === "script") { checkScript(body); return { kind, body, removed: [] }; }
  if (kind === "image") throw new Error("An image isn't written as text. Add a photo with site.photos.add (from Drive), site.photos.drop (Claude), by dropping it into Roadie's chat, or on the Website page");
  const s = sanitizeHtml(body);
  if (s.unknownBlocks.length) throw new Error(`Unknown block ${s.unknownBlocks.map((b) => `<${b}>`).join(", ")}: use <roadie-shows>, <roadie-links>, <roadie-signup> or <roadie-contact>`);
  // Keep the author's source as written (sanitized at render too), but refuse nothing that the sanitizer can fix: store the clean form.
  return { kind, body: s.html, removed: s.removed };
}
