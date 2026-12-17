import { test, expect, type Browser, type Page } from "@playwright/test";
import { A, openTab } from "./env";
import { backCrumb } from "./crumbs";
async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}
async function as(browser: Browser, key: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInAs(page, key);
  return { page, close: () => ctx.close() };
}

const WHAT = `Drum heads ${Date.now()}`;

test("member adds an expense (receipt from Drive search); admin marks it paid back; member sees Paid back and can no longer edit", async ({ page, browser }) => {
  // Iris, not Hugo: paying a person pays everything owed to them, and the seeded expenses are Hugo's (show-finances edits one).
  const iris = await as(browser, "iris");
  const p = iris.page;
  await openTab(p, "money");
  await p.getByTestId("add-expense-link").click();
  await p.getByTestId("exp-amount").fill("64");
  await p.getByTestId("exp-cat").click();
  await p.getByTestId("exp-cat-opt-gear").click();
  await p.getByTestId("expense-what").fill(WHAT);
  await p.getByTestId("expense-add-receipt").click(); // the receipt hides behind "Add receipt"
  await p.getByTestId("receipt-search").fill("Glass");
  await p.getByTestId("receipt-search-go").click();
  await p.locator('[data-testid^="receipt-hit-"]').first().click();
  await expect(p.getByTestId("expense-receipt")).toHaveValue(/^http/);
  await p.getByTestId("exp-save").click();
  await expect(p).toHaveURL(/\/money$/);
  const mine = p.getByTestId("my-money-table").locator('[data-testid^="my-money-row-"]', { hasText: WHAT });
  await expect(mine).toContainText("$64.00");
  await expect(mine).toContainText("Owed to you");

  await signInAs(page, "rudy");
  await openTab(page, "money");
  await expect(page.locator(".page-actions").getByTestId("add-expense-link")).toHaveCount(0); // admins log a bandmate's expense from Money out
  const owe = page.getByTestId("we-owe");
  const group = owe.locator('[data-testid^="we-owe-user:"]', { hasText: WHAT });
  await expect(group).toContainText(WHAT);
  await payInModal(page, group, "Iris");
  await expect(owe).not.toContainText(WHAT);

  await p.reload();
  const card = p.getByTestId("my-money-table").locator('[data-testid^="my-money-row-"]', { hasText: WHAT });
  await expect(card).toContainText("Paid back");
  await card.click();
  await expect(p.getByTestId("expense-editor")).toHaveCount(0); // paid back: read-only, no editor
  await iris.close();
});


test("Projects tab lists the seeded projects; New project: Cancel discards, a new one opens and deletes", async ({ page }) => {
  // (one default, Close vs delete and the closed-project rules are in tests/emulator/money-commands.test.ts)
  const NAME = `Scratch ${Date.now()}`;
  await signInAs(page, "rudy");
  await openTab(page, "money");
  await page.getByTestId("money-seg-projects").click();
  const table = page.getByTestId("projects-table");
  for (const name of ["General", "Duo", "Wild Hearts LP", "Spring West Tour", "Lighthouse video"]) await expect(table).toContainText(name);
  await expect(table.locator('[data-testid^="project-row-"]', { hasText: "General" }).first()).toContainText("default");

  await page.getByTestId("new-project").click();
  await page.getByTestId("np-name").fill("Discarded");
  await page.getByTestId("np-cancel").click();
  await expect(page.getByTestId("np-name")).toHaveCount(0);
  await expect(table).not.toContainText("Discarded");

  await page.getByTestId("new-project").click();
  await expect(page.getByTestId("np-name")).toHaveValue("");
  await page.getByTestId("np-name").fill(NAME);
  await page.getByTestId("np-add").click();
  await expect(table).toContainText(NAME);
  await table.locator('[data-testid^="project-row-"]', { hasText: NAME }).click();
  await expect(page.getByTestId("project-page")).toBeVisible();
  await page.getByTestId("project-actions").click();
  await page.getByTestId("project-remove").click();
  await expect(page).toHaveURL(/\/money\/projects$/);
  await expect(table).not.toContainText(NAME);
});

