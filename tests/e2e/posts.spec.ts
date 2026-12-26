import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { A, DRIVE, FIRESTORE, META } from "./env";

// Instagram runs against fakes/fake-meta (playwright.config.ts): Connect goes to its Unified login dialog, which comes straight
// back with a code; /__scenario sets what that sign-in finds and which kind of token it gives. Post now makes Meta's fake fetch the photo from our signed link.

const DOCS = `http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents`;
const OWNER = { authorization: "Bearer owner" };

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}
const scenario = (request: APIRequestContext, body: Record<string, unknown>) => request.post(`${META}/__scenario`, { data: body });

async function uidOf(request: APIRequestContext, email: string) {
  const res = await request.get(`${DOCS}/users?pageSize=100`, { headers: OWNER });
  const docs = ((await res.json()) as { documents: { name: string; fields: { email?: { stringValue: string } } }[] }).documents;
  return docs.find((d) => d.fields.email?.stringValue === email)!.name.split("/").pop()!;
}
/** Nora's menu as stored before Posts existed: hidden sections saved, no seenSections. Null clears it (her role's defaults). */
async function setNoraMenu(request: APIRequestContext, hidden: string[] | null) {
  const uid = await uidOf(request, "nora@example.com");
  if (!hidden) { await request.delete(`${DOCS}/userPrefs/${uid}`, { headers: OWNER }); return; }
  const res = await request.patch(`${DOCS}/userPrefs/${uid}`, { headers: OWNER, data: { fields: {
    uid: { stringValue: uid }, hiddenSections: { arrayValue: { values: hidden.map((s) => ({ stringValue: s })) } },
  } } });
  expect(res.ok()).toBeTruthy();
}
async function menuSwitch(page: Page, key: string) {
  await page.getByTestId("account-menu").click();
  await page.getByTestId("account-edit-menu").click();
  return page.getByTestId(`menu-switch-${key}`);
}

/** Deletes drafts a failed earlier attempt of a test left behind (their photos go back to the inbox), so a retry starts clean. */
async function clearDrafts(page: Page) {
  for (;;) {
    await page.goto(A("/posts"));
    const drafts = page.getByTestId("posts-drafts");
    await expect(drafts).toBeVisible();
    const left = drafts.locator('li[data-testid^="post-"]');
    if ((await left.count()) === 0) return;
    await left.first().getByTestId("post-title").click();
    await expect(page).toHaveURL(/\/posts\/(?!photos)[^/?]+$/);
    await page.getByTestId("editor-delete").click();
    await page.getByTestId("editor-delete-confirm-ok").click();
    await expect(page).toHaveURL(/\/posts$/);
  }
}
const denverDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

test.afterAll(async ({ request }) => { await setNoraMenu(request, null); await scenario(request, { scenario: "one", kind: "system", revoked: false, failContainers: false }); });

