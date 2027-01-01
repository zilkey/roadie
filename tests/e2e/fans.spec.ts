import { readFile } from "node:fs/promises";
import { test, expect, type Browser, type Page } from "@playwright/test";
import { A } from "./env";
import { fmtLong } from "./dates";

// The seeded artist has Fans on and four fans: Ann (already sent), Bo, Cy, Dee. Each test makes its own fans with unique emails.
// The nav test switches the module off and back on, so this file runs one test at a time.
test.describe.configure({ mode: "serial" });

let n = 0;
const uniq = () => `${Date.now().toString(36)}${n++}`;

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}
async function as(browser: Browser, key: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInAs(page, key);
  return { page, ctx, close: () => ctx.close() };
}
async function openFans(page: Page) {
  await page.goto(A("/fans"));
  await expect(page.getByTestId("page-title")).toHaveText("Fan page");
}
/** The people: the Email list page. The seeded band has no Kit connected, so it is the list Roadie keeps (with Kit: email-list.spec.ts). */
async function openList(page: Page) {
  await page.goto(A("/email-list"));
  await expect(page.getByTestId("page-title")).toHaveText("Email list");
  await expect(page.getByTestId("fan-list")).toBeVisible();
}
/** Start a clean "Add a fan" form (a draft from an earlier test is thrown away). */
async function openAdd(page: Page) {
  await page.getByTestId("fan-add").click();
  await expect(page.getByTestId("fan-add-form")).toBeVisible();
  const startOver = page.getByTestId("draft-start-over");
  if (await startOver.isVisible()) await startOver.click();
}
async function addFan(page: Page, f: { email: string; firstName?: string; city?: string }) {
  await openAdd(page);
  await page.getByTestId("fan-add-email").fill(f.email);
  if (f.firstName) await page.getByTestId("fan-add-first-name").fill(f.firstName);
  if (f.city) await page.getByTestId("fan-add-city").fill(f.city);
  await page.getByTestId("fan-add-submit").click();
  await expect(page.getByTestId("fan-add-form")).toHaveCount(0);
}
const rowOf = (page: Page, email: string) => page.locator(`[data-testid="fan-row"][data-email="${email}"]`);

test("admin sees the totals and counts by city and show on the Fan Page, and the people on the Email list", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/fans?tab=fans"));
  expect(Number(await page.getByTestId("fans-total").textContent())).toBeGreaterThanOrEqual(4);
  await expect(page.getByTestId("fans-by-city")).toContainText("Boulder, CO");
  await expect(page.getByTestId("fans-by-city")).toContainText("No city");
  await expect(page.getByTestId("fans-by-show")).toContainText("Creamery Arts Center");
  await openList(page);
  await expect(rowOf(page, "ann@example.com")).toBeVisible();
  await expect(rowOf(page, "ann@example.com").getByTestId("fan-sent")).not.toHaveText("Not yet");
  await expect(rowOf(page, "bo@example.com").getByTestId("fan-sent")).toHaveText("Not yet");
  await expect(rowOf(page, "dee@example.com").getByTestId("fan-cities")).toHaveText("No city");
});

