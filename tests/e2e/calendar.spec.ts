import { test, expect, type Page } from "@playwright/test";
import { A, openTab } from "./env";
import { SEED, monthOf } from "./dates";

/** The heading the day panel shows (src/components/calendar/DayPanel.tsx). */
const longDay = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

/**
 * Seeded in scripts/seed.ts: a confirmed show and a pitched Bluebird Room pitch date on SEED.conflict (today + 28), the Folks
 * deadline on 2026-12-01, and the Folks pitch's next step ("Check for decision") due 2026-12-15. The two fixed ones stay on the
 * calendar after they pass (deadlines and next steps are not dropped), so they are viewed in their own month.
 */
test("admin sees shows, pitch dates and deadlines, and a day with a show and a pitch date is a conflict", async ({ page }) => {
  await signInAs(page, "rudy");
  await openTab(page, "calendar");
  await expect(page).toHaveURL(/\/calendar/);
  await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();

  await page.goto(A(`/calendar?m=${monthOf(SEED.conflict)}`));
  await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();

  const conflict = page.getByRole("button", { name: SEED.conflict });
  await expect(conflict).toContainText("Marisol's Other Side");
  await expect(conflict).toContainText("Bluebird Room");
  await conflict.click();
  await expect(page.getByRole("heading", { level: 2, name: longDay(SEED.conflict) })).toBeVisible();
  await expect(page.getByTestId("conflict-banner")).toContainText("show + pitch date");

  // The Folks deadline and the pitch's next step are fixed dates in December 2026.
  await page.goto(A("/calendar?m=2026-12"));
  await expect(page.getByRole("button", { name: "2026-12-01" })).toContainText("Folks");
  const dec15 = page.getByRole("button", { name: "2026-12-15" });
  await expect(dec15).toContainText("Next: Rocky Mountain Folks Festival 2027");
  await dec15.click();
  const panel = page.getByTestId("day-panel");
  await expect(panel).toContainText("Next step");
  await expect(panel).toContainText("Check for decision");
  await panel.getByRole("link", { name: /Rocky Mountain Folks Festival 2027/ }).click();
  await expect(page).toHaveURL(/\/booking\/pitches\//);
});

test("the legend's boxes and the All / Confirmed / Possible picks show just what's wanted, and the browser remembers", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A(`/calendar?m=${monthOf(SEED.conflict)}`));
  const day = page.getByRole("button", { name: SEED.conflict });
  const filter = page.getByTestId("calendar-filter");
  await expect(day).toContainText("Marisol's Other Side");
  await expect(day).toContainText("Bluebird Room");
  await expect(filter.getByRole("tab", { name: "All" })).toHaveAttribute("aria-selected", "true");

  // Possible: holds and pitch dates only.
  await filter.getByRole("tab", { name: "Possible" }).click();
  await expect(day).toContainText("Bluebird Room");
  await expect(day).not.toContainText("Marisol's Other Side");
  await expect(page.getByTestId("legend-pitchDate")).toBeChecked();
  await expect(page.getByTestId("legend-confirmed")).not.toBeChecked();
  // The conflict still shows: it is worked out from every item, whatever is ticked.
  await day.click();
  await expect(page.getByTestId("conflict-banner")).toContainText("show + pitch date");

  // Confirmed: confirmed shows and rehearsals only.
  await filter.getByRole("tab", { name: "Confirmed" }).click();
  await expect(day).toContainText("Marisol's Other Side");
  await expect(day).not.toContainText("Bluebird Room");

  // A hand-picked mix selects no quick pick, and survives a reload.
  await page.getByTestId("legend-pitchDate").check();
  await expect(day).toContainText("Bluebird Room");
  await expect(filter.getByRole("tab", { selected: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("legend-pitchDate")).toBeChecked();
  await expect(page.getByTestId("legend-nextStep")).not.toBeChecked();
  await expect(day).toContainText("Bluebird Room");

  await filter.getByRole("tab", { name: "All" }).click();
  await expect(page.getByTestId("legend-nextStep")).toBeChecked();
});

/** Seeded in scripts/seed.ts: Rocky Mountain Folks Festival 2027 runs 2027-08-20 to 2027-08-22 (a fixed future edition). */
test("a festival shows on every day it runs, matching the day panel", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/calendar?m=2027-08"));
  for (const d of ["2027-08-20", "2027-08-21", "2027-08-22"]) {
    await expect(page.getByRole("button", { name: d })).toContainText("Rocky Mountain Folks Festival");
  }
  await expect(page.getByRole("button", { name: "2027-08-23" })).not.toContainText("Rocky Mountain Folks Festival");
  await page.getByRole("button", { name: "2027-08-21" }).click();
  await expect(page.getByTestId("day-panel")).toContainText("Rocky Mountain Folks Festival");
});

test("a member sees the Calendar nav link, and no booking boxes in the legend", async ({ page }) => {
  await signInAs(page, "hugo");
  await expect(page.getByTestId("tab-calendar")).toBeVisible(); // fixed first item: never in More

  await page.goto(A("/calendar"));
  await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
  // Members tick shows, holds and rehearsals only.
  await expect(page.getByTestId("legend-rehearsal")).toBeVisible();
  await expect(page.getByTestId("legend-hold")).toBeVisible();
  await expect(page.getByTestId("legend-pitchDate")).toHaveCount(0);
  await expect(page.getByTestId("legend-deadline")).toHaveCount(0);
});
