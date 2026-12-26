/**
 * The band's Facebook Page, YouTube channel and TikTok account at socialConnections/{artistId}__{platform}: the account, the
 * sign-in (AES-256-GCM encrypted with META_TOKEN_KEY) and who connected it. Like metaConnections: one per band, server only (no
 * rule in firestore.rules), written with firebase-admin directly, and the token only ever goes to the code that calls the
 * platform. A Page token doesn't expire; YouTube's and TikTok's are renewed here when they're about to.
 */
import { firestore } from "../admin";
import { AppError } from "../errors";
import { sealWith, unsealWith } from "../google/grants";
import { PLATFORM_LABEL, type SocialPlatform } from "@/lib/platforms";
import { PlatformError, socialKey } from "./common";
import { youtubeRefresh } from "./youtube";
import { tiktokRefresh } from "./tiktok";

interface ConnectionDoc {
  artistId: string; platform: SocialPlatform;
  account: { id: string; name: string };
  /** Sealed JSON: { access, refresh? }. */
  token: string;
  /** When `access` stops working (ms); null: it doesn't. */
  accessExpires: number | null;
  /** Why a renewal was refused: it needs signing in again. */
  error: string | null;
  connectedBy: { uid: string; name: string };
  connectedAt: string;
}
export interface SocialConnection { account: { id: string; name: string }; connectedBy: { uid: string; name: string }; connectedAt: string }
export interface NewSocial { account: { id: string; name: string }; access: string; refresh?: string; expiresIn?: number }

const ref = (artistId: string, p: SocialPlatform) => firestore().doc(`socialConnections/${artistId}__${p}`);
const raw = async (artistId: string, p: SocialPlatform) => ((await ref(artistId, p).get()).data() as ConnectionDoc | undefined) ?? null;
const seal = (t: { access: string; refresh?: string }) => sealWith(socialKey(), JSON.stringify(t));
const expires = (s?: number) => (s ? Date.now() + s * 1000 : null);

export async function getSocial(artistId: string, p: SocialPlatform): Promise<SocialConnection | null> {
  const d = await raw(artistId, p);
  return d ? { account: d.account, connectedBy: d.connectedBy, connectedAt: d.connectedAt } : null;
}

export async function saveSocial(artistId: string, p: SocialPlatform, c: NewSocial, by: { uid: string; name: string }) {
  const doc: ConnectionDoc = {
    artistId, platform: p, account: c.account, token: seal({ access: c.access, ...(c.refresh ? { refresh: c.refresh } : {}) }),
    accessExpires: expires(c.expiresIn), error: null, connectedBy: by, connectedAt: new Date().toISOString(),
  };
  await ref(artistId, p).set(doc);
}
export const removeSocial = (artistId: string, p: SocialPlatform) => ref(artistId, p).delete();

/** Renewed when it has less than this left: longer than a publish takes. */
const SPARE_MS = 10 * 60_000;

/** The account and a working token, renewed first when it's due. Throws social_sign_in_again when a renewal was refused. */
export async function freshSocial(artistId: string, p: SocialPlatform): Promise<{ id: string; name: string; token: string }> {
  const label = PLATFORM_LABEL[p];
  let d = await raw(artistId, p);
  if (!d) throw new AppError("social_not_connected", `${label} isn't connected. Connect it in Settings › Integrations.`, 400);
  const again = (why: string) => new AppError("social_sign_in_again", `${label} needs signing in again: ${why} Connect again in Settings › Integrations.`, 400, undefined, { reason: why });
  if (d.error) throw again(d.error);
  const t = JSON.parse(unsealWith(socialKey(), d.token)) as { access: string; refresh?: string };
  if (d.accessExpires === null || d.accessExpires - SPARE_MS > Date.now()) return { ...d.account, token: t.access };
  try {
    const r: { access: string; refresh?: string; expiresIn: number } = p === "tiktok" ? await tiktokRefresh(t.refresh!) : await youtubeRefresh(t.refresh!);
    await ref(artistId, p).update({ token: seal({ access: r.access, refresh: r.refresh ?? t.refresh }), accessExpires: expires(r.expiresIn) });
    return { ...d.account, token: r.access };
  } catch (e) {
    if (!(e instanceof PlatformError)) throw e;
    // Another request may have renewed it a moment ago (TikTok's old refresh token then stops working): use what it saved.
    const was = d.token;
    d = await raw(artistId, p);
    if (d && d.token !== was) return { ...d.account, token: (JSON.parse(unsealWith(socialKey(), d.token)) as { access: string }).access };
    if (d) await ref(artistId, p).update({ error: e.message });
    throw again(e.message);
  }
}
