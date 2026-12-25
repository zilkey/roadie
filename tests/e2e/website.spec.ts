import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { PHOTO_BOX_HTML } from "../../mcp/photoBox";
import { APP, ARTIST_SLUG, FIRESTORE, GMAIL, KIT } from "./env";

// The Website section (docs/designs/sites): the seeded artist's starter site, served by the in-memory fake Hosting. Preview the
// draft, publish to staging, promote, see History, roll back. The release logic itself is in tests/emulator/sites.test.ts.

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

test("preview the draft, publish to staging, promote, roll back", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.getByTestId("more-toggle").click();
  await page.getByTestId("more-website").click();
  await expect(page).toHaveURL(/\/website$/);
  await expect(page.getByTestId("page-title")).toHaveText("Website");
  await expect(page.getByTestId("site-live-url")).toHaveText("nora-quill.web.app");

  const frame = page.frameLocator('[data-testid="site-preview"]');
  await expect(frame.locator("h1")).toHaveText("Nora Quill");
  await page.getByTestId("site-page-about").click();
  await expect(frame.locator("h1")).toHaveText("About");

  await page.getByTestId("site-actions").click();
  await page.getByTestId("site-publish-staging").click();
  await expect(page.getByTestId("site-confirm")).toBeVisible();
  await page.getByTestId("site-note").fill("First look");
  await page.getByTestId("site-confirm-go").click();
  await expect(page.getByTestId("site-done")).toContainText("is live on staging");

  await page.getByTestId("site-view-staging").click();
  await expect(frame.locator("h1")).toHaveText("About");

  await page.getByTestId("site-actions").click();
  await page.getByTestId("site-promote").click();
  await page.getByTestId("site-confirm-go").click();
  await expect(page.getByTestId("site-done")).toContainText("is live on the live site");
  await expect(page.getByTestId("site-changes")).toHaveText("Live matches the draft");

  // Publish the draft straight to live once more, so the promote is an earlier live version to roll back to.
  await page.getByTestId("site-publish").click();
  await page.getByTestId("site-confirm-go").click();
  await expect(page.getByTestId("site-done")).toContainText("is live on the live site");

  await page.getByTestId("site-actions").click();
  await page.getByTestId("site-history").click();
  const promote = page.getByTestId("site-versions").locator("li", { hasText: "Promote staging" }).first();
  await expect(promote).toBeVisible();
  await promote.locator('[data-testid^="site-rollback-"]').click();
  await page.getByTestId("site-confirm-go").click();
  await expect(page.getByTestId("site-done")).toContainText("rolls live back");
  await expect(page.getByTestId("site-paused")).toBeVisible();
});

test("forms: where contact mail goes saves as you leave the box; a pasted provider form is connected", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.getByTestId("more-toggle").click();
  await page.getByTestId("more-website").click();
  await page.getByTestId("site-tab-forms").click();
  const forms = page.getByTestId("site-forms");
  await expect(forms).toBeVisible();
  await page.getByTestId("site-contact-email").fill("booking@example.com");
  await page.getByTestId("site-contact-email").blur();
  await expect(page.getByTestId("site-forms-done")).toHaveText("Saved.");
  await page.getByTestId("site-signup-paste").fill('<form action="https://app.kit.com/forms/42/subscriptions" method="post"><input type="text" name="email_address"></form>');
  await page.getByTestId("site-signup-connect").click();
  await expect(page.getByTestId("site-signup-state")).toHaveText("Signups go straight to app.kit.com.");
  await page.reload();
  await expect(page.getByTestId("site-contact-email")).toHaveValue("booking@example.com");
  await page.getByTestId("site-signup-disconnect").click();
  await expect(page.getByTestId("site-signup-state")).not.toContainText("kit.com");
});

