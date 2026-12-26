import { appUrl } from "@/lib/app-url";
import { artistPath } from "@/lib/routes";
import { verifySocialState } from "./common";

/**
 * A platform's redirect after its sign-in (Facebook through /api/meta/callback, YouTube through /api/google/callback, TikTok
 * through /api/tiktok/callback). It only forwards: code and state go on to Settings › Integrations, which finishes with
 * social.finishConnect as the signed-in admin.
 */
export function forwardSocial(q: URLSearchParams): Response {
  const state = q.get("state") ?? "";
  const s = verifySocialState(state);
  if (!s) return new Response("This sign-in link has expired. Go back to Roadie and press Connect again.", { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } });
  const err = q.get("error_reason") ?? q.get("error");
  const out = new URLSearchParams({ social: s.platform, ...(err ? { social_error: err } : { social_code: q.get("code") ?? "", social_state: state }) });
  return Response.redirect(`${appUrl()}${artistPath(s.slug, "/admin/mcp")}?${out}`, 303);
}
