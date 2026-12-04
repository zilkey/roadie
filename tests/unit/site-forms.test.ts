import { test } from "node:test";
import assert from "node:assert/strict";
import { signKit, validSignature } from "@/server/kit/webhook";
import { prepareSource, renderSite, renderPage, type SiteFile, type BlockData } from "@/server/sites/render";
import { parseSignupPaste } from "@/lib/signupForm";

// docs/designs/sites/forms-email.md: the form blocks, the CSP they need, and reading a provider's pasted form.

const page = (cfg: object): SiteFile[] => [
  { path: "index.html", kind: "page", body: "<h1>Hi</h1>" },
  { path: "contact.html", kind: "page", body: "<roadie-contact></roadie-contact>" },
  { path: "partials/footer.html", kind: "partial", body: "<footer><roadie-signup></roadie-signup></footer>" },
  { path: "site.json", kind: "config", body: JSON.stringify(cfg) },
];
const data: BlockData = { artistName: "Ingrid & Co", shows: [], links: [], forms: { contact: "https://app.example.com/api/site-forms/a/contact", list: "https://app.example.com/api/site-forms/a/signup" } };
const opts = { mode: "public" as const, target: "live" as const, defaultHost: "ingrid.web.app" };
const text = (r: ReturnType<typeof renderSite>, p: string) => (r.files[p] as { text: string }).text;
const csp = (r: ReturnType<typeof renderSite>) => /form-action ([^;]*)/.exec(r.config.headers[0].headers["Content-Security-Policy"])![1];

test("the contact form and Roadie's signup post to the app, with a honeypot, consent words and thank-you pages", () => {
  const r = renderSite({ files: page({}), data }, opts);
  const c = text(r, "/contact.html");
  assert.match(c, /<form class="roadie-form roadie-contact" method="post" action="https:\/\/app\.example\.com\/api\/site-forms\/a\/contact"/);
  assert.match(c, /name="website" tabindex="-1"/);
  assert.match(c, /action="https:\/\/app\.example\.com\/api\/site-forms\/a\/signup"/);
  assert.match(c, /Get emails from Ingrid &amp; Co about shows and music/);
  assert.doesNotMatch(c, /<script(?! type="application\/ld\+json")/);
  assert.match(text(r, "/message-sent.html"), /Message sent/);
  assert.match(text(r, "/subscribed.html"), /on the list/);
  assert.doesNotMatch(text(r, "/sitemap.xml"), /message-sent|subscribed/);
  assert.equal(csp(r), "'self' https://app.example.com");
});

test("a provider's form: signup posts to it, no Roadie signup page, and the CSP names it", () => {
  const signupForm = { action: "https://app.kit.com/forms/12/subscriptions", emailField: "email_address", hidden: { tag: 'a"b' } };
  const r = renderSite({ files: page({ signupForm }), data }, opts);
  const i = text(r, "/index.html");
  assert.match(i, /action="https:\/\/app\.kit\.com\/forms\/12\/subscriptions"/);
  assert.match(i, /name="email_address"/);
  assert.match(i, /type="hidden" name="tag" value="a&quot;b"/);
  assert.doesNotMatch(i, /site-forms\/a\/signup/);
  assert.equal(r.files["/subscribed.html"], undefined);
  assert.equal(csp(r), "'self' https://app.convertkit.com https://app.example.com https://app.kit.com");
});

test("a signup link still wins over Roadie's list; no form means form-action 'none'; the preview can't post", () => {
  const files = page({ signupUrl: "https://list.example.com/join" }).filter((f) => f.path !== "contact.html");
  const r = renderSite({ files, data }, opts);
  assert.match(text(r, "/index.html"), /href="https:\/\/list\.example\.com\/join"/);
  assert.doesNotMatch(text(r, "/index.html"), /<form/);
  assert.equal(csp(r), "'none'");
  const p = renderPage({ files: page({}), data }, "contact.html", { ...opts, mode: "preview" }).html;
  assert.match(p, /action="#"/);
  assert.doesNotMatch(p, /action="https/);
});

test("authors still can't write a form, and a plain-http provider form is refused", () => {
  assert.doesNotMatch(prepareSource("a.html", '<form action="https://evil.example"><input name="x"></form>').body, /<form|<input/);
  assert.equal(prepareSource("a.html", "<roadie-contact></roadie-contact>").removed.length, 0);
  assert.throws(() => prepareSource("site.json", JSON.stringify({ signupForm: { action: "http://x.example/f", emailField: "email" } })), /https/);
});

test("parseSignupPaste: Kit's embed code, a Kit address, Mailchimp's hidden fields, and what it can't read", () => {
  const kit = `<script src="x"></script><form action="https://app.kit.com/forms/77/subscriptions" class="seva-form" method="post"><input class="f" name="email_address" aria-label="Email" type="text"><button>Go</button></form>`;
  assert.deepEqual(parseSignupPaste(kit), { action: "https://app.kit.com/forms/77/subscriptions", emailField: "email_address" });
  assert.deepEqual(parseSignupPaste("https://app.kit.com/forms/77"), { action: "https://app.kit.com/forms/77/subscriptions", emailField: "email_address" });
  const mc = `<form action="https://x.us1.list-manage.com/subscribe/post?u=1&amp;id=2" method="post"><input type="email" name="EMAIL"><input type="hidden" name="tags" value="9"><input type="submit" name="subscribe" value="Subscribe"></form>`;
  assert.deepEqual(parseSignupPaste(mc), { action: "https://x.us1.list-manage.com/subscribe/post?u=1&id=2", emailField: "EMAIL", hidden: { tags: "9" } });
  for (const bad of ["", "https://example.com/join", '<form action="http://x.example"><input type="email" name="e"></form>', '<form action="https://x.example"><input name="q"></form>']) {
    assert.ok("error" in parseSignupPaste(bad), bad);
  }
});

test("Kit signatures: HMAC of \"t.body\", either of two v1 entries, within five minutes", () => {
  const now = Date.now(), t = Math.floor(now / 1000), body = "{\"events\":[]}";
  const good = signKit("whsec_a", t, body);
  assert.equal(validSignature("whsec_a", `t=${t},v1=${good}`, body, now), true);
  assert.equal(validSignature("whsec_a", `t=${t},v1=${signKit("whsec_old", t, body)},v1=${good}`, body, now), true);
  assert.equal(validSignature("whsec_b", `t=${t},v1=${good}`, body, now), false);
  assert.equal(validSignature("whsec_a", `t=${t},v1=${good}`, `${body} `, now), false);
  assert.equal(validSignature("whsec_a", `t=${t},v1=${good}`, body, now + 301_000), false);
  assert.equal(validSignature("whsec_a", null, body, now), false);
});
