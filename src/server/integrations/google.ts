/**
 * Shared plumbing for the real Google clients (gmail.ts, drive.ts, calendar.ts). A client is real when GOOGLE_OAUTH_CLIENT_ID
 * is set and its <SVC>_BASE_URL isn't (dev and tests set the base URLs, so they keep the fakes).
 */
import { IntegrationError, jsonClient } from "./http";

/** Gets an access token; `force` asks for a new one (after a 401). */
export type TokenSource = (force?: boolean) => Promise<string>;

export const useRealGoogle = (baseUrlEnv: string | undefined, baseUrlArg?: string) =>
  !!process.env.GOOGLE_OAUTH_CLIENT_ID && !baseUrlEnv && !baseUrlArg;

/**
 * Google's "slow down": 429, or 403 with a rate-limit or quota reason (Gmail's per-user "Units per minute per user" comes
 * back as 403 "Quota exceeded for quota metric ...", 2026-12-10). A daily or project quota looks the same, but waiting is
 * still the only fix.
 */
export const isRateLimited = (e: unknown) =>
  e instanceof IntegrationError && (e.status === 429 || (e.status === 403 && /rate ?limit|quota exceeded|too many/i.test(e.message)));

/** How long to wait before each retry after a rate limit (ms, before jitter). Tests shorten them. */
export const rateLimitBackoff = { delays: [1_000, 2_000, 4_000, 8_000] };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** jsonClient with a Bearer token, retried once with a fresh token on 401, and with backoff when Google says to slow down. */
export function googleJson(service: string, baseUrl: string, token: TokenSource) {
  return async function call<T>(method: string, path: string, opts: { query?: Record<string, string | undefined>; body?: unknown } = {}): Promise<T> {
    const once = async (force: boolean) => jsonClient(service, baseUrl, { authorization: `Bearer ${await token(force)}` })<T>(method, path, opts);
    const authed = async () => {
      try {
        return await once(false);
      } catch (e) {
        if (e instanceof IntegrationError && e.status === 401) return once(true);
        throw e;
      }
    };
    for (let attempt = 0; ; attempt++) {
      try {
        return await authed();
      } catch (e) {
        const wait = rateLimitBackoff.delays[attempt];
        if (!isRateLimited(e) || wait === undefined) throw e;
        await sleep(wait + Math.random() * wait * 0.25);
      }
    }
  };
}
