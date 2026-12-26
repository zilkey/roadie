import { forwardSocial } from "@/server/social/callback";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** TikTok's redirect after its sign-in (src/server/social/callback.ts). */
export async function GET(req: Request) { return forwardSocial(new URL(req.url).searchParams); }
