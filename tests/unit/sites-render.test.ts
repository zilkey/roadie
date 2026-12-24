import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeHtml, sanitizeCss } from "@/server/sites/sanitize";
import { outsideHosts, plainName } from "@/server/sites/release";
import { prepareSource, renderPage, renderSite, blockInputsOf, securityHeaders, type SiteFile, type BlockData } from "@/server/sites/render";

// docs/designs/sites, Decision 3 and Security: the sanitizer strips what can run code; render keeps the generated nodes.

const files: SiteFile[] = [
  { path: "index.html", kind: "page", body: `<title>Home</title><meta name="description" content="Songs"><h1>Ingrid</h1><roadie-shows limit="2"></roadie-shows><img src="/img/a.jpg" alt="A">` },
  { path: "about.html", kind: "page", body: `<h1>About</h1><a href="https://example.com" target="_blank">x</a>` },
  { path: "partials/header.html", kind: "partial", body: `<header><a href="/">Ingrid</a></header>` },
  { path: "partials/footer.html", kind: "partial", body: `<footer><roadie-links></roadie-links><roadie-signup></roadie-signup></footer>` },
  { path: "style.css", kind: "css", body: `@import url(x.css); body{color:red}` },
  { path: "site.json", kind: "config", body: JSON.stringify({ title: "Ingrid Avison", signupUrl: "https://list.example.com/join", redirects: [{ from: "/home", to: "/" }] }) },
  { path: "img/a.jpg", kind: "image", body: "a".repeat(64) },
];
const data: BlockData = {
  artistName: "Ingrid Avison",
  shows: [{ date: "2027-01-02", name: "Gold Hill Inn", place: "Boulder", ticketUrl: "https://t.example.com" }, { date: "2027-01-09", name: "The Bluebird" }, { date: "2027-02-01", name: "Third" }],
  links: [{ key: "spotify", label: "Spotify", url: "https://open.spotify.com/artist/1" }],
};
const opts = { mode: "public" as const, target: "live" as const, defaultHost: "ingrid.web.app" };

test("sanitizer: what was inside an unwrapped tag is still checked, however deep", () => {
  const r = sanitizeHtml(`<center><center><form action="https://evil.example.com"><input name="pw"></form><p onclick="x()">hi</p><script>alert(1)</script></center></center>`);
  assert.doesNotMatch(r.html, /<form|<input|onclick|<script|<center/);
  assert.match(r.html, /<p>hi<\/p>/);
  const deep = sanitizeHtml(`<font><blink><marquee><a href="javascript:alert(1)">a</a><iframe src="https://evil.example.com"></iframe></marquee></blink></font>`);
  assert.doesNotMatch(deep.html, /javascript:|<iframe/);
});

test("sanitizer: removes scripts, forms, handlers, javascript: urls, unknown iframes, base and meta refresh", () => {
  const r = sanitizeHtml(`<p onclick="x()">hi</p><script>alert(1)</script><form action="/x"><input></form><a href="javascript:alert(1)">a</a>
    <iframe src="https://evil.example.com"></iframe><iframe src="https://open.spotify.com/embed/artist/1"></iframe><base href="/"><meta http-equiv="refresh" content="0">
    <img src="data:text/html,x"><object data="x"></object><svg><foreignObject><p>x</p></foreignObject></svg><roadie-nope></roadie-nope>`);
  assert.doesNotMatch(r.html, /onclick|<script|<form|javascript:|evil\.example|<base|http-equiv|data:text|<object|foreignObject|roadie-nope/i);
  assert.match(r.html, /open\.spotify\.com/);
  assert.deepEqual(r.unknownBlocks, ["roadie-nope"]);
  assert.equal(sanitizeCss("@import url(x); a{background:url(javascript:x)}").includes("javascript"), false);
  assert.equal(sanitizeCss("@import url(x); a{}").includes("@import"), false);
});

