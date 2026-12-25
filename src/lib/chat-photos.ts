/**
 * The line a chat message carries for the pictures attached to it: what Roadie reads to know which picture is which, now and
 * later in the conversation. The panel shows the names instead (splitPhotoNote).
 */
export interface ChatPhotoRef { id: string; name: string }

const NOTE = /\n?\[Attached pictures?: ([^\]\n]*)\]\s*$/;
const ONE = /(.*) \(photo ([A-Za-z0-9]{20})\)$/;

/** A file name safe to put in the note: no brackets, separators or line breaks. */
export const cleanPhotoName = (name: string) => name.replace(/[[\]();\r\n\t]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100) || "picture";

export const photoNote = (photos: ChatPhotoRef[]) =>
  `[Attached picture${photos.length === 1 ? "" : "s"}: ${photos.map((p) => `${cleanPhotoName(p.name)} (photo ${p.id})`).join("; ")}]`;

/** A saved message's own words, and the pictures that went with it. */
export function splitPhotoNote(message: string): { text: string; photos: ChatPhotoRef[] } {
  const m = NOTE.exec(message);
  const photos = (m?.[1] ?? "").split("; ").flatMap((s) => { const x = ONE.exec(s); return x ? [{ name: x[1], id: x[2] }] : []; });
  return photos.length ? { text: message.slice(0, m!.index), photos } : { text: message, photos: [] };
}
