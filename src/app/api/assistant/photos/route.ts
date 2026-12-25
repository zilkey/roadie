import { ARTIST_HEADER } from "@/server/commands/dispatch";
import { handleChatPhoto } from "@/server/assistant/photosRoute";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: { code: "invalid_input", message: "No picture was sent" } }, { status: 400 });
  }
  return handleChatPhoto(req.headers.get("authorization"), form, req.headers.get(ARTIST_HEADER));
}