test("admin adds a fan with Add (Cancel clears the draft), edits the first name in place, and unsubscribes (never deletes) with an Undo toast", async ({ page }) => {
  const email = `paper-${uniq()}@example.com`;
  await signInAs(page, "rudy");
  await openList(page);
  const before = await page.getByTestId("fan-row").count();
  // Cancel clears the draft: nothing comes back after a reload, and the next form is empty.
  await openAdd(page);
  await page.getByTestId("fan-add-email").fill(`never-${uniq()}@example.com`);
  await page.getByTestId("fan-add-cancel").click();
  await expect(page.getByTestId("fan-add-form")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("fan-list")).toBeVisible();
  await expect(page.getByTestId("fan-add-form")).toHaveCount(0);
  await page.getByTestId("fan-add").click();
  await expect(page.getByTestId("fan-add-email")).toHaveValue("");
  await page.getByTestId("fan-add-cancel").click();
  await openAdd(page);
  await page.getByTestId("fan-add-email").fill(email);
  await page.getByTestId("fan-add-city").fill("Salida, CO");
  // typing alone creates nothing
  await page.reload();
  await expect(page.getByTestId("fan-add-form")).toBeVisible(); // the draft brought the form back
  await expect(page.getByTestId("fan-add-email")).toHaveValue(email);
  await expect(rowOf(page, email)).toHaveCount(0);
  await page.getByTestId("fan-add-submit").click();
  await expect(page.getByTestId("fan-add-form")).toHaveCount(0);
  const row = rowOf(page, email);
  await expect(row).toBeVisible();
  await expect(row.getByTestId("fan-cities")).toHaveText("Salida, CO");
  await expect(row).toContainText("Paper");
  await expect(page.getByTestId("fan-row")).toHaveCount(before + 1);
  // autosave the name
  await row.getByTestId("fan-first-name").fill("Pat");
  await expect(row.getByTestId("save-status")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(rowOf(page, email).getByTestId("fan-first-name")).toHaveValue("Pat");

  // Nobody is deleted: the row's ⋯ menu at the far right (named for the person) has Unsubscribe, and there is no Delete anywhere.
  const more = rowOf(page, email).getByTestId("fan-menu");
  await expect(more).toHaveText("");
  await expect(more).toHaveAccessibleName(`Actions for ${email}`);
  await expect(page.getByTestId("fan-delete")).toHaveCount(0);
  const moreX = (await more.boundingBox())!.x;
  for (const td of await rowOf(page, email).locator("td").all()) {
    if (await td.getByTestId("fan-menu").count()) continue;
    const b = await td.boundingBox();
    if (b && b.width > 0) expect(b.x).toBeLessThan(moreX);
  }

  // Unsubscribe is immediate with an Undo toast; Undo brings the row back.
  await more.click();
  await expect(page.getByRole("menuitem", { name: "Delete" })).toHaveCount(0);
  // It asks first (fans are the one exception to undo-instead-of-confirm): Cancel, and Escape, change nothing.
  await page.getByTestId("fan-unsubscribe").click();
  const ask = page.getByTestId("fan-unsub-confirm-dialog");
  await expect(ask).toContainText(`Unsubscribe Pat (${email})?`);
  await expect(ask).toContainText("Kit only lets them back in if they confirm by email");
  await expect(page.getByTestId("fan-unsub-confirm-cancel")).toBeFocused();
  await page.getByTestId("fan-unsub-confirm-cancel").click();
  await expect(rowOf(page, email)).toBeVisible();
  await rowOf(page, email).getByTestId("fan-menu").click();
  await page.getByTestId("fan-unsubscribe").click();
  await page.keyboard.press("Escape");
  await expect(ask).not.toBeVisible();
  await expect(rowOf(page, email)).toBeVisible();
  await expect(page.getByTestId("toast")).toHaveCount(0);
  await rowOf(page, email).getByTestId("fan-menu").click();
  await page.getByTestId("fan-unsubscribe").click();
  await page.getByTestId("fan-unsub-confirm-ok").click();
  await expect(rowOf(page, email)).toHaveCount(0);
  await expect(page.getByTestId("toast-text")).toContainText(`Unsubscribed ${email}`);
  await page.getByTestId("undo-button").click();
  await expect(rowOf(page, email)).toBeVisible();
  await expect(rowOf(page, email).getByTestId("fan-first-name")).toHaveValue("Pat");

  // Unsubscribed again, they are under the Unsubscribed filter: who did it, and Resubscribe, with its own Undo.
  await rowOf(page, email).getByTestId("fan-menu").click();
  await page.getByTestId("fan-unsubscribe").click();
  await page.getByTestId("fan-unsub-confirm-ok").click();
  await expect(rowOf(page, email)).toHaveCount(0);
  await expect(page.getByTestId("fan-filter-unsubscribed")).toContainText("Unsubscribed · 1");
  await page.reload();
  await expect(rowOf(page, email)).toHaveCount(0);
  await page.getByTestId("fan-filter-unsubscribed").click();
  const left = rowOf(page, email);
  await expect(left).toBeVisible();
  await expect(left.getByTestId("fan-sub")).toContainText("Unsubscribed");
  await expect(left.getByTestId("fan-sub")).toContainText("in Roadie by Rudy");
  await left.getByTestId("fan-menu").click();
  await page.getByTestId("fan-resubscribe").click();
  await expect(rowOf(page, email)).toHaveCount(0);
  await expect(page.getByTestId("toast-text")).toContainText(`Resubscribed ${email}`);
  await page.getByTestId("undo-button").click(); // Undo of the resubscribe: unsubscribed again
  await expect(rowOf(page, email)).toBeVisible();
  await rowOf(page, email).getByTestId("fan-menu").click();
  await page.getByTestId("fan-resubscribe").click();
  await expect(rowOf(page, email)).toHaveCount(0);
  await page.getByTestId("fan-filter-subscribed").click();
  await expect(rowOf(page, email)).toBeVisible();
  // Left unsubscribed, so a later spec doesn't count them.
  await rowOf(page, email).getByTestId("fan-menu").click();
  await page.getByTestId("fan-unsubscribe").click();
  await page.getByTestId("fan-unsub-confirm-ok").click();
  await expect(rowOf(page, email)).toHaveCount(0);
});

test("Export new fans: Copy and Download give the CSV; Mark as sent empties it", async ({ browser }) => {
  const email = `export-${uniq()}@example.com`;
  const admin = await as(browser, "rudy");
  const page = admin.page;
  await admin.ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openList(page);
  await addFan(page, { email, firstName: "Expo" });
  await page.getByTestId("fan-export-open").click();
  const csv = page.getByTestId("fan-export-csv");
  await expect(csv).toContainText(`${email},Expo`);
  await expect(csv).toContainText("email_address,first_name");
  await expect(csv).not.toContainText("ann@example.com"); // already sent fans never appear
  const text = (await csv.textContent())!;
  await page.getByTestId("fan-export-copy").click();
  await expect(page.getByTestId("fan-export-copy")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("fan-export-download").click()]);
  expect(download.suggestedFilename()).toBe("new-fans.csv");
  expect(await readFile(await download.path(), "utf8")).toBe(text);
  await page.getByTestId("fan-export-mark").click();
  await expect(page.getByTestId("fan-export-empty")).toBeVisible();
  await page.getByTestId("fan-export-done").click();
  await expect(rowOf(page, email).getByTestId("fan-sent")).not.toHaveText("Not yet");
  await expect(page.getByTestId("fan-export-open")).toHaveText("Export new fans · 0");
  // The nav test and the banner test need some unsent fans again.
  await addFan(page, { email: `after-${uniq()}@example.com` });
  await addFan(page, { email: `after-${uniq()}@example.com` });
  await addFan(page, { email: `after-${uniq()}@example.com` });
  await admin.close();
});

