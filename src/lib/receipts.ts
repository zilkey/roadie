/** Receipt photos: what an uploaded receipt is called in Drive. */

/** "2026-12-02 Natural Grocers.jpg": the date, who was paid (else "Receipt"), and the photo's own extension. */
export function receiptName(date: string, to: string, original: string, mime: string): string {
  const ext = /\.[A-Za-z0-9]{1,5}$/.exec(original)?.[0]?.toLowerCase() ?? (mime === "application/pdf" ? ".pdf" : mime.startsWith("image/") ? `.${mime.slice(6).replace("jpeg", "jpg")}` : "");
  const who = to.replace(/[\\/:*?"<>|\s]+/g, " ").trim().slice(0, 80) || "Receipt";
  return `${date} ${who}${ext}`;
}

/** The Drive file id in a Drive link (…/d/{id}/…, ?id={id}); else the link boiled down to something id-like. */
export const fileIdOf = (url: string) => /\/d\/([\w-]+)/.exec(url)?.[1] ?? /[?&]id=([\w-]+)/.exec(url)?.[1] ?? url.replace(/\W+/g, "").slice(-24);
