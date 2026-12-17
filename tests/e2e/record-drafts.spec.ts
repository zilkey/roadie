import { test, expect, type Browser } from "@playwright/test";
import { A } from "./env";
import { day } from "./dates";
import { pickWhere } from "./create";

// "New" creates the record at once as a draft and opens its page. A draft has no side effects, shows only to admins, and is
// added with the page's own button or discarded (with an Undo).
async function as(browser: Browser, key: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
  return { page, close: () => ctx.close() };
}

test("a new show is a draft page: Add show waits for a date and a place, drafts stay out of the lists, Discard has an Undo", async ({ browser }) => {
  const { page, close } = await as(browser, "rudy");
  await page.goto(A("/shows"));
  await page.getByTestId("new-show-btn").click();
  await expect(page).toHaveURL(/\/shows\/[^/?]+\?new=1/);
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  await expect(page.getByTestId("show-save")).toBeDisabled();
  await expect(page.getByTestId("draft-note")).toContainText("to add this show");
  const draftUrl = page.url();
  await page.getByTestId("where-date").fill(day(330));
  await expect(page.getByTestId("save-status")).toContainText(/saved/i); // an untouched draft is dropped and never listed; one with something in it is kept

  // not on the Shows list, only under Drafts for an admin
  await page.goto(A("/shows"));
  await expect(page.getByTestId("shows-drafts")).toBeVisible();
  await page.getByTestId("shows-drafts-toggle").click();
  await expect(page.getByTestId("shows-drafts").getByTestId("draft-link").first()).toBeVisible();
  await expect(page.getByTestId("shows-drafts")).toContainText(/created /);

  // a member never sees it
  const hugo = await as(browser, "hugo");
  await hugo.page.goto(A("/shows"));
  await expect(hugo.page.getByTestId("shows-drafts")).toHaveCount(0);
  await hugo.close();

  // fill it: the button turns on, and nothing is on the calendar until it is added
  await page.goto(draftUrl);
  await page.getByTestId("where-date").fill(day(260));
  await pickWhere(page, "Deep End");
  await expect(page.getByTestId("show-save")).toBeEnabled();
  await expect(page.getByTestId("draft-badge")).toBeVisible(); // still a draft after the edits

  // discard, then undo: it comes back
  await page.getByTestId("show-menu").click();
  await page.getByTestId("draft-discard").click();
  await expect(page).toHaveURL(/\/shows$/);
  await page.getByTestId("toast").filter({ hasText: "Draft discarded" }).getByTestId("undo-button").click();
  await page.goto(draftUrl);
  await expect(page.getByTestId("draft-badge")).toBeVisible();

  // add it: no longer a draft, and it is in the list
  await page.getByTestId("show-save").click();
  await expect(page.getByTestId("draft-badge")).toHaveCount(0);
  await expect(page.getByTestId("show-page")).toBeVisible();
  // adding is celebrated (headline, confetti) with the standard toast and its Undo, which turns it back into the draft
  await expect(page.getByTestId("booked-title")).toContainText("You booked Deep End");
  await expect(page.getByTestId("confetti")).toBeAttached();
  await page.getByTestId("toast").filter({ hasText: "You booked Deep End" }).getByTestId("undo-button").click();
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  await expect(page.getByTestId("booked-celebration")).toHaveCount(0);
  await page.getByTestId("show-save").click(); // add it again for the list check below
  await expect(page.getByTestId("draft-badge")).toHaveCount(0);
  const id = draftUrl.split("/shows/")[1].split("?")[0];
  await page.goto(A("/shows"));
  await expect(page.locator(`[data-testid="shows-row"][data-id="${id}"]`)).toBeVisible();
  await close();
});

test("the old /new addresses still work: each makes a draft and lands on its page", async ({ browser }) => {
  const { page, close } = await as(browser, "rudy");
  for (const [path, page_] of [["/shows/new", /\/shows\/[^/?]+/], ["/songs/new", /\/songs\/[^/?]+/], ["/releases/new", /\/releases\/[^/?]+/], ["/tours/new", /\/tours\/[^/?]+/]] as const) {
    await page.goto(A(path));
    await expect(page.getByTestId(/^draft-(badge|bar)$/).first()).toBeVisible();
    await expect(page).toHaveURL(page_);
    await expect(page).not.toHaveURL(/\/new/);
    // leave nothing behind (a show's Discard is in its ⋯ menu)
    await page.getByTestId(path === "/shows/new" ? "show-menu" : `${path.split("/")[1].replace(/s$/, "")}-actions`).click();
    await page.getByTestId("draft-discard").first().click();
  }
  await close();
});
