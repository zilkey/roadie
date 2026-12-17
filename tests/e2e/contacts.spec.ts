import { test, expect, type Page } from "@playwright/test";
import { A } from "./env";

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

test("Contacts has one home, Booking > Contacts: not in the menu or More, and Booking is lit on its pages", async ({ page }) => {
  await signInAs(page, "rudy");
  await expect(page.getByTestId("tab-contacts")).toHaveCount(0);
  await page.getByTestId("more-toggle").click();
  await expect(page.getByTestId("more-contacts")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("tab-booking").click();
  await page.getByTestId("booking-seg-contacts").click();
  await expect(page).toHaveURL(/\/contacts$/);
  await expect(page.getByTestId("contacts-list")).toBeVisible();
  // Booking is the highlighted section, and Contacts is lit in its sub-nav
  await expect(page.getByTestId("tab-booking")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("booking-seg-contacts")).toHaveAttribute("aria-current", "page");
  await page.getByTestId("booking-seg-venues").click();
  await expect(page).toHaveURL(/\/booking\/venues/);
  await page.getByTestId("booking-seg-contacts").click();
  await expect(page).toHaveURL(/\/contacts$/);
  await expect(page.getByTestId("contacts-list")).toBeVisible();
  // a pasted /contacts link still works and still lights Booking
  await page.goto(A("/contacts"));
  await expect(page.getByTestId("tab-booking")).toHaveAttribute("aria-current", "page");
});

test("the old Booking contact URLs redirect to the new pages", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking/contacts"));
  await expect(page).toHaveURL(/\/artists\/[^/]+\/contacts$/);
  await expect(page.getByTestId("contacts-list")).toBeVisible();
});

test("search and a filter chip narrow the list; a name opens the contact", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/contacts"));
  await expect(page.getByTestId(/^row-contact-/).first()).toBeVisible();
  const all = await page.getByTestId(/^row-contact-/).count();
  expect(all).toBeGreaterThanOrEqual(4);
  await page.getByTestId("contacts-search").fill("wren");
  await expect(page.getByTestId(/^row-contact-/)).toHaveCount(1);
  await expect(page.getByTestId(/^row-contact-/)).toContainText("Wren Ortiz");
  await page.getByTestId("contacts-search").fill("pine hollow"); // a linked place's name
  await expect(page.getByTestId(/^row-contact-/).filter({ hasText: "Rosa Jackson" })).toHaveCount(1);
  await page.getByTestId("contacts-search-clear").click();
  await expect(page.getByTestId(/^row-contact-/)).toHaveCount(all);
  await page.getByTestId("contacts-filter").click();
  await page.getByTestId("contacts-filter-festival").check();
  await expect(page.getByTestId("contacts-filter-festival")).toBeChecked();
  await expect(page.getByTestId(/^row-contact-/).filter({ hasText: "Anika Shah" })).toHaveCount(1);
  expect(await page.getByTestId(/^row-contact-/).count()).toBeLessThan(all);
  await page.getByTestId("contacts-filter-email").check(); // filters combine
  await expect(page.getByTestId(/^row-contact-/).filter({ hasText: "Anika Shah" })).toHaveCount(1);
  await page.getByTestId("contacts-filter-clear-top").click();
  await expect(page.getByTestId(/^row-contact-/)).toHaveCount(all);
  await page.getByTestId("contacts-filter-manager").check(); // Desmond is a "Booking manager"
  await expect(page.getByTestId(/^row-contact-/).filter({ hasText: "Desmond Webb" })).toHaveCount(1);
  await expect(page.getByTestId(/^row-contact-/).filter({ hasText: "Rosa Jackson" })).toHaveCount(0);
  await page.getByTestId("contacts-filter-clear-top").click();
  await page.getByTestId("contacts-filter-agent").check(); // the seed has no booking agents
  await expect(page.getByTestId("contacts-filter-agent")).toBeChecked();
  await expect(page.getByTestId(/^row-contact-/).filter({ hasText: "Desmond Webb" })).toHaveCount(0);
  await page.getByTestId("contacts-filter-clear-top").click();
  await page.getByTestId("contacts-search").fill("desmond");
  await page.getByTestId(/^contact-full-/).click();
  await expect(page.getByTestId("contact-page")).toBeVisible();
});

