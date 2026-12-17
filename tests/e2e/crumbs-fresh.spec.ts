import { test, expect } from "@playwright/test";
import { A } from "./env";

// A page opened from a pasted link or a bookmark isn't a step in the way you came: it starts its own trail (QA pass 2, #30).
test("a deep link opened after wandering elsewhere starts a fresh trail", async ({ page }) => {
  await page.goto("/signin");
  await page.getByTestId("dev-rudy").click();
  await expect(page).toHaveURL(/\/calendar$/);

  // Wander: Shows > a show, so the session holds a trail.
  await page.goto(A("/shows"));
  const show = page.locator("a[href*='/shows/']:not([href$='/new'])").first();
  await expect(show).toBeVisible();
  const showHref = (await show.getAttribute("href"))!;
  await show.click();
  await expect(page.getByTestId("breadcrumbs")).toContainText("Shows");

  // Songs > a song, then a deep link to the show typed into the address bar.
  await page.getByTestId("tab-songs").click();
  await expect(page).toHaveURL(/\/songs$/);
  const song = page.locator("a[href*='/songs/']").first();
  await expect(song).toBeVisible();
  await song.click();
  await expect(page.getByTestId("breadcrumbs")).toContainText("Songs");

  await page.goto(showHref);
  const crumbs = page.getByTestId("breadcrumbs");
  await expect(crumbs).toBeVisible();
  await expect(crumbs).not.toContainText("Songs");
  // The nav follows the page's own section.
  await expect(page.getByTestId("tab-shows")).toHaveAttribute("aria-current", "page");
});
