import { test, expect, type Page } from "@playwright/test";
import { openTab } from "./env";

// The Money page has a New menu with money-out-open and money-in-open, and cards we-owe, recent and owed-to-us; owed income rows
// have a "Received" button. Money out: We owe / We paid, a kind, To (a typeahead over band people, players, contacts and
// typed names), and for We paid who paid (an admin: the band has no account) and when. A "Reimbursable expense" kind logs
// a bandmate's own expense (they paid, the band owes them back) from the same dialog.
async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

const BILL = `Backline rental ${Date.now()}`;
const VENDOR = `Rent-a-Rig ${Date.now()}`;
const PLAY = `playing ${Date.now()}`;
const VENUE = `Pine Hollow ${Date.now()}`;

test("admin logs a bill we owe a vendor; it shows under We owe; Mark paid asks who paid and settles it", async ({ page }) => {
  await signInAs(page, "rudy");
  await openTab(page, "money");
  await page.getByTestId("money-new-actions").click();
  await page.getByTestId("money-out-open").click();
  const modal = page.getByTestId("money-out-modal");
  await expect(modal).toBeVisible();
  await modal.getByTestId("mo-owe").click();
  await modal.getByTestId("mo-kind").selectOption("expense");
  await modal.getByTestId("mo-cat").fill("gear");
  await modal.getByTestId("mo-cat-opt-gear").click();
  // a vendor nobody has named before: keep what was typed
  await modal.getByTestId("mo-who-input").fill(VENDOR);
  await expect(modal.getByTestId("mo-who-input")).toHaveValue(VENDOR);
  await modal.getByTestId("mo-amount").fill("42");
  await modal.getByTestId("mo-what").fill(BILL);
  await expect(modal.getByTestId("mo-payer")).toHaveCount(0); // nobody has paid it
  await modal.getByTestId("mo-save").click();
  await expect(modal).toBeHidden();
  const owe = page.getByTestId("we-owe");
  const group = owe.locator('[data-testid^="we-owe-name:"]', { hasText: VENDOR });
  await expect(group).toContainText("$42.00");
  await expect(group).toContainText(BILL);

  await group.locator('[data-testid^="mark-paid-bill-"]').click();
  const dialog = page.getByTestId("money-out-modal");
  await expect(dialog.getByTestId("mark-paid-form")).toBeVisible();
  await expect(dialog.getByTestId("mp-payer")).toHaveValue(/./); // the signed-in admin, unless changed
  await dialog.getByTestId("mp-payer").selectOption({ label: "Nora" });
  await expect(dialog.getByTestId("mp-sentence")).toContainText(`Nora paid ${VENDOR} $42.00`);
  await dialog.getByTestId("mp-save").click();
  await expect(dialog).toBeHidden();
  await expect(owe).not.toContainText(VENDOR);
  const row = page.getByTestId("recent").locator("tr", { hasText: BILL });
  await expect(row).toContainText("paid by Nora");
  await expect(row).toContainText("Paid");
});

test("admin logs 'we paid Hugo $100 for playing' by Venmo from Rudy's account; it shows in Recently with the payer", async ({ page }) => {
  await signInAs(page, "rudy");
  await openTab(page, "money");
  await page.getByTestId("money-new-actions").click();
  await page.getByTestId("money-out-open").click();
  const modal = page.getByTestId("money-out-modal");
  await modal.getByTestId("mo-paid").click();
  await modal.getByTestId("mo-kind").selectOption("pay");
  await modal.getByTestId("mo-who-input").fill("Hug");
  await modal.getByTestId("mo-who-list").getByRole("option", { name: /Hugo/ }).click();
  await expect(modal.getByTestId("mo-who-input")).toHaveValue("Hugo");
  await modal.getByTestId("mo-amount").fill("100");
  await modal.getByTestId("mo-what").fill(PLAY);
  await expect(modal.getByTestId("mo-payer")).toHaveValue(/./); // defaults to the signed-in admin
  await expect(modal.getByTestId("mo-save")).toBeDisabled(); // How is required for a payout
  await modal.getByTestId("mo-method").selectOption("venmo");
  await modal.getByTestId("mo-save").click();
  await expect(modal).toBeHidden();
  const row = page.getByTestId("recent").locator("tr", { hasText: PLAY });
  await expect(row).toContainText("Hugo");
  await expect(row).toContainText("$100.00");
  await expect(row).toContainText("paid by Rudy");
});