test("the Wild Hearts LP project page shows its totals and records", async ({ page }) => {
  await signInAs(page, "rudy");
  await openTab(page, "money");
  await page.getByTestId("money-seg-projects").click();
  await page.getByTestId("projects-table").locator('[data-testid^="project-row-"]', { hasText: "Wild Hearts LP" }).click();
  await expect(page).toHaveURL(/\/money\/projects\/[^/]+$/);
  await expect(page.getByTestId("project-page")).toContainText("Wild Hearts LP");
  // The release's spend (three days tracking, the mix revisions) is paid; the backer pledges arrived, the Bandcamp sale is still owed.
  // The Bandcamp money hasn't arrived: owed on the In tile, and listed under Money in as "Owed to us" (received income is green).
  await expect(page.getByTestId("tile-in")).toContainText("$184.00 owed to us");
  await expect(page.getByTestId("project-by-payer")).toBeVisible();
  await expect(page.getByTestId("project-month-table")).toBeVisible();
  // Money in is a spreadsheet on a wide screen: the Bandcamp sale is a row, its Status "Owed to us".
  await page.getByTestId("project-tab-in").click();
  await expect(page).toHaveURL(/[?&]tab=in\b/);
  const sheetIn = page.getByTestId("money-in-sheet");
  const bandcamp = sheetIn.locator("tbody tr", { hasText: "Bandcamp" });
  await expect(bandcamp.locator("td[data-testid$=-from] a")).toHaveCount(0);
  await expect(bandcamp.locator(".badge")).toHaveText("Owed to us");
  // Sorting: Amount ascending puts the smallest first; again, the largest.
  await sheetIn.getByTestId("col-amount").click();
  const amounts = async () => (await sheetIn.locator("tbody td[data-testid$=-amount]").allInnerTexts()).map((t) => Number(t.replace(/[^0-9.]/g, "")));
  await expect.poll(async () => { const a = await amounts(); return a.length > 1 && a.every((v, i) => i === 0 || a[i - 1] <= v); }).toBe(true);
  await sheetIn.getByTestId("col-amount").click();
  await expect.poll(async () => { const a = await amounts(); return a.every((v, i) => i === 0 || a[i - 1] >= v); }).toBe(true);
  await page.getByTestId("project-tab-out").click();
  const sheetOut = page.getByTestId("money-out-sheet");
  await expect(sheetOut).not.toContainText("Bandcamp");
  await expect(sheetOut.locator("tbody tr", { hasText: "3 days tracking" }).locator("td[data-testid$=-paidBy]")).toContainText("Rudy");
  /** Moves the Bandcamp sale to another project from the open project's Money in sheet. */
  const moveBandcamp = async (to: string) => {
    await page.getByTestId("project-tab-in").click();
    const row = page.getByTestId("money-in-sheet").locator("tbody tr", { hasText: "Bandcamp" });
    await row.locator("td[data-testid$=-project]").dblclick();
    await page.getByTestId("cell-editor-input").fill(to);
    // Enter picks the highlighted option: wait until the filtered list has one, or the key can land before it renders and pick nothing.
    await expect(page.getByTestId("cell-editor-input")).toHaveAttribute("aria-activedescendant", /.+/);
    await page.getByTestId("cell-editor-input").press("Enter");
    await expect(row).toHaveCount(0);
  };
  try {
    // Each line's project edits in its cell; the Bandcamp sale moves to the tour and back.
    await moveBandcamp("Spring West Tour");
    await backCrumb(page).click();
    await expect(page).toHaveURL(/\/money\/projects$/);
    // ...and back, from the tour's page, so the release specs (which run after this file) still find it on the LP.
    await page.getByTestId("projects-table").locator('[data-testid^="project-row-"]', { hasText: "Spring West Tour" }).click();
    await expect(page.getByTestId("project-page")).toContainText("Spring West Tour");
    await moveBandcamp("Wild Hearts LP");
  } finally {
    // Whatever failed above, the Bandcamp sale goes back on the LP: the release specs after this file and a retry both read it there.
    await page.goto(A("/money/projects"));
    await page.getByTestId("projects-table").locator('[data-testid^="project-row-"]', { hasText: "Spring West Tour" }).click();
    await page.getByTestId("project-tab-in").click();
    await expect(page.getByTestId("money-in-sheet")).toBeVisible();
    if (await page.getByTestId("money-in-sheet").locator("tbody tr", { hasText: "Bandcamp" }).count()) await moveBandcamp("Wild Hearts LP");
  }
});

test("a project's Money out tints what we owe, filters to it, and marks a member paid back in the sheet", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/money/projects"));
  await page.getByTestId("projects-table").locator('[data-testid^="project-row-"]', { hasText: "General" }).first().click();
  await page.getByTestId("project-tab-out").click();
  const sheet = page.getByTestId("money-out-sheet");
  const strings = sheet.locator("tbody tr", { hasText: "Bass strings and cables" });
  // Hugo is waiting to be paid back: the row is tinted, We owe names him, Paid back says so.
  await expect(strings).toHaveAttribute("data-tone", "owe");
  await expect(strings.locator("td[data-testid$=-owe]")).toContainText("Hugo");
  await expect(strings.locator("td[data-testid$=-back]")).toContainText("Owed back");
  // Only what we owe: a line that's settled drops out.
  await page.getByTestId("only-owe").click();
  await expect(sheet.locator("tbody tr[data-tone=owe]")).toHaveCount(await sheet.locator("tbody tr").count());
  /** Sets the strings' Paid back cell. */
  const setBack = async (label: string) => {
    await strings.locator("td[data-testid$=-back]").dblclick();
    await page.getByTestId("cell-editor-input").fill(label);
    await page.getByTestId("cell-editor-input").press("Enter");
  };
  try {
    await page.getByTestId("only-owe").click();
    await setBack("Paid back");
    await expect(strings.locator("td[data-testid$=-back]")).toContainText("Rudy");
    await expect(strings).not.toHaveAttribute("data-tone", "owe");
  } finally {
    // Back to owed: the We owe specs after this one pay Hugo for it.
    await setBack("Owed back");
    await expect(strings.locator("td[data-testid$=-back]")).toContainText("Owed back");
  }
});

test("on a phone a project's Money in and Money out are cards, not a sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs(page, "rudy");
  await page.goto(A("/money/projects"));
  await page.getByTestId("projects-table").locator('[data-testid^="project-row-"]', { hasText: "Wild Hearts LP" }).click();
  await page.getByTestId("project-tab-in").click();
  const records = page.getByTestId("project-records");
  await expect(records.locator("[data-testid^=project-record-income-]", { hasText: "Bandcamp" }).locator(".badge")).toHaveText("Owed to us");
  await expect(page.getByTestId("money-in-sheet")).toHaveCount(0);
  await page.getByTestId("project-tab-out").click();
  await expect(records.locator("[data-testid^=project-record-expense-]", { hasText: "3 days tracking" })).toContainText("paid by Rudy");
});

/** Pay one person's group from the We owe card: Money out opens on "We paid"; pick Venmo and save. */
async function payInModal(page: Page, group: import("@playwright/test").Locator, first: string) {
  await group.getByRole("button", { name: `Pay ${first}` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByTestId("mo-method").selectOption("venmo");
  await dialog.getByTestId("mo-save").click();
  await expect(dialog).toHaveCount(0);
}
