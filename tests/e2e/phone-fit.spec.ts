import { test, expect, type Page } from "@playwright/test";
import { A } from "./env";
import { SEED, mmmD } from "./dates";

// #22: on a phone every main page fits the width, the top bar and tab bar don't overlap it, and Ask Roadie is a tab-bar button,
// at 375 and 390px (light only: colour doesn't move anything), and with larger text (a 20px root, as a browser text-size setting gives rem).

async function signIn(page: Page) {
  await page.goto("/signin");
  await page.getByTestId("dev-nora").click();
  await expect(page).toHaveURL(/\/calendar$/);
}

/**
 * The pages to check: Calendar, Money, the shows and songs lists, the seeded Deep End show and the first song, plus the
 * pages with wide tables (Rehearsals, Lineups, Custom fields, a tax worksheet), which scroll inside their own frame.
 */
async function pages(page: Page) {
  await page.goto(A("/shows"));
  const show = await page.getByTestId("shows-row").filter({ hasText: "Deep End" }).filter({ hasText: mmmD(SEED.deepEnd) }).locator("a.dl").first().getAttribute("href");
  await page.goto(A("/songs"));
  const song = await page.locator('a[href*="/songs/"]:not([href$="/new"])').first().getAttribute("href");
  expect(show).toBeTruthy();
  expect(song).toBeTruthy();
  return [A("/calendar"), A("/money"), A("/shows"), show!, A("/songs"), song!, A("/rehearsals"), A("/admin/lineups"), A("/admin/fields"), A("/booking/network")];
}

async function check(page: Page, url: string, label: string) {
  await page.goto(url);
  await expect(page.getByTestId("phonebar")).toBeVisible();
  await expect(page.getByTestId("mtab-roadie")).toBeVisible();
  await expect(page.locator("main h1").first()).toBeAttached();
  const m = await page.evaluate(() => {
    const box = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
    return { scrollW: document.documentElement.scrollWidth, w: window.innerWidth, bar: box("phonebar"), tabs: box("bottom-tabs"), ask: box("mtab-roadie") };
  });
  expect(m.scrollW, `${label}: no sideways scroll`).toBeLessThanOrEqual(m.w);
  expect(m.ask.top, `${label}: Ask sits in the tab bar`).toBeGreaterThanOrEqual(m.tabs.top);
  expect(m.ask.right, `${label}: Ask fits the width`).toBeLessThanOrEqual(m.w);
  return m;
}

for (const width of [375, 390]) {
  test(`phone fit at ${width}px`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 812 });
    await signIn(page);
    const urls = await pages(page);
    for (const url of urls) {
      const m = await check(page, url, url);
      expect(m.bar.height).toBe(48);
      expect(m.tabs.height).toBe(56);
    }
  });
}

test("phone fit at 375px with larger text", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 375, height: 812 });
  // A 20px root is what a 125% browser text size does to rem; sizes in rem grow, the layout still has to fit.
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
    const s = document.createElement("style");
    s.textContent = "html { font-size: 20px }";
    document.head.append(s);
  }));
  await signIn(page);
  const urls = await pages(page);
  for (const url of urls) {
    const m = await check(page, url, `${url} @20px`);
    expect(m.tabs.height, "the tab bar grows with the text").toBe(70);
    expect(await page.evaluate(() => getComputedStyle(document.body).fontSize)).toBe("18.75px");
  }
});

test("on a page with its own menu, the More sheet still has Artist settings and Sign out", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 812 });
  await signIn(page);
  const [, , , show] = await pages(page);
  await page.goto(show);
  await expect(page.getByTestId("account-menu-mobile")).toHaveCount(0); // the page's ⋯ took its place
  await page.getByTestId("mtab-more").click();
  await expect(page.getByTestId("msheet-artist-settings")).toBeVisible();
  await expect(page.getByTestId("msheet-signout")).toBeVisible();
});