test("a paid purchase names the vendor and the payer; 'the band owes them back' puts it under We owe", async ({ page }) => {
  const WHAT = `Cables ${Date.now()}`;
  await signInAs(page, "rudy");
  await openTab(page, "money");
  await page.getByTestId("money-new-actions").click();
  await page.getByTestId("money-out-open").click();
  const modal = page.getByTestId("money-out-modal");
  await modal.getByTestId("mo-paid").click();
  await modal.getByTestId("mo-kind").selectOption("expense");
  await modal.getByTestId("mo-cat").fill("gear");
  await modal.getByTestId("mo-cat-opt-gear").click();
  await modal.getByTestId("mo-who-input").fill("Guitar Center");
  await modal.getByTestId("mo-amount").fill("18");
  await modal.getByTestId("mo-what").fill(WHAT);
  await modal.getByTestId("mo-payer").selectOption({ label: "Nora" });
  await expect(modal.getByTestId("mo-method")).toHaveCount(0); // an expense records who and when, not how
  await modal.getByTestId("mo-payback").check();
  await modal.getByTestId("mo-save").click();
  await expect(modal).toBeHidden();
  const row = page.getByTestId("recent").locator("tr", { hasText: WHAT });
  await expect(row).toContainText("Guitar Center");
  await expect(row).toContainText("paid by Nora");
  await expect(row).toContainText("Nora is owed back");
  await expect(page.getByTestId("we-owe").locator('[data-testid^="we-owe-user:"]', { hasText: WHAT })).toContainText("Nora");
});

test("Cancel discards: the modal reopens empty", async ({ page }) => {
  await signInAs(page, "rudy");
  await openTab(page, "money");
  await page.getByTestId("money-new-actions").click();
  await page.getByTestId("money-out-open").click();
  await page.getByTestId("mo-amount").fill("5");
  await page.getByTestId("mo-cancel").click();
  await expect(page.getByTestId("money-out-modal")).toBeHidden();
  await page.getByTestId("money-new-actions").click();
  await page.getByTestId("money-out-open").click();
  await expect(page.getByTestId("mo-amount")).toHaveValue("");
});

test("admin logs income owed to us, then marks it received", async ({ page }) => {
  await signInAs(page, "rudy");
  await openTab(page, "money");
  await page.getByTestId("money-new-actions").click();
  await page.getByTestId("money-in-open").click();
  const modal = page.getByTestId("money-in-modal");
  await expect(modal).toBeVisible();
  await modal.getByTestId("mi-owed").click();
  await expect(modal.getByTestId("mi-owed")).toHaveAttribute("aria-pressed", "true");
  await expect(modal.getByTestId("mi-saves")).toHaveCount(0); // no preview line: the fields say it
  await modal.getByTestId("mi-cat").selectOption("guarantee");
  await modal.getByTestId("mi-from").fill(VENUE);
  await modal.getByTestId("mi-amount").fill("400");
  await modal.getByTestId("mi-save").click();
  await expect(modal).toBeHidden();
  // Money that is only owed is recorded quietly (Saved, with Undo): no confetti until it is marked received.
  await expect(page.getByTestId("toast").filter({ hasText: "Saved" }).getByTestId("undo-button")).toBeVisible();
  await expect(page.getByTestId("toast-text").filter({ hasText: "Marked received" })).toHaveCount(0);
  await expect(page.getByTestId("confetti")).toHaveCount(0);
  const owed = page.getByTestId("owed-to-us");
  const row = owed.locator('[data-testid^="owed-income-"]', { hasText: VENUE });
  await expect(row).toContainText("$400.00");
  await row.locator('[data-testid^="owed-received-"]').click();
  await expect(owed).not.toContainText(VENUE);
  // Marked received is the standard toast with Undo, plus click-through confetti (nothing covers the totals); Undo puts it back under Owed.
  const toast = page.getByTestId("toast").filter({ hasText: "Marked received" });
  await expect(toast).toBeVisible();
  await expect(page.getByTestId("confetti")).toBeAttached();
  await toast.getByTestId("undo-button").click();
  await expect(owed.locator('[data-testid^="owed-income-"]', { hasText: VENUE })).toContainText("$400.00");
});

test("a name typed in To counts without clicking 'Use …': the sentence follows, Save is on, and a hint names what's missing", async ({ page }) => {
  await signInAs(page, "rudy");
  await openTab(page, "money");
  await page.getByTestId("money-new-actions").click();
  await page.getByTestId("money-out-open").click();
  const modal = page.getByTestId("money-out-modal");
  await modal.getByTestId("mo-owe").click();
  await modal.getByTestId("mo-kind").selectOption("expense");
  await expect(modal.getByTestId("mo-save")).toBeDisabled();
  await expect(modal.getByTestId("mo-needs")).toContainText("who it went to");
  const who = `Typed Vendor ${Date.now()}`;
  await modal.getByTestId("mo-who-input").fill(who);
  // not picked from the list: the typed name is already the To
  // the first click after typing lands on the field it aims at, not on the suggestions
  await modal.getByTestId("mo-amount").click();
  await expect(modal.getByTestId("mo-who-list")).toBeHidden();
  await expect(modal.getByTestId("mo-amount")).toBeFocused();
  await modal.getByTestId("mo-amount").fill("12");
  await modal.getByTestId("mo-what").fill("Typed thing");
  await expect(modal.getByTestId("mo-needs")).toHaveCount(0);
  await modal.getByTestId("mo-save").click();
  await expect(modal).toBeHidden();
  await expect(page.getByTestId("we-owe")).toContainText(who);
});
