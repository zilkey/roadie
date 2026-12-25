import { test } from "node:test";
import assert from "node:assert/strict";
import { photoNote, splitPhotoNote } from "@/lib/chat-photos";
import { isPastedName } from "@/server/assistant/photos";
import { groupsFor } from "@/server/assistant/toolset";

const id = (c: string) => c.repeat(20);

test("the note on a message names its pictures, and comes off again to show the message", () => {
  const photos = [{ id: id("a"), name: "poster.png" }, { id: id("b"), name: "back.jpg" }];
  const saved = `add this\nto Friday\n${photoNote(photos)}`;
  assert.deepEqual(splitPhotoNote(saved), { text: "add this\nto Friday", photos });
  assert.deepEqual(splitPhotoNote("no pictures [here]"), { text: "no pictures [here]", photos: [] });
});

test("a file name can't break out of the note", () => {
  const note = photoNote([{ id: id("a"), name: "x](photo y); [z\n.png" }]);
  const { photos } = splitPhotoNote(`hi\n${note}`);
  assert.deepEqual(photos.map((p) => p.id), [id("a")]);
});

test("a pasted picture's name is no name", () => {
  for (const n of ["image.png", "", "Image 2.jpeg", "blob"]) assert.equal(isPastedName(n), true, n);
  for (const n of ["Deep End poster.png", "flyer.jpg", "IMG_1234.jpg"]) assert.equal(isPastedName(n), false, n);
});

test("an attached picture brings the poster tools, also for the answer to \"which show?\"", () => {
  const note = photoNote([{ id: id("a"), name: "image.png" }]);
  assert.ok(groupsFor(`Here's a photo.\n${note}`, [], undefined).includes("showExtras"));
  assert.ok(groupsFor("Friday's", [{ role: "user", text: `Here's a photo.\n${note}` }], undefined).includes("showExtras"));
});
