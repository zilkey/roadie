import { authenticate, ARTIST_HEADER } from "@/server/commands/dispatch";
import { AppError } from "@/server/errors";
import { driveClient } from "@/server/integrations";
import { bandFolderId, bandmates } from "@/server/music";
import { findOrMakeFolder } from "@/server/driveFolders";
import { receiptName } from "@/lib/receipts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Upload a receipt: multipart form with `file` (a photo or PDF), optional `date` (YYYY-MM-DD, the expense's; the year picks
 * the folder) and `to` (who was paid, for the file name), `Authorization: Bearer <ID token>` and `x-artist-id`, like the
 * commands. Anyone in the band can. The file goes into "Receipts/{year}" in the band folder (made if needed), shared with the
 * band. Nothing is saved on an expense here: the form sends the answer's { driveFileId, url } as the expense's receipt.
 */
export async function POST(req: Request) {
  try {
    const ctx = await authenticate(req.headers.get("authorization"), req.headers.get(ARTIST_HEADER));
    if (ctx.role !== "admin" && ctx.role !== "member") throw new AppError("forbidden", "Only the band can add receipts", 403);
    const form = await req.formData().catch(() => { throw new AppError("invalid_input", "Send the file as a form upload", 400); });
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) throw new AppError("invalid_input", "Choose a photo of the receipt", 400);
    const mime = file.type || "application/octet-stream";
    if (!mime.startsWith("image/") && mime !== "application/pdf") throw new AppError("invalid_input", "A receipt is a photo or a PDF", 400);
    const given = String(form.get("date") ?? "");
    const date = DATE.test(given) ? given : new Date().toISOString().slice(0, 10);
    const to = String(form.get("to") ?? "");

    const band = await bandFolderId(ctx.artistId);
    if (!band) throw new AppError("no_band_folder", "An admin has to choose the band folder on Settings > Google before receipts can be uploaded.", 400);
    const drive = driveClient({ artistId: ctx.artistId });
    const emails = (await bandmates(ctx)).map((m) => m.email);
    const { folder: receipts } = await findOrMakeFolder(drive, band, "Receipts", { emails });
    const { folder } = await findOrMakeFolder(drive, receipts.id, date.slice(0, 4), { emails });
    const up = await drive.upload({ name: receiptName(date, to, file.name, mime), mimeType: mime, parentId: folder.id, data: file });
    await drive.share(up.id, emails);
    return Response.json({ driveFileId: up.id, url: up.webViewLink, name: up.name, folder: { id: folder.id, name: `Receipts ${folder.name}` } });
  } catch (e) {
    if (e instanceof AppError) return Response.json(e.toJSON(), { status: e.status });
    console.error(e);
    return Response.json({ error: { code: "internal", message: e instanceof Error ? e.message : "Something went wrong" } }, { status: 500 });
  }
}
