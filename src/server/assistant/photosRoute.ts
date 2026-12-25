import { authenticate } from "../commands/dispatch";
import { AppError } from "../errors";
import { assertWritable } from "../layout";
import { MAX_CHAT_PHOTO_BYTES, type ChatPhotoResponse } from "@/schema/assistant";
import { saveChatPhoto } from "./photos";

/** POST /api/assistant/photos (multipart `image`): admins only. Answers { id, name }; the id goes with the chat message. */
export async function handleChatPhoto(authHeader: string | null, form: FormData, artistHeader?: string | null): Promise<Response> {
  try {
    const ctx = await authenticate(authHeader, artistHeader);
    if (ctx.role !== "admin") throw new AppError("forbidden", "Roadie is for admins", 403);
    const image = form.get("image");
    if (!(image instanceof Blob) || image.size === 0) throw new AppError("invalid_input", "No picture was sent", 400);
    if (image.size > MAX_CHAT_PHOTO_BYTES) throw new AppError("too_large", "That picture is too big", 413);
    await assertWritable();
    const body: ChatPhotoResponse = await saveChatPhoto(ctx, Buffer.from(await image.arrayBuffer()), image instanceof File ? image.name : "");
    return Response.json(body);
  } catch (e) {
    if (e instanceof AppError) return Response.json(e.toJSON(), { status: e.status });
    console.error(e);
    return Response.json({ error: { code: "internal", message: "Something went wrong" } }, { status: 500 });
  }
}
