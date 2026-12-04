import { receive } from "@/server/kit/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Kit batches up to about 512 KB. */
const MAX_BYTES = 2_000_000;

/** Public: Kit posts one artist's subscriber events here, signed with that artist's webhook secret (src/server/kit/webhook.ts). */
export async function POST(req: Request, { params }: { params: Promise<{ artistId: string }> }) {
  const { artistId } = await params;
  const headers = { "cache-control": "no-store" };
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return Response.json({ error: "Too large" }, { status: 413, headers });
  const body = await req.text();
  if (body.length > MAX_BYTES) return Response.json({ error: "Too large" }, { status: 413, headers });
  try {
    const { status, changed } = await receive(artistId, req.headers.get("x-kit-signature"), body);
    return Response.json(status === 200 ? { ok: true, changed } : { error: status === 401 ? "Bad signature" : status === 404 ? "Not found" : "Bad request" }, { status, headers });
  } catch (e) {
    // Kit retries anything that isn't 2xx.
    console.error(e);
    return Response.json({ error: "Something went wrong" }, { status: 500, headers });
  }
}
