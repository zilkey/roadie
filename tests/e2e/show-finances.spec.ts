import { test, expect } from "@playwright/test";
import { A } from "./env";

test("Money tab: seeded income, project select and Net; the seeded expense is a Money out line", async ({ page }) => {
  await page.goto("/signin");
  await page.getByTestId("dev-rudy").click();
  await expect(page).toHaveURL(/\/calendar$/);

  // The seeded played show (Creamery Arts Center): only the date cell links.
  await page.goto(A("/shows#played"));
  await page.getByTestId("shows-table-played").getByTestId("shows-row").filter({ hasText: "Creamery Arts Center" }).first().locator("td.date a").click();
  await expect(page).toHaveURL(/\/shows\/[^/?]+/);
  await page.getByTestId("show-tab-finances").click();

  // Money in: admin-only; the seeded show has a received $450 guarantee (an income doc), no starter box
  const income = page.getByTestId("income");
  await expect(income).toBeVisible();
  await expect(income.getByTestId("admin-only")).toBeVisible();
  const guarantee = income.locator('[data-testid^="income-row-"]');
  await expect(guarantee).toHaveCount(1);
  await expect(guarantee).toContainText("Guarantee");
  await expect(guarantee).toContainText("$450.00");
  await expect(guarantee).toContainText("Received");
  await expect(income.getByTestId("money-in-open")).toBeVisible();
  await expect(page.getByTestId("show-project")).toBeVisible();
  await expect(page.getByTestId("paid-out").locator('[data-testid^="payout-row-"]')).toContainText("Hugo");

  // Net: follows the show's project
  await expect(page.getByTestId("net-card")).toBeVisible();
  await page.getByTestId("show-project").selectOption({ label: "Duo" });
  await expect(page.getByTestId("net-card")).toContainText("Net to Duo");

  // Admins have no Expenses card: the seeded expense is a line in Money out, still owed back, and can't be edited here
  await expect(page.getByTestId("expenses")).toHaveCount(0);
  const out = page.getByTestId("paid-out");
  const row = out.locator('[data-testid^="expense-row-"]').filter({ hasText: "Bass strings" }); // the member test below renames it
  await expect(row).toBeVisible();
  await expect(row.locator('[data-testid^="expense-status-"]')).toContainText("owed back");
  await expect(row.locator('[data-testid^="expense-paid-back-"]')).toBeVisible();
  await expect(row.getByTestId("expense-what")).toHaveCount(0);
  await expect(page.getByTestId("net-card")).toBeVisible();
});

test("Money tab: a member edits their own expense in place; the full form opens for the show and returns to it on Save", async ({ page }) => {
  await page.goto("/signin");
  await page.getByTestId("dev-hugo").click();
  await expect(page).toHaveURL(/\/calendar$/);

  await page.goto(A("/shows#played"));
  await page.getByTestId("shows-table-played").getByTestId("shows-row").filter({ hasText: "Creamery Arts Center" }).first().locator("td.date a").click();
  await expect(page).toHaveURL(/\/shows\/[^/?]+/);
  await page.getByTestId("show-tab-finances").click();

  // A member sees the Expenses card only
  await expect(page.getByTestId("expenses")).toBeVisible();
  for (const t of ["show-project", "income", "paid-out", "net-card"]) await expect(page.getByTestId(t)).toHaveCount(0);

  // Hugo's seeded expense, edited in place to fix its amount
  const card = page.getByTestId("expenses");
  await expect(card.getByText(/^Bass strings/)).toBeVisible(); // renamed below, so a retry still finds it
  await page.getByTestId("expenses-edit").click();
  await expect(card.getByTestId("expenses-add-line")).toHaveCount(0);
  const line = page.getByTestId("expense-line-0");
  await line.getByTestId("expense-what").fill("Bass strings, cables and gas");
  await line.getByTestId("expense-amount").fill("60.90");
  await page.getByTestId("expenses-save").click();
  await expect(card.getByText("Bass strings, cables and gas")).toBeVisible();
  await expect(page.getByTestId("expenses-total")).toHaveText("$60.90");

  await card.getByTestId("expenses-full-form").click();
  await expect(page).toHaveURL(/\/money\/expense\?show=/);
  await expect(page.getByTestId("exp-cat")).toHaveValue("Gas"); // from a show, gas is the default
  await page.getByTestId("exp-amount").fill("18");
  await page.getByTestId("expense-what").fill("Parking garage");
  await page.getByTestId("exp-save").click();

  await expect(page).toHaveURL(/\/shows\/[^/?]+\?tab=finances$/);
  await expect(page.getByTestId("expenses").getByTestId("expense-row").filter({ hasText: "Parking garage" })).toBeVisible();
});

async function openShow(page: import("@playwright/test").Page, key: string, tab: "played" | "upcoming", venue: string) {
  await page.goto("/signin");
  await page.getByTestId(key).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await page.goto(A(`/shows#${tab}`));
  await page.getByTestId(`shows-table-${tab}`).getByTestId("shows-row").filter({ hasText: venue }).first().locator("td.date a").click();
  await expect(page).toHaveURL(/\/shows\/[^/?]+/);
  await page.getByTestId("show-tab-finances").click();
}

