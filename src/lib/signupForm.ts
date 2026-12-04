/**
 * Read what an admin pasted from their list provider (Website › Forms): the form's HTML embed code, or its form address. Only the
 * address, the email field's name and any hidden fields are kept, in site.json (docs/designs/sites/forms-email.md). Pure, runs in
 * the browser.
 */
export interface SignupForm { action: string; emailField: string; hidden?: Record<string, string> }

const NAME = /^[A-Za-z0-9_.[\]-]{1,60}$/;
const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return m ? decode(m[1] ?? m[2] ?? m[3]) : undefined;
};

/** Providers whose form address alone says which field takes the email. */
function known(url: URL): SignupForm | null {
  const h = url.hostname.replace(/^www\./, "");
  const kit = /^app\.(kit|convertkit)\.com$/.test(h) && /^\/forms\/(\d+)(\/subscriptions)?\/?$/.exec(url.pathname);
  if (kit) return { action: `https://${h}/forms/${kit[1]}/subscriptions`, emailField: "email_address" };
  if (h === "buttondown.com" && url.pathname.startsWith("/api/emails/embed-subscribe/")) return { action: url.href, emailField: "email" };
  return null;
}

const httpsUrl = (s: string): URL | null => {
  try { const u = new URL(s.startsWith("//") ? `https:${s}` : s); return u.protocol === "https:" ? u : null; } catch { return null; }
};

export function parseSignupPaste(paste: string): SignupForm | { error: string } {
  const text = paste.trim();
  if (!text) return { error: "Paste your provider's form code or form address." };
  const open = /<form\b[^>]*>/i.exec(text);
  if (!open) {
    const u = !/\s|</.test(text) ? httpsUrl(text) : null;
    return (u && known(u)) || { error: "Paste the form's HTML embed code (it has a <form> tag in it), or a Kit form address like https://app.kit.com/forms/123/subscriptions." };
  }
  const url = httpsUrl(attr(open[0], "action") ?? "");
  if (!url) return { error: "That form has no https address to send to." };
  const rest = text.slice(open.index);
  const end = rest.search(/<\/form>/i);
  const inputs = (end < 0 ? rest : rest.slice(0, end)).match(/<input\b[^>]*>/gi) ?? [];
  const named = inputs.map((t) => ({ name: attr(t, "name"), type: (attr(t, "type") ?? "text").toLowerCase(), value: attr(t, "value") ?? "" }))
    .filter((i): i is { name: string; type: string; value: string } => !!i.name && NAME.test(i.name));
  const field = named.find((i) => i.type === "email") ?? named.find((i) => i.type === "text" && /e-?mail/i.test(i.name));
  if (!field) return { error: "Couldn't find the email field in that form." };
  const hidden = Object.fromEntries(named.filter((i) => i.type === "hidden" && i.value.length <= 300).slice(0, 10).map((i) => [i.name, i.value]));
  return { action: url.href, emailField: field.name, ...(Object.keys(hidden).length ? { hidden } : {}) };
}