test("forms: connecting Kit with an API key shows the account, the confirming form and the webhooks", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.getByTestId("more-toggle").click();
  await page.getByTestId("more-website").click();
  await page.getByTestId("site-tab-forms").click();
  await page.getByTestId("site-kit-key").fill("kit_e2e_key_123");
  await page.getByTestId("site-kit-connect").click();
  await expect(page.getByTestId("site-kit")).toContainText("Connected to Kit: Fake Kit account");
  await expect(page.getByTestId("site-kit-webhooks")).toContainText("Updates from Kit are set up; none has come yet");
  await expect(page.getByTestId("site-signup-state")).toContainText("on your email list in Kit right away");
  await expect(page.getByTestId("site-kit-form")).toHaveValue("501");
  // there is no "add them without confirming" choice
  await expect(page.getByTestId("site-kit-form").locator("option")).toHaveText(["Website signup"]);
  await page.getByTestId("site-kit-disconnect").click();
  await expect(page.getByTestId("site-kit-key")).toBeVisible();

  // an account with several forms: signups wait, and the page says so, until one is chosen
  await page.request.post(`${KIT}/__forms`, { data: { forms: [{ id: 501, name: "Website signup", archived: false }, { id: 502, name: "Newsletter", archived: false }] } });
  await page.getByTestId("site-kit-key").fill("kit_e2e_key_123");
  await page.getByTestId("site-kit-connect").click();
  await expect(page.getByTestId("site-kit-noform")).toContainText("No Kit form is chosen");
  await expect(page.getByTestId("site-signup-state")).toContainText("none go to Kit until you choose a Kit form");
  await page.getByTestId("site-kit-form").selectOption("502");
  await expect(page.getByTestId("site-forms-done")).toHaveText("Saved.");
  await expect(page.getByTestId("site-kit-noform")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("site-kit-form")).toHaveValue("502");
  await page.getByTestId("site-kit-disconnect").click();
  await expect(page.getByTestId("site-kit-key")).toBeVisible();
  await page.request.post(`${KIT}/__reset`);
});

test("a website message whose email failed: admins see a banner when they open the app, read it under Forms, and resend it", async ({ page, browser }) => {
  const a = await page.request.get(`http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents/artists?pageSize=300`, { headers: { authorization: "Bearer owner" } });
  const artistId = ((await a.json()) as { documents: { name: string; fields: { slug?: { stringValue: string } } }[] }).documents.find((x) => x.fields.slug?.stringValue === ARTIST_SLUG)!.name.split("/").pop()!;
  const words = `Can you play our barn on the 4th? ${Date.now()}`;
  await page.request.post(`${GMAIL}/__fail`, { data: { status: 500 } });
  try {
    // a visitor's plain form post, with Gmail down: their browser runs "Sending…", they are thanked, and the message is kept
    const visitor = await browser.newPage();
    await visitor.setContent(`<form method="post" action="${APP}/api/site-forms/${artistId}/contact"><input name="name" value="Barn Owner">`
      + `<input name="email" value="barn@example.com"><textarea name="message">${words}</textarea><input name="website" value=""><button>Send</button></form>`);
    await visitor.getByRole("button", { name: "Send" }).click();
    await expect(visitor.getByRole("heading", { name: "Message sent" })).toBeVisible();
    await visitor.close();
    // a bot that only posts the form: kept as spam, never emailed, no banner
    const bot = await page.request.post(`${APP}/api/site-forms/${artistId}/contact`, { form: { name: "Bot", email: "bot@example.com", message: `Buy now ${Date.now()}`, website: "" } });
    expect(await bot.text()).toContain("Sending…");
  } finally { await page.request.post(`${GMAIL}/__fail`, { data: {} }); }

  await signInAs(page, "rudy");
  const banner = page.getByTestId("site-messages-banner");
  await expect(banner).toContainText("1 website message wasn’t emailed to you");
  await page.getByTestId("site-messages-link").click();
  await expect(page).toHaveURL(/\/website/);
  const row = page.getByTestId("site-messages").locator("li", { hasText: words });
  await expect(row.getByTestId("site-message-state")).toContainText("Not emailed");
  await row.getByTestId("site-message-resend").click();
  await expect(row.getByTestId("site-message-state")).toContainText("Emailed to");
  await expect(row.getByTestId("site-message-resend")).toHaveCount(0);
  // seen: the banner is gone here and on every other page
  await page.getByTestId("tab-calendar").click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(banner).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("topbar")).toBeVisible();
  await expect(banner).toHaveCount(0);

  // the other admin hasn't looked yet: it is new to her, and already emailed
  const hers = await browser.newContext();
  const nora = await hers.newPage();
  await signInAs(nora, "nora");
  await expect(nora.getByTestId("site-messages-banner")).toContainText("1 new website message");
  await nora.getByTestId("site-messages-link").click();
  await expect(nora.getByTestId("site-messages")).toContainText(words);
  // and she can delete it
  await nora.getByTestId("site-messages").locator("li", { hasText: words }).getByTestId("site-message-delete").click();
  await nora.getByTestId("site-delete-confirm-ok").click();
  await expect(nora.getByText("Deleted 1 message.")).toBeVisible();
  await expect(nora.getByText(words)).toHaveCount(0);
  await hers.close();
});

// Photos (docs/designs/sites/mcp-site-editing.md): the three places a person can put one.
const photo = (name: string, fixture = "photo-landscape") => ({ name, mimeType: "image/jpeg", buffer: readFileSync(`tests/fixtures/${fixture}.jpg`) });

