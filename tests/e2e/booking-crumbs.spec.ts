import { test, expect, type Page } from "@playwright/test";
import { A } from "./env";

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

/** The sidebar link marked as the page you're on: exactly one, and it looks it (the accent background, not transparent). */
async function expectCurrent(page: Page, testid: string) {
  const nav = page.getByTestId("booking-nav");
  await expect(nav.getByTestId(testid)).toHaveAttribute("aria-current", "page");
  await expect(nav.locator("[aria-current='page']")).toHaveCount(1);
  await expect(nav.getByTestId(testid)).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
}

test("a pitch in a campaign: the sidebar marks the campaign and the crumbs lead back to it from Search Gmail, compose and find", async ({ page }) => {
  const name = `Crumbs ${Date.now()}`;
  let campaignId = "";
  let moved = false;
  const pine = (page: Page) => page.getByTestId("pitch-list").locator("tr", { hasText: "Pine Hollow Lounge" }).locator("[data-testid^='flag-'][data-flagged='1']");
  await signInAs(page, "rudy");
  try {
    await page.goto(A("/booking/campaigns"));
    await expectCurrent(page, "booking-seg-campaigns");
    // The table loads client-side, so the page is hydrated: a click on the server-rendered button before that is lost.
    await expect(page.getByTestId("campaigns-active")).toBeVisible();
    await page.getByTestId("campaign-new").click();
    await page.getByTestId("campaign-new-name").fill(name);
    await page.getByTestId("campaign-new-create").click();
    await expect(page).toHaveURL(/\/booking\/campaigns\/(?!ongoing)[^/?]+$/);
    campaignId = page.url().split("/").pop()!;
    const seg = `booking-seg-campaign-${campaignId}`;
    await expectCurrent(page, seg);

    // Move Pine Hollow's pitch into it (moved back to Ongoing at the end: later specs find it there).
    await page.getByTestId("booking-seg-pitches").click();
    await expectCurrent(page, "booking-seg-pitches");
    await pine(page).click();
    const select = page.getByTestId("pitch-campaign-select");
    await select.selectOption({ label: name });
    moved = true;
    await expect(select.locator("option:checked")).toHaveText(name);
    // The crumbs are the way taken, so go in through the campaign: Booking › the campaign › the pitch
    const open = async () => {
      await page.goto(A("/booking/campaigns/" + campaignId));
      await pine(page).click();
      await expect(page.getByTestId(/^pitch-(page|body)$/)).toBeVisible();
    };
    await open();
    await expect(page.getByTestId("breadcrumbs-0")).toHaveText("Booking");
    await expect(page.getByTestId("breadcrumbs-1")).toHaveText(name);
    await expectCurrent(page, seg);

    // Search Gmail: Booking › the campaign › the pitch › Search Gmail, the campaign still marked
    await page.getByTestId("search-gmail").click();
    await expect(page.getByTestId("gmail-search-page")).toBeVisible();
    await expect(page.getByTestId("gmail-search-page").locator(".page-meta")).toContainText("Looks in rudy@example.com"); // no booking mailbox set: the caller's own
    await expect(page.getByTestId("breadcrumbs-1")).toHaveText(name);
    await expect(page.getByTestId("breadcrumbs-2")).toHaveText("Pine Hollow Lounge");
    await expect(page.getByTestId("breadcrumbs-current")).toHaveText("Search Gmail");
    await expectCurrent(page, seg);
    const query = new URL(page.url()).search;

    // New email on the pitch: the same trail
    await open();
    await page.goto(A(`/booking/email/new${query}`));
    await expect(page.getByTestId("compose-page")).toBeVisible();
    await expect(page.getByTestId("breadcrumbs-1")).toHaveText(name);
    await expect(page.getByTestId("breadcrumbs-2")).toHaveText("Pine Hollow Lounge");
    await expectCurrent(page, seg);

    // Find sent emails for the campaign: Booking › the campaign › Find sent emails
    await page.goto(A("/booking/campaigns/" + campaignId));
    await page.goto(A(`/booking/email/find?campaign=${campaignId}`));
    await expect(page.getByTestId("breadcrumbs-1")).toHaveText(name);
    await expect(page.getByTestId("breadcrumbs-current")).toHaveText("Find sent emails");
    await expectCurrent(page, seg);

    // The campaign crumb goes back to the campaign
    await open();
    await page.goto(A(`/booking/email/search${query}`));
    await page.getByTestId("breadcrumbs-1").click();
    await expect(page).toHaveURL(new RegExp(`/booking/campaigns/${campaignId}$`));
    await expect(page.getByTestId("pitch-list")).toContainText("Pine Hollow Lounge");
  } finally {
    if (campaignId) {
      if (moved) {
        await page.goto(A("/booking/campaigns/" + campaignId));
        await pine(page).click();
        await page.getByTestId("pitch-campaign-select").selectOption({ label: "Ongoing (no campaign)" });
        // The trail is the way taken (Booking › the campaign › the pitch), so it no longer follows the pitch into Ongoing: the select does.
        await expect(page.getByTestId("pitch-campaign-select").locator("option:checked")).toHaveText("Ongoing (no campaign)");
      }
      // and close the campaign: while one is active, a flag asks which campaign (booking.spec flags straight onto Ongoing)
      await page.goto(A("/booking/campaigns/" + campaignId));
      await page.getByTestId("campaign-more-actions").click();
      await page.getByTestId("campaign-close").click();
      await expect(page.getByTestId("campaign-closed")).toBeVisible();
    }
  }
});

test("All campaigns is a plain list to navigate from: no Grid / List toggle, and an old ?view=sheet shows the list", async ({ page }) => {
  await signInAs(page, "rudy");
  for (const q of ["", "?view=sheet"]) {
    await page.goto(A(`/booking/campaigns${q}`));
    await expect(page.getByTestId("campaigns-active")).toBeVisible();
    await expect(page.getByTestId("campaign-row-ongoing")).toBeVisible();
    await expect(page.getByTestId("list-view-grid")).toHaveCount(0);
    await expect(page.getByTestId("list-view-list")).toHaveCount(0);
    await expect(page.getByTestId("campaigns-page").getByRole("grid")).toHaveCount(0);
  }
});
