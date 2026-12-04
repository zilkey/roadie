/**
 * The MCP endpoint as one Web-standard `Request -> Response` function, so Next can serve it in-process at /mcp (see
 * src/app/mcp/route.ts) and tests can call it without a socket.
 *
 * Stateless by design: App Hosting runs up to two instances and scales to zero, so nothing may live in process memory
 * between requests. Every request gets a fresh transport and server, the bearer token is re-checked every time (a
 * revoked key stops working at once), and "one session = one runId" survives because the session id *is* the runId,
 * signed with MCP_SESSION_SECRET and bound to the token: `${runId}.${hmac(secret, runId:tokenHash)}`. The client echoes
 * it back in `Mcp-Session-Id`; a forged or foreign id fails the signature and gets 404, which tells the client to
 * initialize again.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { authenticateToken, bearerOf, mcpCtx } from "./auth";
import { createMcpServer } from "./tools";
import { resourceMetadataUrl } from "./oauth";
import { sessionSecret } from "./secret";
import { newRunId } from "@/server/ctx";
import { AppError } from "@/server/errors";
import { readSite } from "@/server/sites/store";

export const SESSION_HEADER = "mcp-session-id";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const rpcError = (status: number, message: string) => json(status, { jsonrpc: "2.0", error: { code: -32000, message }, id: null });

const sign = (runId: string, tokenHash: string) => createHmac("sha256", sessionSecret()).update(`${runId}:${tokenHash}`).digest("base64url");
export const sessionIdFor = (runId: string, tokenHash: string) => `${runId}.${sign(runId, tokenHash)}`;
/** The runId a session id stands for, if it was issued to this token; otherwise undefined. */
export function runIdOf(sessionId: string, tokenHash: string): string | undefined {
  const dot = sessionId.lastIndexOf(".");
  if (dot < 1) return undefined;
  const runId = sessionId.slice(0, dot);
  const given = Buffer.from(sessionId.slice(dot + 1));
  const want = Buffer.from(sign(runId, tokenHash));
  return given.length === want.length && timingSafeEqual(given, want) ? runId : undefined;
}

/** The biggest request: a photo from the photo box, or a whole page, with room to spare. */
const MAX_BODY = 3_000_000;
async function readCapped(req: Request, max: number): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > max) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of (req.body ?? []) as AsyncIterable<Uint8Array>) {
    size += part.length;
    if (size > max) return null;
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}

export async function handleMcpRequest(req: Request): Promise<Response> {
  // No server-to-client push stream: each request gets a fresh server, so a held-open GET would carry nothing and keep
  // an instance busy (no scale-to-zero). 405 is the spec's "no SSE here"; clients then use POST replies only.
  if (req.method === "GET") return new Response(null, { status: 405, headers: { Allow: "POST, DELETE" } });
  try {
    const raw = bearerOf(req.headers.get("authorization"));
    let id;
    try { id = await authenticateToken(raw); }
    catch (e) {
      // The resource_metadata pointer is how Claude's connectors find the OAuth sign-in (mcp/oauth.ts).
      if (e instanceof AppError) return json(e.status, e.toJSON(), { "WWW-Authenticate": e.status === 401 ? `Bearer resource_metadata="${resourceMetadataUrl()}"` : "Bearer" });
      throw e;
    }

    let body: unknown;
    if (req.method === "POST") {
      const raw = await readCapped(req, MAX_BODY);
      if (raw === null) return rpcError(413, "That request is too big");
      try { body = JSON.parse(raw); }
      catch { return rpcError(400, "Body must be JSON"); }
    }

    const sid = req.headers.get(SESSION_HEADER);
    let runId: string;
    let issued: string | undefined;
    if (sid) {
      const found = runIdOf(sid, id.tokenHash);
      if (!found) return rpcError(404, "Unknown session. Initialize again.");
      runId = found;
    } else {
      if (req.method !== "POST" || !isInitializeRequest(body)) return rpcError(400, "Send an initialize request first");
      runId = newRunId();
      issued = sessionIdFor(runId, id.tokenHash);
    }

    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    const server = createMcpServer(async () => mcpCtx(await authenticateToken(raw), runId), id.artistName, { website: !!(await readSite(id.artistId)) });
    await server.connect(transport);
    const res = await transport.handleRequest(req, { parsedBody: body });
    if (!issued) return res;
    const headers = new Headers(res.headers);
    headers.set(SESSION_HEADER, issued);
    return new Response(res.body, { status: res.status, headers });
  } catch (e) {
    console.error(e);
    return json(500, { error: { code: "internal", message: "Something went wrong" } });
  }
}