/** Drop a file on an element, as a drag from the desktop would. */
async function dropFile(page: Page, testid: string, name: string, bytes: Buffer) {
  const data = await page.evaluateHandle(({ b64, name }) => {
    const t = new DataTransfer();
    t.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type: "image/jpeg" }));
    return t;
  }, { b64: bytes.toString("base64"), name });
  await page.getByTestId(testid).dispatchEvent("dragover", { dataTransfer: data });
  await page.getByTestId(testid).dispatchEvent("drop", { dataTransfer: data });
}

test("photos: add on the Website page by picking or dragging, then remove one", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.getByTestId("more-toggle").click();
  await page.getByTestId("more-website").click();
  await page.getByTestId("site-tab-photos").click();
  await page.getByTestId("site-photo-input").setInputFiles(photo("Picked Porch.jpg"));
  await expect(page.getByTestId("site-photo-picked-porch.jpg")).toContainText("Not used yet");
  await dropFile(page, "site-photos", "Dragged Stage.jpg", readFileSync("tests/fixtures/photo-rotated.jpg"));
  const dragged = page.getByTestId("site-photo-dragged-stage.jpg");
  await expect(dragged).toBeVisible();
  await expect.poll(() => dragged.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await dragged.getByRole("button", { name: "Remove" }).click();
  await expect(dragged).toHaveCount(0);
  await expect(page.getByTestId("site-photo-picked-porch.jpg")).toBeVisible();
});

test("photos: drag one into Roadie and it is added to the website", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.getByTestId("more-toggle").click();
  await page.getByTestId("more-website").click();
  await page.getByTestId("site-tab-photos").click();
  await expect(page.getByTestId("site-photos")).toBeVisible();
  await expect(page.getByTestId("roadie-input")).toBeVisible();
  await dropFile(page, "roadie-chat", "Into Roadie.jpg", readFileSync("tests/fixtures/photo-rotated.jpg"));
  await expect(page.getByTestId("roadie-attached-photo")).toHaveCount(1);
  await page.getByTestId("roadie-input").fill("Put this on the home page");
  // The message goes with the photo's place on the website, once it is uploaded.
  const sent = page.waitForRequest((r) => r.method() === "POST" && !!r.postData()?.includes('"photos":["img/'));
  await page.getByTestId("roadie-send").click();
  await sent;
  await expect(page.getByTestId("roadie-attached-photo")).toHaveCount(0);
  await expect(page.getByTestId("roadie-messages")).toContainText("Put this on the home page");
  await page.reload();
  await expect(page.getByTestId("site-photo-into-roadie.jpg")).toBeVisible();
});

test("photos: the drop box Claude shows sends each photo back through the chat", async ({ page }) => {
  // A static page, not an app route: React hydrating /signin can replace the body after the stand-in below is put in (2026-12-10).
  await page.setContent("<!doctype html><title>chat</title><body></body>");
  // A stand-in for the chat that embeds the box: it answers what the box asks, as an MCP Apps host does.
  await page.evaluate((html) => {
    const w = window as unknown as { calls: { method: string; params: Record<string, unknown> }[] };
    w.calls = [];
    document.body.innerHTML = "";
    const f = document.createElement("iframe");
    f.id = "box"; f.sandbox.add("allow-scripts"); f.style.cssText = "width:400px;height:500px"; f.srcdoc = html;
    window.addEventListener("message", (e) => {
      const m = e.data;
      if (e.source !== f.contentWindow || !m?.method || m.id === undefined) return;
      w.calls.push({ method: m.method, params: m.params });
      const result = m.method === "tools/call" ? { content: [{ type: "text", text: JSON.stringify({ result: { path: "img/porch.jpg" } }) }] } : {};
      f.contentWindow!.postMessage({ jsonrpc: "2.0", id: m.id, result }, "*");
    });
    document.body.appendChild(f);
  }, PHOTO_BOX_HTML);
  const box = page.frameLocator("#box");
  await box.locator("#file").setInputFiles(photo("porch.jpg"));
  await expect(box.locator("#list")).toContainText("porch.jpg: added as img/porch.jpg");
  await box.locator("#tell").click();
  await expect(box.locator("#tell")).toHaveText("Sent");
  const calls = await page.evaluate(() => (window as unknown as { calls: { method: string; params: { name?: string; arguments?: { data: string }; content?: { text: string }[] } }[] }).calls);
  const sent = calls.find((c) => c.method === "tools/call")!;
  expect(sent.params.name).toBe("site.photos.upload");
  expect(sent.params.arguments!.data.length).toBeGreaterThan(100);
  expect(sent.params.arguments!.data.length).toBeLessThan(900_000);
  expect(calls.find((c) => c.method === "ui/message")!.params.content![0].text).toContain("img/porch.jpg");
});
