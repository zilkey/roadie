/**
 * The band's public links, as a chat may set them (docs/designs/sites/mcp-site-editing.md, D4): https, on an exact host of the
 * link's own service, and never a redirector. `website` isn't here: it is the domain, which chat doesn't touch. Pure.
 */
export const LINK_HOSTS = {
  spotify: ["open.spotify.com"],
  appleMusic: ["music.apple.com"],
  bandcamp: ["bandcamp.com", "*.bandcamp.com"],
  youtube: ["youtube.com", "www.youtube.com", "music.youtube.com", "youtu.be"],
  instagram: ["instagram.com", "www.instagram.com"],
  tiktok: ["tiktok.com", "www.tiktok.com"],
  facebook: ["facebook.com", "www.facebook.com"],
  tidal: ["tidal.com", "www.tidal.com", "listen.tidal.com"],
  linktree: ["linktr.ee"],
  bandsintown: ["bandsintown.com", "www.bandsintown.com"],
} as const;
export type ChatLinkKey = keyof typeof LINK_HOSTS;
export const CHAT_LINK_KEYS = Object.keys(LINK_HOSTS) as ChatLinkKey[];

const REDIRECTOR = /^\/(l\.php|redirect|url|linkfilter|attribution_link|flx)(\/|$)/i;

/** Why this URL can't be that link, or undefined when it can. */
export function linkProblem(key: ChatLinkKey, value: string): string | undefined {
  const hosts: readonly string[] = LINK_HOSTS[key];
  const wanted = `${key} must be an https link on ${hosts.join(" or ")}`;
  if (value.length > 500 || /[\s\\]/.test(value)) return wanted;
  let u: URL;
  try { u = new URL(value); } catch { return wanted; }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return wanted;
  const ok = hosts.some((h) => (h.startsWith("*.") ? u.hostname.endsWith(h.slice(1)) : u.hostname === h));
  if (!ok) return wanted;
  if (REDIRECTOR.test(u.pathname)) return `${key}: that address only forwards somewhere else. Use the page's own address`;
  return undefined;
}