test("prepareSource: an unknown block and bad site.json are refused; images go through upload", () => {
  assert.throws(() => prepareSource("index.html", "<roadie-gallery></roadie-gallery>"), /Unknown block/);
  assert.throws(() => prepareSource("site.json", "{"), /valid JSON/);
  assert.throws(() => prepareSource("img/x.jpg", ""), /An image isn't written as text/);
  assert.equal(prepareSource("about.html", "<p>x</p>").kind, "page");
});

test("render: partials wrap the page; blocks, canonical and JSON-LD are generated; lifted title and description", () => {
  const { html } = renderPage({ files, data }, "index.html", opts);
  assert.match(html, /<title>Home<\/title>/);
  assert.match(html, /<meta name="description" content="Songs">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/ingrid\.web\.app\/">/);
  assert.match(html, /<header><a href="\/">Ingrid<\/a><\/header>/);
  assert.equal((html.match(/class="roadie-show"/g) ?? []).length, 2, "limit=2");
  assert.match(html, /roadie-link-spotify/);
  assert.match(html, /href="https:\/\/list\.example\.com\/join"/);
  assert.match(html, /"@type":"MusicEvent"/);
  assert.match(html, /"@type":"MusicGroup"/);
  assert.doesNotMatch(html, /<roadie-/);
});

test("render: JSON-LD can't close its script tag", () => {
  const evil = { ...data, artistName: "</script><script>alert(1)</script>" };
  const { html } = renderPage({ files, data: evil }, "index.html", opts);
  const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g) ?? [];
  assert.ok(ld.length > 0);
  for (const s of ld) assert.doesNotMatch(s.slice(35, -9), /<\/script/i);
});

test("render (preview): links point at #, images are signed app links, CSS is inlined, no canonical", () => {
  const { html } = renderPage({ files, data }, "index.html", { ...opts, mode: "preview", imageUrl: (p, sha) => `/api/sites/img/A/${sha}?sig=1` });
  assert.match(html, /<style>/);
  assert.match(html, /src="\/api\/sites\/img\/A\/a{64}\?sig=1"/);
  assert.doesNotMatch(html, /href="https:/);
  assert.doesNotMatch(html, /rel="canonical"/);
});

test("renderSite: every file, sitemap on the canonical host, robots never Disallow, redirects, staging noindex only", () => {
  const live = renderSite({ files, data }, opts);
  assert.deepEqual(Object.keys(live.files).sort(), ["/404.html", "/about.html", "/img/a.jpg", "/index.html", "/robots.txt", "/sitemap.xml", "/style.css"]);
  const sm = (live.files["/sitemap.xml"] as { text: string }).text;
  assert.match(sm, /https:\/\/ingrid\.web\.app\/about/);
  const robots = (live.files["/robots.txt"] as { text: string }).text;
  assert.doesNotMatch(robots, /Disallow/);
  assert.deepEqual(live.config.redirects, [{ glob: "/home", statusCode: 301, location: "/" }]);
  assert.equal(live.config.headers[0].headers["X-Robots-Tag"], undefined);
  const staging = renderSite({ files, data }, { ...opts, target: "staging" });
  assert.equal(staging.config.headers[0].headers["X-Robots-Tag"], "noindex");
  assert.deepEqual(staging.files["/index.html"], live.files["/index.html"], "the same bytes for live and staging");
  assert.doesNotMatch((live.files["/style.css"] as { text: string }).text, /@import/);
  assert.match((live.files["/about.html"] as { text: string }).text, /rel="noopener"/);
});

test("the CSP allows what a rendered page loads: fonts, the embed hosts, same-origin css and images", () => {
  const csp = securityHeaders("live")["Content-Security-Policy"];
  for (const want of ["https://fonts.googleapis.com", "https://fonts.gstatic.com", "https://open.spotify.com", "https://www.youtube.com", "https://w.soundcloud.com", "img-src 'self' data:", "script-src 'none'", "frame-ancestors 'none'"]) assert.ok(csp.includes(want), want);
});

const YT = (id: string, extra = "") => `<iframe src="https://www.youtube.com/embed/${id}${extra}" allowfullscreen></iframe>`;
const withPage = (body: string, more: SiteFile[] = []) => [...files.filter((f) => f.path !== "about.html"), { path: "about.html", kind: "page" as const, body }, ...more];
const js: SiteFile = { path: "script.js", kind: "script", body: `document.title = "</script><b>";` };
const cspOf = (r: ReturnType<typeof renderSite>) => r.config.headers[0].headers["Content-Security-Policy"];
const textOf = (r: ReturnType<typeof renderSite>, p: string) => (r.files[p] as { text: string } | undefined)?.text;

test("script.js: every page loads it deferred and by its hash; the CSP opens to the site's own files only", () => {
  const r = renderSite({ files: [...files, js], data }, opts);
  for (const p of ["/index.html", "/about.html"]) assert.match(textOf(r, p)!, /<script defer src="\/script\.js\?v=[0-9a-f]{10}"><\/script>/, p);
  assert.equal(textOf(r, "/script.js"), js.body, "served as written");
  assert.match(cspOf(r), /script-src 'self';/);
  assert.match(cspOf(r), /^default-src 'none';/);
  assert.doesNotMatch(cspOf(r), /script-src[^;]*(unsafe|https?:|data:|\*)|connect-src/);
  const changed = renderSite({ files: [...files, { ...js, body: "1;" }], data }, opts);
  assert.notEqual(textOf(changed, "/about.html"), textOf(r, "/about.html"), "a new script has a new address");
  // none, or a blank one: exactly what a site without JavaScript serves
  const none = renderSite({ files, data }, opts);
  assert.match(cspOf(none), /script-src 'none'/);
  assert.deepEqual(renderSite({ files: [...files, { ...js, body: " \n" }], data }, opts), none);
});

test("script.js: a mistake is refused with its line, and so are script tags; pages still lose their scripts", () => {
  assert.deepEqual(prepareSource("script.js", "const a = 1;\n"), { kind: "script", body: "const a = 1;\n", removed: [] });
  assert.throws(() => prepareSource("script.js", "const a = 1;\nlet b = ;\n"), /mistake on line 2/);
  assert.throws(() => prepareSource("script.js", "<script>1</script>"), /leave out the <script> tags/);
  assert.throws(() => prepareSource("script.js", `import x from "https://evil.example/x.js";`), /mistake/);
  assert.equal(prepareSource("about.html", `<p onclick="x()">a</p><script src="/script.js"></script>`).body, "<p>a</p>");
});

test("script.js in the preview: carried in the page, under a CSP, and it can't close its tag", () => {
  const { html } = renderPage({ files: [...files, js], data }, "index.html", { ...opts, mode: "preview" });
  const src = html.match(/<script defer src="data:text\/javascript;base64,([^"]+)"><\/script>/)!;
  assert.equal(Buffer.from(src[1], "base64").toString(), js.body);
  assert.match(html, /http-equiv="Content-Security-Policy" content="default-src 'none'; script-src data:;/);
});

test("YouTube: two or more on a page talk to the built-in script; one alone, or a page with none, is left as written", () => {
  const two = renderSite({ files: withPage(YT("a", "?rel=0") + `<iframe src="https://youtube.com/embed/b"></iframe><iframe src="https://open.spotify.com/embed/artist/1"></iframe>`), data }, opts);
  const html = textOf(two, "/about.html")!;
  assert.match(html, /src="https:\/\/www\.youtube\.com\/embed\/a\?rel=0&amp;enablejsapi=1"/);
  assert.match(html, /src="https:\/\/www\.youtube\.com\/embed\/b\?enablejsapi=1"/);
  assert.match(html, /src="https:\/\/open\.spotify\.com\/embed\/artist\/1"/);
  assert.match(html, /<script defer src="\/roadie-youtube\.js\?v=[0-9a-f]{10}">/);
  assert.doesNotMatch(textOf(two, "/index.html")!, /roadie-youtube/);
  assert.ok(textOf(two, "/roadie-youtube.js"));
  assert.match(cspOf(two), /script-src 'self';/);
  assert.doesNotMatch(cspOf(two), /script-src[^;]*youtube/);
  const one = renderSite({ files: withPage(YT("a")), data }, opts);
  assert.match(textOf(one, "/about.html")!, /embed\/a"/);
  assert.equal(one.files["/roadie-youtube.js"], undefined);
  assert.match(cspOf(one), /script-src 'none'/);
});

test("YouTube's own embed code goes in whole; a referrer policy it can't play with doesn't", () => {
  const code = (policy: string) => `<iframe width="560" height="315" src="https://www.youtube.com/embed/a?si=x" title="YouTube video player" frameborder="0" allow="autoplay; web-share" referrerpolicy="${policy}" allowfullscreen></iframe>`;
  assert.deepEqual(sanitizeHtml(code("strict-origin-when-cross-origin")).removed, []);
  assert.deepEqual(sanitizeHtml(code("no-referrer")).removed, ["iframe[referrerpolicy]"]);
  assert.equal(securityHeaders("live")["Referrer-Policy"], "strict-origin-when-cross-origin");
});

test("what a version changed, in plain words; new addresses in the script are named", () => {
  assert.equal(plainName("script.js"), "the JavaScript that runs on every page");
  assert.deepEqual([...outsideHosts([{ path: "script.js", kind: "script", body: `// a comment\nlocation = "https://Shop.example.com/x"; const b = '//cdn.example.net/y';` }])].sort(), ["cdn.example.net", "shop.example.com"]);
});

test("blockInputs change with the show list, not otherwise", () => {
  assert.equal(blockInputsOf(data), blockInputsOf({ ...data }));
  assert.notEqual(blockInputsOf(data), blockInputsOf({ ...data, shows: data.shows.slice(1) }));
});
