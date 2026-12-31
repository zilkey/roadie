import { test, expect, type Page } from "@playwright/test";
import { A } from "./env";
import { day } from "./dates";
import { newShow } from "./create";

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

test("opening New show and leaving it without a change leaves no draft behind", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/shows/new"));
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  const path = new URL(page.url()).pathname;
  await page.goto(A("/calendar")); // nothing was typed: the draft is dropped on the way out
  await page.waitForTimeout(5000); // it goes a few seconds after leaving
  await page.goto(path);
  await expect(page.getByText(/isn.t here any more/)).toBeVisible();
});

test("a new show is added as a hold, or confirmed", async ({ page }) => {
  await signInAs(page, "rudy");
  await newShow(page, { date: day(300), hold: true });
  await expect(page.getByTestId("page-header")).toContainText(/hold/i);
  await newShow(page, { date: day(301) });
  await expect(page.getByTestId("page-header")).not.toContainText(/hold/i);
});

test("a new song starts at Learning with an empty title (placeholder only)", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/songs/new"));
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  await expect(page.getByTestId("field-title-input")).toHaveValue("");
  await expect(page.getByTestId("field-title-input")).toHaveAttribute("placeholder", "Untitled song");
  await expect(page.getByTestId("song-status-select")).toHaveValue("learning");
});

test("Tab after Load in opens Soundcheck", async ({ page }) => {
  await signInAs(page, "rudy");
  await newShow(page, { date: day(302) });
  await page.getByTestId("where-add-times").click(); // the first time opens on its own
  await expect(page.getByTestId("where-loadIn-input")).toBeFocused();
  await page.getByTestId("where-loadIn-input").fill("17:00");
  await page.getByTestId("where-loadIn-input").press("Tab");
  await expect(page.getByTestId("where-soundcheck-input")).toBeFocused();
});

test("Expand Roadie at tablet width opens the overlay", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto(A("/calendar"));
  await page.getByTestId("roadie-expand").click();
  await expect(page.getByTestId("roadie-panel")).toHaveAttribute("data-width", /^\d+$/);
});

test("How'd it go saves as you type, with no Save button", async ({ page }) => {
  await signInAs(page, "rudy");
  const id = (await newShow(page, { date: day(-3) }));
  await page.goto(A(`/shows/${id}/after`));
  await expect(page.getByTestId("after-page")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await page.getByTestId("rate-show-4").click();
  await expect(page.getByTestId("save-status")).toContainText(/saved/i);
  await page.reload();
  await expect(page.getByTestId("rate-show-4")).toHaveAttribute("aria-pressed", "true");
  // A played, rated show left behind changes what later specs in the shard read: the first Played row, the year in review.
  await page.goto(A(`/shows/${id}`));
  await page.getByTestId("show-menu").click();
  await page.getByTestId("show-archive").click();
  await expect(page).toHaveURL(/\/shows(\?|#|$)/);
});

test("the times fill in by Tab alone, in and back out, and every one saved", async ({ page }) => {
  await signInAs(page, "rudy");
  const id = await newShow(page, { date: day(303) });
  await page.getByTestId("where-add-times").click(); // Load in opens on its own
  const times: [string, string][] = [["loadIn", "16:00"], ["soundcheck", "17:00"], ["doors", "18:30"], ["set", "19:15"]];
  for (const [k, v] of times) {
    const input = page.getByTestId(`where-${k}-input`);
    await expect(input).toBeFocused(); // no Enter, no click: Tab lands straight in the next time's input
    await input.fill(v);
    await input.press("Tab");
  }
  await expect(page.getByTestId("where-length-input")).toBeFocused(); // the set length follows the set
  await page.getByTestId("where-length-input").fill("90m");
  await page.getByTestId("where-length-input").press("Tab");
  await page.goto(A(`/shows/${id}`));
  await expect(page.getByTestId("where-loadIn")).toContainText(/4:00\s?PM/i);
  await expect(page.getByTestId("where-soundcheck")).toContainText(/5:00\s?PM/i);
  await expect(page.getByTestId("where-doors")).toContainText(/6:30\s?PM/i);
  await expect(page.getByTestId("where-set")).toContainText(/7:15\s?PM/i);
  await expect(page.getByTestId("where-length")).toContainText("1h 30m");
  // Shift+Tab goes back the same way.
  await page.getByTestId("where-set").click();
  await page.getByTestId("where-set-input").press("Shift+Tab");
  await expect(page.getByTestId("where-doors-input")).toBeFocused();
  await page.getByTestId("where-doors-input").press("Shift+Tab");
  await expect(page.getByTestId("where-soundcheck-input")).toBeFocused();
});