test("Posts starts in More for a new admin; switching it on sticks; members don't get it", async ({ page, request, browser }) => {
  await setNoraMenu(request, null);
  await signInAs(page, "nora");
  await expect(page.getByTestId("tab-posts")).toHaveCount(0);
  await page.getByTestId("more-toggle").click();
  await page.getByTestId("more-posts").click();
  await expect(page).toHaveURL(/\/posts$/);
  await expect(page.getByTestId("page-title")).toHaveText("Social media");
  await expect(await menuSwitch(page, "posts")).toHaveAttribute("aria-checked", "false");
  await page.getByTestId("menu-done").click();

  // Switching it on sticks (a menu saved before Posts existed is covered in tests/emulator/prefs.test.ts).
  await page.reload();
  const sw = await menuSwitch(page, "posts");
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("menu-done").click();
  await page.reload();
  await expect(await menuSwitch(page, "posts")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("menu-done").click();

  const hugo = await (await browser.newContext()).newPage();
  await signInAs(hugo, "hugo");
  await hugo.getByTestId("account-menu").click();
  await hugo.getByTestId("account-edit-menu").click();
  await expect(hugo.getByTestId("menu-row-shows")).toBeVisible();
  await expect(hugo.getByTestId("menu-row-posts")).toHaveCount(0);
  await hugo.getByTestId("menu-done").click();
  await hugo.goto(A("/posts"));
  await expect(hugo).toHaveURL(/\/calendar$/);
  await hugo.context().close();
});

test("the Instagram & Facebook card: Working, Sign in again (here and on Posts)", async ({ page, request }) => {
  await signInAs(page, "rudy");
  // A retry meets the connection the first attempt made: disconnect it first, so this starts from "not connected".
  await page.goto(A("/admin/mcp"));
  const card0 = page.getByTestId("meta-card");
  await expect(card0.getByTestId("meta-none").or(card0.getByTestId("meta-connected"))).toBeVisible();
  if (await card0.getByTestId("meta-connected").isVisible()) {
    await card0.getByTestId("meta-disconnect").click();
    await page.getByTestId("meta-disconnect-confirm-ok").click();
    await expect(card0.getByTestId("meta-none")).toBeVisible();
  }
  await scenario(request, { scenario: "one", revoked: false });
  await page.goto(A("/posts"));
  await expect(page.getByTestId("posts-not-connected")).toContainText("Connect it in Settings › Integrations");
  await page.getByTestId("posts-not-connected").getByRole("link").click();
  await expect(page).toHaveURL(/\/admin\/mcp$/);
  const card = page.getByTestId("meta-card");
  await expect(card.getByTestId("meta-none")).toBeVisible();
  await expect(card.getByTestId("meta-connect")).toHaveText("Connect Instagram");

  await scenario(request, { scenario: "one" });
  await card.getByTestId("meta-connect").click();
  await expect(card.getByTestId("meta-working")).toHaveText("Working");
  await expect(card.getByTestId("meta-note")).toHaveText("Connected.");
  await expect(card.getByTestId("meta-account")).toHaveText("@noraquillband");
  await expect(card.getByTestId("meta-lifetime")).toHaveText("Doesn't expire");
  await expect(card.getByTestId("meta-by")).toContainText("Connected by Rudy on");

  await scenario(request, { revoked: true });
  await page.reload();
  await expect(card.getByTestId("meta-sign-in-again")).toBeVisible();
  await expect(card.getByTestId("meta-reason")).toContainText("changed their password");
  await expect(card.getByTestId("meta-connect")).toHaveText("Connect again");
  await page.goto(A("/posts"));
  await expect(page.getByTestId("posts-sign-in-again")).toContainText("changed their password");
  await expect(page.getByTestId("new-post")).toHaveCount(0);
  await scenario(request, { revoked: false });
});

test("Photos: Upload is off until Set up; the inbox by day, the late-night photo on the show's day; picking is numbered; an upload lands in Socials", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/posts"));
  await page.getByTestId("posts-tab-photos").click();
  await expect(page).toHaveURL(/\/posts\?tab=photos$/);
  // No Socials folder yet: Photos says where to choose it. (A retry meets the folder and Set up the first attempt did: those
  // "not yet" checks are skipped then, since the state they look at is gone.)
  const err = page.getByTestId("error");
  const rail = page.getByTestId("photos-rail");
  await expect(err.or(rail)).toBeVisible();
  if (await err.isVisible()) {
    await expect(err).toContainText("Choose the Socials folder in Settings › Google first");

    await page.goto(A("/admin/google"));
    const folder = page.getByTestId("google-posts-folder");
    await folder.getByTestId("posts-folder-change").click();
    await folder.getByTestId("posts-folder-q").fill("Socials");
    await folder.getByTestId("posts-folder-search").click();
    await folder.getByTestId("posts-folder-hit-Socials").getByTestId("posts-folder-choose").click();
    await expect(folder.getByTestId("posts-folder-note")).toContainText("Socials folder saved");
    await page.goto(A("/posts?tab=photos"));
  }

  // Chosen but not set up: the photos show, Upload is off.
  await expect(rail).toBeVisible();
  await expect(page.getByTestId("photos-upload-needs-folder").or(page.locator('[data-testid="photos-upload-input"]:enabled'))).toBeAttached(); // status loaded
  const notSetUp = await page.getByTestId("photos-upload-input").isDisabled();
  if (notSetUp) await expect(page.getByTestId("photos-upload-needs-folder")).toHaveText("Set up the Socials folder in Settings › Google");
  await expect(rail.getByTestId("photos-folder-fake-folder-socials-phone")).toContainText("Jeff's phone spring 26");
  await expect(rail.getByTestId("photos-folder-fake-folder-socials-phone").locator("span.s")).toHaveText("6");
  const oct10 = page.getByTestId("photo-day-2026-10-10");
  await expect(oct10.getByTestId("photo-day-label-2026-10-10")).toContainText("Creamery Arts Center");
  await expect(oct10.getByTestId("photo-fake-social-late")).toBeVisible();
  await expect(page.getByTestId("photo-day-2026-10-11")).toHaveCount(0);

  // Picking is numbered in tap order; Select all adds the rest of the day.
  await page.getByTestId("photo-fake-social-loose-2").click();
  await page.getByTestId("photo-fake-social-late").click();
  await expect(page.getByTestId("photo-pick-fake-social-loose-2")).toHaveText("1");
  await expect(page.getByTestId("photo-pick-fake-social-late")).toHaveText("2");
  await oct10.getByTestId("photo-day-all-2026-10-10").click();
  await expect(page.getByTestId("photos-picked")).toHaveText(`${2 + (await oct10.locator("li").count()) - 1} picked`);
  // Not set up yet: Make the draft is off, and says why.
  if (notSetUp) {
    await expect(page.getByTestId("photos-add")).toBeDisabled();
    await expect(page.getByTestId("photos-not-set-up")).toHaveText("Set up the Socials folder in Settings › Google");
  }
  await page.getByTestId("photos-clear").click();
  await expect(page.getByTestId("photos-bar")).toHaveCount(0);

  // The corner button opens a photo big (the 2048px preview) without picking it; → steps on; Pick works there; Escape closes.
  const viewer = page.getByTestId("photo-viewer");
  await page.getByTestId("photo-view-fake-social-late").click();
  await expect(viewer.getByTestId("photo-viewer-img")).toHaveAttribute("src", /[?&]s=2048(&|$)/);
  await expect(page.getByTestId("photos-bar")).toHaveCount(0);
  const first = await viewer.getByTestId("photo-viewer-name").textContent();
  const next = viewer.getByTestId("photo-viewer-next"), prev = viewer.getByTestId("photo-viewer-prev");
  await ((await next.isEnabled()) ? next : prev).click();
  await expect(viewer.getByTestId("photo-viewer-name")).not.toHaveText(first!);
  await viewer.getByTestId("photo-viewer-pick").click();
  await expect(viewer.getByTestId("photo-viewer-pick")).toHaveText("Picked · 1");
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(page.getByTestId("photos-picked")).toHaveText("1 picked");
  await page.getByTestId("photos-clear").click();

  // A folder in the rail shows only its photos.
  await rail.getByTestId("photos-folder-fake-folder-socials-2026-10").click();
  await expect(page.getByTestId("photo-grid").locator("li")).toHaveCount(1);
  await rail.getByTestId("photos-folder-all").click();

  if (notSetUp) {
    await page.goto(A("/admin/google"));
    const folder = page.getByTestId("google-posts-folder");
    await folder.getByTestId("socials-setup-button").click();
    await expect(folder.getByTestId("socials-posts-row")).toHaveText("Working");
  }
  await page.goto(A("/posts?tab=photos"));
  await expect(page.getByTestId("photos-upload-input")).toBeEnabled();
  const crowd = `Deep End crowd ${Date.now().toString(36)}.jpg`; // stamped: a retry uploads a new one
  await page.getByTestId("photos-upload-input").setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF") });
  await expect(page.locator(".err")).toContainText("Roadie takes JPEG, HEIC, PNG and WebP photos");
  await page.getByTestId("photos-upload-input").setInputFiles({ name: crowd, mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  await expect(page.getByTestId("photos-upload-done")).toContainText("Uploaded to Socials");
  await expect(page.getByTestId("photo-grid").locator(`[title="${crowd}"]`)).toBeVisible();

  // The Posts tab has no drafts yet.
  await page.getByTestId("photos-rail-posts").click();
  await expect(page.getByTestId("posts-drafts-none")).toBeVisible();
});

test("Drafts: pick 5, Make the draft (they leave the inbox), reorder, the caption and alt text autosave; Delete draft puts them back", async ({ page, request }) => {
  // Socials was chosen and set up by the Photos test above.
  await signInAs(page, "rudy");
  await clearDrafts(page);
  await page.goto(A("/posts?tab=photos"));
  const picks = ["fake-social-loose-2", "fake-social-late", "fake-social-rotated", "fake-social-heic-1", "fake-social-loose-1"];
  for (const p of picks) await page.getByTestId(`photo-${p}`).click();
  await expect(page.getByTestId("photos-picked")).toHaveText("5 picked");
  await page.getByTestId("photos-add").click();
  const dlg = page.getByTestId("add-to-draft");
  await dlg.getByTestId("add-to-draft-title").fill("Hi-Dive announcement");
  await expect(dlg.getByTestId("add-to-draft-note")).toContainText("Posts/DRAFT - Hi-Dive announcement");
  await dlg.getByTestId("add-to-draft-go").click();

  // The editor, in pick order.
  await expect(page).toHaveURL(/\/posts\/(?!photos)[^/?]+$/);
  const id = page.url().split("/").pop()!;
  await expect(page.getByTestId("editor-title")).toHaveText("Hi-Dive announcement");
  const order = () => page.getByTestId("editor-photos").locator("li").evaluateAll((ls) => ls.map((l) => l.getAttribute("data-testid")!.replace("editor-photo-", "")));
  await expect.poll(order).toEqual(picks);
  // The corner of the preview opens the photo on show big, whole; × closes.
  await page.getByTestId("editor-view").click();
  await expect(page.getByTestId("photo-viewer-img")).toHaveAttribute("src", /[?&]s=2048(&|$)/);
  await expect(page.getByTestId("photo-viewer-count")).toHaveText("1 of 5");
  await page.getByTestId("photo-viewer-close").click();
  await expect(page.getByTestId("photo-viewer")).toBeHidden();
  // Drive has the folder holding them.
  // (A retry may find an emptied folder of the same name from the first attempt: look for the one holding the picks.)
  const folders = ((await (await request.get(`${DRIVE}/files?q=${encodeURIComponent("DRAFT - Hi-Dive announcement")}`)).json()) as { id: string; name: string }[])
    .filter((f) => f.name === "DRAFT - Hi-Dive announcement");
  expect(folders.length).toBeGreaterThan(0);
  const held = await Promise.all(folders.map(async (f) => ((await (await request.get(`${DRIVE}/files/list?parents=${f.id}&kind=images`)).json()) as { files: { id: string }[] }).files.map((x) => x.id).sort()));
  expect(held).toContainEqual([...picks].sort());

  // Reorder with the buttons (a phone's way), then the caption and an alt text; all autosave.
  await page.getByTestId("editor-down-fake-social-loose-2").click();
  await expect.poll(order).toEqual(["fake-social-late", "fake-social-loose-2", ...picks.slice(2)]);
  await page.getByTestId("editor-caption").fill("Hi-Dive, Nov 14! #denver #nora");
  await expect(page.getByTestId("editor-counts")).toContainText("2 / 30 hashtags");
  await page.getByTestId("editor-alt-fake-social-late").fill("The crowd at the Creamery");
  await page.getByTestId("editor-alt-fake-social-late").blur();
  await expect(page.getByTestId("save-status")).toContainText("Saved");
  await page.reload();
  await expect(page.getByTestId("editor-caption")).toHaveValue("Hi-Dive, Nov 14! #denver #nora");
  await expect(page.getByTestId("editor-alt-fake-social-late")).toHaveValue("The crowd at the Creamery");
  await expect.poll(order).toEqual(["fake-social-late", "fake-social-loose-2", ...picks.slice(2)]);

  // Back on Photos the picked ones have left the inbox; the draft is listed on Posts.
  await page.getByTestId("editor-done").click();
  await expect(page.getByTestId(`post-${id}`)).toContainText("5 photos");
  await expect(page.getByTestId(`post-${id}`).getByTestId("post-status")).toHaveText("Draft");
  await page.goto(A("/posts?tab=photos"));
  await expect(page.getByTestId("photo-grid")).toBeVisible();
  for (const p of picks) await expect(page.getByTestId(`photo-${p}`)).toHaveCount(0);

  // Delete draft: every photo is back in the inbox.
  await page.goto(A(`/posts/${id}`));
  await page.getByTestId("editor-delete").click();
  await page.getByTestId("editor-delete-confirm-ok").click();
  await expect(page).toHaveURL(/\/posts$/);
  await expect(page.getByTestId("posts-drafts-none")).toBeVisible();
  await page.goto(A("/posts?tab=photos"));
  for (const p of picks) await expect(page.getByTestId(`photo-${p}`)).toBeVisible();
});

test("Post now: off while Instagram needs a sign-in; then the carousel goes out in the editor's order and Drive shows YYYY-MM-DD - <name>", async ({ page, request }) => {
  // Socials was set up and Instagram connected by the tests above.
  await scenario(request, { revoked: false }); // a retry may meet the revoked token the first attempt set
  await signInAs(page, "rudy");
  await clearDrafts(page);
  await page.goto(A("/posts?tab=photos"));
  const picks = ["fake-social-loose-1", "fake-social-late", "fake-social-rotated", "fake-social-heic-1", "fake-social-loose-2"];
  for (const p of picks) await page.getByTestId(`photo-${p}`).click();
  await page.getByTestId("photos-add").click();
  const dlg = page.getByTestId("add-to-draft");
  await dlg.getByTestId("add-to-draft-title").fill("Thanks, Denver");
  await dlg.getByTestId("add-to-draft-go").click();
  await expect(page.getByTestId("editor-title")).toHaveText("Thanks, Denver");
  const id = page.url().split("/").pop()!;
  await page.getByTestId("editor-up-fake-social-late").click();
  await page.getByTestId("editor-caption").fill("Thank you, Denver!");
  await page.getByTestId("editor-caption").blur();
  await expect(page.getByTestId("save-status")).toContainText("Saved");

  // Instagram needs a new sign-in: the dialog says so and Post now is off.
  await scenario(request, { revoked: true });
  await page.getByTestId("editor-post").click();
  const post = page.getByTestId("post-dialog");
  await expect(post.getByTestId("post-sign-in-again")).toContainText("changed their password");
  await expect(post.getByTestId("post-now")).toBeDisabled();
  await post.getByTestId("post-cancel").click();
  await scenario(request, { revoked: false });

  await page.getByTestId("editor-post").click();
  await expect(post.getByTestId("post-account")).toContainText("A carousel of 5 photos goes to @noraquillband");
  await expect(post.getByTestId("post-no-alt")).toContainText("None of the photos have alt text.");
  await expect(post.getByTestId("post-drive-note")).toContainText("Posts/DRAFT - Thanks, Denver");
  // The server names the folder with the day it publishes, a few seconds after the click: take the day on both sides of the wait,
  // so a run across midnight in Denver passes either way.
  const before = denverDay();
  await post.getByTestId("post-now").click();
  await expect(post.getByTestId("post-done-folder")).toContainText(" - Thanks, Denver", { timeout: 30_000 });
  const shown = (await post.getByTestId("post-done-folder").textContent()) ?? "";
  const today = [before, denverDay()].find((d) => shown.includes(`Posts/${d} - Thanks, Denver`));
  expect(today, `folder text: ${shown}`).toBeTruthy();
  await expect(post.getByTestId("post-done-permalink")).toHaveAttribute("href", /instagram\.com\/p\/FAKE/);
  await expect(page.getByTestId("toast-text").filter({ hasText: "Posted!" })).toHaveText("Posted! Thanks, Denver is on Instagram");

  // Meta got the photos in the editor's order; the fake Drive has the folder under its posted name.
  const media = ((await (await request.get(`${META}/__media`)).json()) as { media: { caption: string; children?: { imageUrl: string }[] }[] }).media;
  const last = media[media.length - 1];
  expect(last.caption).toBe("Thank you, Denver!");
  expect(last.children!.map((c) => new URL(c.imageUrl).pathname)).toEqual([0, 1, 2, 3, 4].map((i) => `/api/posts/media/${id}/${i}`));
  const names = ((await (await request.get(`${DRIVE}/files?q=${encodeURIComponent("Thanks, Denver")}`)).json()) as { name: string }[]).map((f) => f.name);
  expect(names).toContain(`${today!} - Thanks, Denver`);
  expect(names).not.toContain("DRAFT - Thanks, Denver");

  // The editor is read-only now, and Posts lists it as posted.
  await post.getByTestId("post-done-close").click();
  await expect(page.getByTestId(`post-${id}`)).toContainText("5 photos · Posted");
  await page.goto(A(`/posts/${id}`));
  await expect(page.getByTestId("editor-status")).toHaveText("Posted");
  await expect(page.getByTestId("editor-caption")).toHaveCount(0);
});

/** A video in the Socials root, as Drive has it once it has processed it. Its id. */
async function addVideo(request: APIRequestContext, name: string, durationMs: number) {
  const res = await request.post(`${DRIVE}/files`, { data: {
    name, mimeType: "video/mp4", parents: ["fake-folder-socials"], ownerEmail: "rudy@example.com", video: { width: 1080, height: 1920, durationMs }, size: 20_000_000,
  } });
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { id: string }).id;
}

test("A video alone posts as a Reel; a video too long for a carousel is flagged and Post is off", async ({ page, request }) => {
  // Socials was set up and Instagram connected by the tests above.
  const encore = await addVideo(request, "Encore.mp4", 15_000);
  const fullSet = await addVideo(request, "Full set.mp4", 90_000);
  const crowd = await addVideo(request, "Crowd.mp4", 10_000);
  await signInAs(page, "rudy");
  await clearDrafts(page);
  await page.goto(A("/posts?tab=photos"));
  await expect(page.getByTestId(`photo-video-${encore}`)).toHaveText("▶ 0:15");

  // Too long to go in a carousel: said in the editor, and Post is off.
  await page.getByTestId(`photo-${crowd}`).click();
  await page.getByTestId(`photo-${fullSet}`).click();
  await page.getByTestId("photos-add").click();
  let dlg = page.getByTestId("add-to-draft");
  await dlg.getByTestId("add-to-draft-title").fill("Full set");
  await dlg.getByTestId("add-to-draft-go").click();
  await expect(page.getByTestId("editor-title")).toHaveText("Full set");
  await expect(page.getByTestId(`editor-video-${fullSet}`)).toHaveText("Video · 1:30");
  await expect(page.getByTestId(`editor-video-problem-${fullSet}`)).toHaveText("Full set is 1:30: a video in a carousel can be at most 60 seconds. Post it alone, as a Reel");
  await expect(page.getByTestId("editor-post")).toBeDisabled();

  // One video: a Reel.
  await page.goto(A("/posts?tab=photos"));
  await page.getByTestId(`photo-${encore}`).click();
  await page.getByTestId("photos-add").click();
  dlg = page.getByTestId("add-to-draft");
  await dlg.getByTestId("add-to-draft-title").fill("Encore");
  await dlg.getByTestId("add-to-draft-go").click();
  await expect(page.getByTestId("editor-title")).toHaveText("Encore");
  const id = page.url().split("/").pop()!;
  await expect(page.getByTestId("editor-reel")).toContainText("Posts as a Reel");
  await expect(page.getByTestId("editor-video-frame")).toBeVisible();
  await page.getByTestId("editor-caption").fill("One more!");
  await page.getByTestId("editor-caption").blur();
  await expect(page.getByTestId("save-status")).toContainText("Saved");
  await page.getByTestId("editor-post").click();
  const post = page.getByTestId("post-dialog");
  await expect(post.getByTestId("post-account")).toContainText("A Reel goes to @noraquillband");
  await expect(post.getByTestId("post-no-alt")).toHaveCount(0);
  await post.getByTestId("post-now").click();
  await expect(post.getByTestId("post-done-permalink")).toHaveAttribute("href", /instagram\.com\/reel\/FAKE/, { timeout: 30_000 });

  const media = ((await (await request.get(`${META}/__media`)).json()) as { media: { type: string; caption: string; videoUrl?: string }[] }).media;
  const last = media[media.length - 1];
  expect(last.type).toBe("REELS");
  expect(last.caption).toBe("One more!");
  expect(new URL(last.videoUrl!).pathname).toBe(`/api/posts/media/${id}/0`);
  await post.getByTestId("post-done-close").click();
  await expect(page.getByTestId(`post-${id}`)).toContainText("Reel · Posted");
});

test("Later: a Reel scheduled for tomorrow at 6pm shows its time in the editor and on Posts; Unschedule makes it a draft again", async ({ page, request }) => {
  // Socials was set up and Instagram connected by the tests above.
  await scenario(request, { revoked: false });
  const v = await addVideo(request, "Tomorrow.mp4", 12_000);
  await signInAs(page, "rudy");
  await clearDrafts(page);
  await page.goto(A("/posts?tab=photos"));
  await page.getByTestId(`photo-${v}`).click();
  await page.getByTestId("photos-add").click();
  const dlg = page.getByTestId("add-to-draft");
  await dlg.getByTestId("add-to-draft-title").fill("Tomorrow");
  await dlg.getByTestId("add-to-draft-go").click();
  await expect(page.getByTestId("editor-title")).toHaveText("Tomorrow");
  const id = page.url().split("/").pop()!;

  await page.getByTestId("editor-post").click();
  const post = page.getByTestId("post-dialog");
  await expect(post.getByTestId("post-account")).toContainText("goes to @noraquillband now");
  await post.getByTestId("post-when-later").click();
  await expect(post.getByTestId("post-account")).toContainText("at the time below");
  await expect(post.getByTestId("post-schedule-time")).toHaveValue("18:00");
  await post.getByTestId("post-schedule").click();
  await expect(post.getByTestId("post-scheduled-at")).toContainText("6:00 PM");
  const before = ((await (await request.get(`${META}/__media`)).json()) as { media: unknown[] }).media.length;

  await post.getByTestId("post-scheduled-close").click();
  await expect(page.getByTestId(`post-${id}`).getByTestId("post-scheduled-for")).toContainText("Scheduled for");
  await expect(page.getByTestId(`post-${id}`).getByTestId("post-scheduled-for")).toContainText("6:00 PM");
  await page.getByTestId(`post-${id}`).getByTestId("post-title").click();
  await expect(page.getByTestId("editor-status")).toHaveText("Scheduled");
  await expect(page.getByTestId("editor-scheduled")).toContainText("6:00 PM");
  // It opens on Later, at its time.
  await page.getByTestId("editor-post").click();
  await expect(post.getByTestId("post-schedule")).toHaveText("Change time");
  await post.getByTestId("post-cancel").click();
  await page.getByTestId("editor-unschedule").click();
  await expect(page.getByTestId("editor-status")).toHaveText("Draft");
  await expect(page.getByTestId("editor-scheduled")).toHaveCount(0);
  const after = ((await (await request.get(`${META}/__media`)).json()) as { media: unknown[] }).media.length;
  expect(after, "nothing was posted").toBe(before);
  await clearDrafts(page);
});

/** A draft of these files, open in the editor; answers its id. */
async function draftOf(page: Page, title: string, ids: string[]) {
  await page.goto(A("/posts?tab=photos"));
  for (const id of ids) await page.getByTestId(`photo-${id}`).click();
  await page.getByTestId("photos-add").click();
  const dlg = page.getByTestId("add-to-draft");
  await dlg.getByTestId("add-to-draft-title").fill(title);
  await dlg.getByTestId("add-to-draft-go").click();
  await expect(page.getByTestId("editor-title")).toHaveText(title);
  return page.url().split("/").pop()!;
}

test("Instagram, Notify to finish: nothing is posted; the post waits in Roadie with its files and caption until someone says it's posted", async ({ page, request }) => {
  await scenario(request, { revoked: false });
  const v = await addVideo(request, "By hand.mp4", 12_000);
  await signInAs(page, "rudy");
  await clearDrafts(page);
  const id = await draftOf(page, "By hand", [v]);
  await page.getByTestId("editor-caption").fill("Sing along");
  await page.getByTestId("editor-caption").blur();
  await expect(page.getByTestId("save-status")).toContainText("Saved");
  const before = ((await (await request.get(`${META}/__media`)).json()) as { media: unknown[] }).media.length;
  await page.getByTestId("editor-post").click();
  const dlg = page.getByTestId("post-dialog");
  await dlg.getByTestId("post-instagram-notify").click();
  await expect(dlg.getByTestId("post-finisher")).toContainText("Rudy");
  await dlg.getByTestId("post-now").click();
  await expect(dlg.getByTestId("post-result-instagram")).toContainText("emailed", { timeout: 30_000 });
  await dlg.getByTestId("post-done-close").click();
  const row = page.getByTestId(`post-${id}`);
  await expect(row.getByTestId("post-finish-instagram")).toHaveText("Finish it in Instagram");
  await row.getByTestId("post-title").click();
  const finish = page.getByTestId("finish-instagram");
  await expect(finish.getByTestId("finish-file-0")).toHaveAttribute("href", new RegExp(`^/api/posts/media/${id}/0\\?`));
  await expect(finish.getByTestId("finish-copy-instagram")).toBeVisible();
  await finish.getByTestId("finish-done-instagram").click();
  await expect(finish).toHaveCount(0);
  const after = ((await (await request.get(`${META}/__media`)).json()) as { media: unknown[] }).media.length;
  expect(after, "nothing went to Instagram").toBe(before);
});

test("Facebook, YouTube and TikTok: connect each; one video goes where it's ticked, with a caption of its own; TikTok directly asks for every choice; disconnect", async ({ page, request }) => {
  await scenario(request, { revoked: false, social: { ttAudited: false } });
  await signInAs(page, "rudy");
  await clearDrafts(page);
  await page.goto(A("/admin/mcp"));
  const card = page.getByTestId("social-card");
  for (const [p, name] of [["facebook", "Nora Quill Band"], ["youtube", "Nora Quill"], ["tiktok", "noraquill"]] as const) {
    await expect(card.getByTestId(`social-${p}`)).toBeVisible();
    if (await card.getByTestId(`social-${p}-connect`).isVisible()) await card.getByTestId(`social-${p}-connect`).click();
    await expect(card.getByTestId(`social-${p}-account`)).toContainText(name, { timeout: 30_000 });
  }

  // YouTube is sent every byte, so this one's size is what the fake Drive really serves.
  const probe = await addVideo(request, "Probe.mp4", 12_000);
  const size = (await (await request.get(`${DRIVE}/files/${probe}/content`)).body()).length;
  const res = await request.post(`${DRIVE}/files`, { data: { name: "Everywhere.mp4", mimeType: "video/mp4", parents: ["fake-folder-socials"], ownerEmail: "rudy@example.com", video: { width: 1080, height: 1920, durationMs: 12_000 }, size } });
  const v = ((await res.json()) as { id: string }).id;
  const id = await draftOf(page, "Everywhere", [v]);
  await page.getByTestId("editor-caption").fill("Out now");
  await page.getByTestId("editor-own-caption-facebook").click();
  await page.getByTestId("editor-caption-facebook").fill("Out now, Facebook");
  await page.getByTestId("editor-caption-facebook").blur();
  await expect(page.getByTestId("save-status")).toContainText("Saved");

  await page.getByTestId("editor-post").click();
  const dlg = page.getByTestId("post-dialog");
  for (const p of ["instagram", "facebook", "youtube", "tiktok"]) await expect(dlg.getByTestId(`post-to-${p}`)).toBeChecked();
  await dlg.getByTestId("post-to-instagram").uncheck();
  // Straight to the TikTok profile: nothing is chosen for you, and Post now waits for who can see it.
  await dlg.getByTestId("post-tiktok-direct").click();
  await expect(dlg.getByTestId("post-tiktok-privacy")).toHaveValue("");
  await expect(dlg.getByTestId("post-tiktok-comments")).not.toBeChecked();
  await expect(dlg.getByTestId("post-tiktok-duet")).toBeDisabled();
  await expect(dlg.getByTestId("post-now")).toBeDisabled();
  await dlg.getByTestId("post-tiktok-privacy").selectOption("SELF_ONLY");
  await expect(dlg.getByTestId("post-now")).toBeEnabled();
  await dlg.getByTestId("post-tiktok-commercial").check();
  await expect(dlg.getByTestId("post-now")).toBeDisabled();
  await dlg.getByTestId("post-tiktok-ownBrand").check();
  await dlg.getByTestId("post-now").click();
  const results = dlg.getByTestId("post-results");
  await expect(results.getByTestId("post-result-facebook").getByRole("link")).toHaveAttribute("href", /facebook\.com/, { timeout: 30_000 });
  await expect(results.getByTestId("post-result-youtube").getByRole("link")).toHaveAttribute("href", /youtube\.com/);
  await expect(results.getByTestId("post-result-tiktok")).toContainText("It's on TikTok");
  const got = (await (await request.get(`${META}/__social`)).json()) as { videos: { title: string; caption: string }[]; uploads: { title: string; done: boolean }[] };
  expect(got.videos.at(-1)).toMatchObject({ title: "Everywhere", caption: "Out now, Facebook" });
  expect(got.uploads.at(-1)).toMatchObject({ title: "Everywhere", done: true });
  await dlg.getByTestId("post-done-close").click();
  await expect(page.getByTestId(`post-${id}`).getByTestId("post-view-facebook")).toBeVisible();

  await page.goto(A("/admin/mcp"));
  for (const p of ["facebook", "youtube", "tiktok"]) {
    await card.getByTestId(`social-${p}-disconnect`).click();
    await page.getByTestId("social-disconnect-confirm-ok").click();
    await expect(card.getByTestId(`social-${p}-connect`)).toBeVisible();
  }
});