test("member sees counts but no email, and no admin buttons", async ({ browser }) => {
  const hugo = await as(browser, "hugo");
  const page = hugo.page;
  await openFans(page);
  await expect(page.getByTestId("fans-total")).toBeVisible();
  await expect(page.getByTestId("fans-by-city")).toContainText("Boulder, CO");
  await expect(page.getByTestId("fans-by-show")).toContainText("Creamery Arts Center");
  await expect(page.getByTestId("fan-row")).toHaveCount(0);
  await expect(page.getByTestId("fan-add")).toHaveCount(0);
  await expect(page.getByTestId("fan-export-open")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("@example.com");
  await expect(page.locator('[data-testid$="-emailList"]')).toHaveCount(0);
  await page.goto(A("/email-list"));
  await expect(page.getByTestId("email-list")).toContainText("Only the band's admins");
  await expect(page.locator("body")).not.toContainText("@example.com");
  await hugo.close();
});

test("Email list is in the main menu after Booking, with a badge of people not sent yet; it and the Fan Page go when the module is off", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/calendar"));
  const item = page.getByTestId("topbar").getByTestId("tab-emailList");
  await expect(item).toBeVisible();
  await expect(item.getByTestId("nav-email-badge")).toBeVisible(); // Bo, Cy and Dee haven't been sent
  const badge = Number(await item.getByTestId("nav-email-badge").textContent());
  expect(badge).toBeGreaterThanOrEqual(3);

  const setFans = async (on: boolean) => {
    await page.goto(A("/admin/artist"));
    const box = page.getByTestId("feature-fans");
    await expect(box).toBeVisible();
    if ((await box.isChecked()) !== on) {
      await box.setChecked(on);
      await expect(page.getByTestId("save-status").first()).toHaveText(/^Saved/); // a full page load right after would drop the pending save
    }
    await expect(box).toBeChecked({ checked: on });
  };
  await setFans(false);
  try {
    await page.goto(A("/calendar"));
    await expect(page.getByTestId("topbar")).toBeVisible();
    await page.getByTestId("more-toggle").click();
    await expect(page.getByTestId("nav-fans")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(item).toHaveCount(0);
    await page.goto(A("/email-list"));
    await expect(page.getByTestId("email-list-off")).toBeVisible();
    await page.goto(A("/fans?tab=fans"));
    await expect(page.getByTestId("fans-off")).toBeVisible();
  } finally {
    await setFans(true);
  }
  await page.reload();
  await page.goto(A("/calendar"));
  await expect(page.getByTestId("topbar")).toBeVisible();
  // Fans can sit inside the closed More menu, so open it like the start of the test
  const back = page.locator('[data-testid="nav-fans"]:visible');
  if (!(await back.count())) await page.getByTestId("more-toggle").click();
  await expect(back).toBeVisible();
});

test("a show with new fans shows the banner; members see the count, admins the link to the list", async ({ browser }) => {
  const email = `banner-${uniq()}@example.com`;
  const admin = await as(browser, "rudy");
  const page = admin.page;
  await openList(page);
  await openAdd(page);
  await page.getByTestId("fan-add-email").fill(email);
  await page.getByTestId("fan-add-show").selectOption({ label: `Creamery Arts Center · ${fmtLong("2026-10-10")}` });
  await page.getByTestId("fan-add-submit").click();
  await expect(rowOf(page, email)).toBeVisible();

  const openCreamery = async (p: Page) => {
    await p.goto(A("/shows#played"));
    await p.locator('[data-testid="shows-row"]', { hasText: "Creamery Arts Center" }).first().getByRole("link").first().click();
    await expect(p.getByTestId("show-page")).toBeVisible();
  };
  await openCreamery(page);
  const banner = page.getByTestId("show-fans-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("Creamery Arts Center");
  await expect(banner.getByTestId("show-fans-export")).toBeVisible();
  await banner.getByTestId("show-fans-export").click();
  await expect(page.getByTestId("fan-export-dialog")).toBeVisible();
  await expect(page.getByTestId("fan-export-csv")).toContainText(email);

  const hugo = await as(browser, "hugo");
  await openCreamery(hugo.page);
  await expect(hugo.page.getByTestId("show-fans-banner")).toBeVisible();
  await expect(hugo.page.getByTestId("show-fans-export")).toHaveCount(0);
  await hugo.close();
  await admin.close();
});
