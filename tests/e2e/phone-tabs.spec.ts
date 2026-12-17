import { test, expect } from "@playwright/test";
import { A } from "./env";

// QA pass 2, #29: the phone tab bar says where you are. One tab is active (accent label); every other tab, Ask and More included, shares one muted ink.
test.use({ viewport: { width: 390, height: 844 } });

test("the active phone tab looks active and the others share one ink", async ({ page }) => {
  await page.goto("/signin");
  await page.getByTestId("dev-rudy").click();
  await expect(page).toHaveURL(/\/calendar$/);
  const ink = (id: string) => page.getByTestId(id).evaluate((el) => getComputedStyle(el).color);
  for (const [path, active] of [["/shows", "mtab-shows"], ["/booking/venues", "mtab-booking"]] as const) {
    await page.goto(A(path));
    const tab = page.getByTestId(active);
    await expect(tab).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("bottom-tabs").locator("[aria-current='page']")).toHaveCount(1);
    const on = await ink(active);
    const others = await Promise.all(["mtab-calendar", "mtab-roadie", "mtab-more", ...["mtab-shows", "mtab-booking"].filter((t) => t !== active)].map(ink));
    expect(new Set(others).size, "every inactive tab has one ink").toBe(1);
    expect(on).not.toBe(others[0]);
  }
  // A show page lights Shows, not More.
  await page.goto(A("/shows"));
  await page.locator("a[href*='/shows/']:not([href$='/new'])").first().click();
  await expect(page.getByTestId("mtab-shows")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("mtab-more")).not.toHaveAttribute("aria-current", "page");
});