test("We know in the table marks a contact; the filter finds them; their promoter's Network tab draws the way in", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/contacts"));
  const row = page.getByTestId(/^row-contact-/).filter({ hasText: "Desmond Webb" });
  const box = row.getByTestId(/^we-know-/);
  await expect(box).not.toBeChecked();
  await box.check();
  await expect(box).toBeChecked();
  await page.reload();
  await expect(page.getByTestId(/^row-contact-/).filter({ hasText: "Desmond Webb" }).getByTestId(/^we-know-/)).toBeChecked();
  await page.getByTestId("contacts-filter").click();
  await page.getByTestId("contacts-filter-known").check();
  await expect(page.getByTestId(/^row-contact-/)).toHaveCount(1);
  await expect(page.getByTestId(/^row-contact-/)).toContainText("Desmond Webb");

  // Desmond works for Front Range Presents and at Heron Theatre, which it books.
  await page.getByTestId(/^row-contact-/).getByRole("link", { name: "Front Range Presents" }).click();
  await expect(page.getByTestId("promoter-page")).toBeVisible();
  await page.getByTestId("place-tab-network").click();
  await expect(page).toHaveURL(/\?tab=network$/);
  const map = page.getByTestId("network-diagram");
  await expect(map.getByTestId(/^network-node-contact-/)).toHaveText("Desmond Webb");
  await expect(map.getByTestId(/^network-node-venue-/)).toHaveText("Heron Theatre");
  await expect(page.getByTestId("network-map")).toContainText("1 of 1 rooms reached");
  await expect(page.getByTestId(/^network-direct-/)).toContainText("works for Front Range Presents");
  await expect(page.getByTestId(/^network-venue-/).getByTestId("network-works")).toContainText("works here");

  // unmark, so other specs see Desmond as before
  await page.goto(A("/contacts"));
  await page.getByTestId(/^row-contact-/).filter({ hasText: "Desmond Webb" }).getByTestId(/^we-know-/).uncheck();
  await expect(page.getByTestId(/^row-contact-/).filter({ hasText: "Desmond Webb" }).getByTestId(/^we-know-/)).not.toBeChecked();
});

test("New contact opens a drawer and makes nothing until Save is pressed; Cancel closes it empty", async ({ page }) => {
  await signInAs(page, "rudy");
  const name = `Draft Person ${Date.now()}`;
  await page.goto(A("/contacts"));
  await page.getByTestId("add-contact").click();
  await expect(page.getByTestId("new-contact-name")).toBeFocused();
  await page.getByTestId("new-contact-name").fill(name);
  await page.getByTestId("new-contact").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("new-contact-drawer")).toBeHidden();
  await page.reload();
  await expect(page.getByTestId("contacts-list")).toBeVisible();
  await page.getByTestId("contacts-search").fill(name);
  await expect(page.getByTestId("no-results")).toBeVisible(); // nothing was created
  // Save creates the contact and opens its page
  await page.getByTestId("add-contact").click();
  await page.getByTestId("new-contact-name").fill(name);
  await page.getByTestId("new-contact-submit").click();
  await expect(page.getByTestId("contact-page")).toBeVisible();
  await expect(page.getByTestId("page-title")).toHaveText(name);
  await expect(page.getByTestId("contact-shows")).toContainText("None.");
  await expect(page.getByTestId("contact-money")).toContainText("None.");
});

test("a contact's page lists the shows they are on the deal for", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/contacts"));
  await page.getByTestId("contacts-search").fill("wren");
  await page.getByTestId(/^contact-full-/).click();
  const shows = page.getByTestId("contact-shows");
  await expect(shows).toContainText("Creamery Arts Center");
  await expect(shows).toContainText("On the deal");
  await shows.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/shows\//);
});
