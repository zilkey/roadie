import { test } from "node:test";
import assert from "node:assert/strict";
import { fileIdOf, receiptName } from "../../src/lib/receipts";

test("a receipt photo is named for its date and who was paid, keeping its extension", () => {
  assert.equal(receiptName("2026-12-02", "Natural Grocers", "IMG_0412.JPG", "image/jpeg"), "2026-12-02 Natural Grocers.jpg");
  assert.equal(receiptName("2026-12-02", "", "image", "image/jpeg"), "2026-12-02 Receipt.jpg");
  assert.equal(receiptName("2026-12-02", "AC/DC: Live?", "scan", "application/pdf"), "2026-12-02 AC DC Live.pdf");
});

test("fileIdOf reads the id out of a Drive link", () => {
  assert.equal(fileIdOf("https://drive.google.com/file/d/abc_123-X/view?usp=drivesdk"), "abc_123-X");
  assert.equal(fileIdOf("https://drive.google.com/open?id=xyz789"), "xyz789");
});