test("Money tab: Split evenly proposes one row per player without pay, Add payouts creates them; Money in opens its modal", async ({ page }) => {
  await openShow(page, "dev-rudy", "played", "Creamery Arts Center");
  const card = page.getByTestId("paid-out");
  // Other specs run in parallel against this database and may add payouts on this show, so compare row ids, not counts.
  const rowIds = () => card.locator('[data-testid^="payout-row-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!));
  const before = new Set(await rowIds());
  const addedSince = async () => (await rowIds()).filter((id) => !before.has(id));
  // The split math is tests/unit/money.test.ts (splitEvenly); here only the wiring: propose, Cancel adds nothing, Add payouts adds rows.
  await card.getByTestId("split-evenly").click();
  const proposed = card.getByTestId("split-row");
  const n = await proposed.count();
  await expect(proposed.filter({ hasText: "Hugo" })).toHaveCount(0); // Hugo already has pay on this show
  await card.getByTestId("split-cancel").click();
  await expect(card.getByTestId("split-plan")).toHaveCount(0);

  if (n === 0) {
    // Everyone already has pay (an earlier attempt of this test added it): nothing left to propose.
    test.info().annotations.push({ type: "note", description: "no players without pay left to split" });
  } else {
    await card.getByTestId("split-evenly").click();
    await card.getByTestId("split-add").click();
    await expect.poll(async () => (await addedSince()).length).toBeGreaterThanOrEqual(n);
    await expect(card.getByTestId("split-plan")).toHaveCount(0);
  }

  await page.getByTestId("money-in-open").click();
  await expect(page.getByTestId("money-in-modal")).toBeVisible();
});

test("Money tab: an admin opens a Money out line, the amount autosaves, Done closes and the card shows it", async ({ page }) => {
  await page.goto("/signin");
  await page.getByTestId("dev-rudy").click();
  await expect(page).toHaveURL(/\/calendar$/);
  await page.goto(A("/shows#played"));
  await page.getByTestId("shows-table-played").getByTestId("shows-row").filter({ hasText: "Creamery Arts Center" }).first().locator("td.date a").click();
  await page.getByTestId("show-tab-finances").click();

  const out = page.getByTestId("paid-out");
  const row = out.locator('[data-testid^="expense-row-"]').filter({ hasText: "Bass strings" });
  await expect(row).toBeVisible(); // loaded, so the status below is what it really is
  const status = row.locator('[data-testid^="expense-status-"]');
  const modal = page.getByTestId("money-out-modal");
  // A retry meets the line the first attempt already changed and marked paid back: go straight to the read-only check.
  if (!(await status.filter({ hasText: "paid back" }).count())) {
    await row.click();
    await expect(modal.getByTestId("money-out-edit")).toBeVisible();
    await expect(modal.getByTestId("mo-what")).toHaveValue(/^Bass strings/);
    await modal.getByTestId("mo-amount").fill("77.25");
    await modal.getByTestId("mo-what").focus(); // leaving the box saves it
    await expect(modal.getByTestId("save-status")).toHaveAttribute("data-state", "saved");
    await modal.getByTestId("mo-done").click();
    await expect(modal).not.toBeVisible();
    await expect(row).toContainText("$77.25");
    // The Mark paid back button on the line still works without opening the modal
    await row.locator('[data-testid^="expense-paid-back-"]').click();
    await expect(modal).not.toBeVisible();
    await expect(status).toContainText("paid back");
  }
  // A paid-back expense opens read-only
  await row.click();
  await expect(modal.getByTestId("mo-locked")).toContainText("so it can't be changed");
  await expect(modal.getByTestId("mo-amount")).toBeDisabled();
});

test("Money tab: a receipt is a photo; Add a photo uploads it to Drive, the expense keeps it, and its edit view links it", async ({ page }) => {
  const WHAT = `Snacks ${Date.now()}`;
  const VENDOR = `Natural Grocers ${Date.now()}`;
  await page.goto("/signin");
  await page.getByTestId("dev-rudy").click();
  await expect(page).toHaveURL(/\/calendar$/);
  await page.goto(A("/shows#played"));
  await page.getByTestId("shows-table-played").getByTestId("shows-row").filter({ hasText: "Creamery Arts Center" }).first().locator("td.date a").click();
  await page.getByTestId("show-tab-finances").click();

  const out = page.getByTestId("paid-out");
  await out.getByTestId("money-out-open").click();
  const modal = page.getByTestId("money-out-modal");
  await modal.getByTestId("mo-paid").check();
  await modal.getByTestId("mo-kind").selectOption("expense");
  await modal.getByTestId("mo-cat").fill("food");
  await modal.getByTestId("mo-cat-opt-food").click();
  await modal.getByTestId("mo-who-input").fill(VENDOR);
  await modal.getByTestId("mo-who-other").click();
  await modal.getByTestId("mo-amount").fill("23.40");
  await modal.getByTestId("mo-what").fill(WHAT);
  await expect(modal.getByTestId("mo-receipt")).toHaveCount(0); // the Drive link box waits behind "or paste a Drive link"
  await modal.getByTestId("mo-receipt-photo-input").setInputFiles({ name: "IMG_0412.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not really a jpeg") });
  await expect(modal.getByTestId("mo-receipt-link")).toHaveText(new RegExp(`^\\d{4}-\\d{2}-\\d{2} ${VENDOR}\\.jpg ↗$`));
  await expect(modal.getByTestId("mo-receipt-link")).toHaveAttribute("href", /^http/);
  await modal.getByTestId("mo-save").click();
  await expect(modal).toBeHidden();

  await out.locator('[data-testid^="expense-row-"]').filter({ hasText: WHAT }).click();
  await expect(modal.getByTestId("money-out-edit")).toBeVisible();
  await expect(modal.getByTestId("mo-receipt-link")).toHaveAttribute("href", /^http/);
  await expect(modal.getByTestId("mo-receipt")).toHaveValue(/^http/);
});
