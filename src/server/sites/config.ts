/**
 * What of site.json a chat (Claude over MCP, Roadie) may change, and what stays locked (docs/designs/sites/mcp-site-editing.md,
 * D5): the domain, the signup form and link, and any redirect that leaves the site or uses a pattern. Pure.
 */
export interface Redirect { from: string; to: string }
export type ConfigObject = Record<string, unknown>;

/** The site.json keys chat may set. `redirects` is merged separately: only the plain same-site ones. */
export const CHAT_KEYS = ["title", "description", "fonts", "image", "signupLabel"] as const;
const LOCKED_KEYS = ["canonicalHost", "signupUrl", "signupForm"] as const;

/** A literal path on this site: one leading slash, no whitespace, backslash, pattern or query. */
export function isPlainPath(p: unknown): boolean {
  if (typeof p !== "string" || !/^\/(?!\/)[A-Za-z0-9\-._~%/]{0,300}$/.test(p)) return false;
  return new URL(p, "https://site.invalid").origin === "https://site.invalid";
}
export const isPlainRedirect = (r: Redirect) => isPlainPath(r?.from) && isPlainPath(r?.to);

export function configObject(body: string | undefined): ConfigObject {
  if (!body) return {};
  try {
    const v = JSON.parse(body);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as ConfigObject) : {};
  } catch { return {}; }
}

const redirectsOf = (c: ConfigObject): Redirect[] => (Array.isArray(c.redirects) ? (c.redirects as Redirect[]) : []);
export const lockedRedirects = (c: ConfigObject) => redirectsOf(c).filter((r) => !isPlainRedirect(r));
export const plainRedirects = (c: ConfigObject) => redirectsOf(c).filter(isPlainRedirect);

const stable = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(stable).join(",")}]`
    : v && typeof v === "object" ? `{${Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`).join(",")}}`
      : JSON.stringify(v ?? null);

/** The locked part of a site.json body: equal strings mean a chat release can't have changed it. */
export function lockedPart(body: string | undefined): string {
  const c = configObject(body);
  return stable([...LOCKED_KEYS.map((k) => c[k] ?? null), lockedRedirects(c)]);
}

/** `current` with the chat-settable keys (and plain redirects) taken from `wanted`; everything else stays as it is. */
export function mergeChatConfig(current: ConfigObject, wanted: ConfigObject): ConfigObject {
  const out: ConfigObject = { ...current };
  for (const k of CHAT_KEYS) { if (wanted[k] === undefined) delete out[k]; else out[k] = wanted[k]; }
  const kept = lockedRedirects(current);
  const taken = new Set(kept.map((r) => r.from));
  const redirects = [...kept, ...plainRedirects(wanted).filter((r) => !taken.has(r.from))];
  if (redirects.length) out.redirects = redirects; else delete out.redirects;
  return out;
}

export const configBody = (c: ConfigObject) => JSON.stringify(c, null, 2);
