import { expect, type Page } from "@playwright/test";
import { A } from "./env";

/**
 * "New" creates the record at once as a draft and opens its page; these walk that: open the page, fill what the draft needs,
 * press the page's own Add button. A draft show needs a date and a place; the date goes in first so the venue's autosave carries both.
 */
export async function newShow(page: Page, o: { date: string; venue?: string; hold?: boolean }): Promise<string> {
  await page.goto(A("/shows/new")); // the old address makes the draft and redirects to it
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  await page.getByTestId("where-date").fill(o.date);
  await pickWhere(page, o.venue ?? "Deep End");
  await expect(page.getByTestId("show-save")).toBeEnabled(); // saved: nothing is missing
  await page.getByTestId(o.hold ? "show-save" : "show-save-confirmed").click(); // "Add as hold" or "Add confirmed"
  await expect(page.getByTestId("draft-badge")).toHaveCount(0);
  await expect(page.getByTestId("show-tab-details")).toBeVisible(); // the full page
  return page.url().split("/shows/")[1].split(/[?#]/)[0];
}

/** The Where box (one picker for venues, festivals and private events): type a few letters, pick the matching row. */
export async function pickWhere(page: Page | import("@playwright/test").Locator, text: string, kind: "venue" | "festival" = "venue") {
  const box = page.getByTestId("where-pick");
  await box.click();
  await box.fill(text.split(" · ")[0]);
  await page.getByTestId("where-option").and(page.locator(`[data-kind="${kind}"]`)).first().click();
}

/** A draft song with a title, added. Returns its id. */
export async function newSong(page: Page, title: string, o: { writing?: boolean } = {}): Promise<string> {
  await page.goto(A(o.writing ? "/songs/new?status=writing" : "/songs/new"));
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  const input = page.getByTestId("field-title-input");
  await input.fill(title);
  await input.press("Enter");
  await expect(page.getByTestId("save-song")).toBeEnabled();
  await page.getByTestId("save-song").click();
  await expect(page.getByTestId("draft-badge")).toHaveCount(0);
  return page.url().split("/songs/")[1].split(/[?#]/)[0];
}

/** A draft release with a title and kind, added. Returns its id. */
export async function newRelease(page: Page, title: string, kind: "album" | "ep" | "single" = "album"): Promise<string> {
  await page.goto(A("/releases/new"));
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  const input = page.getByTestId("field-title-input");
  await input.fill(title);
  await input.press("Enter");
  if (kind !== "album") {
    await page.getByTestId("release-kind").click();
    await page.getByTestId("release-kind-input").selectOption(kind);
    await expect(page.getByTestId("release-kind-input")).toHaveCount(0);
    await expect(page.getByTestId("release-kind-saved")).toBeVisible();
  }
  await expect(page.getByTestId("create-release")).toBeEnabled();
  await page.getByTestId("create-release").click();
  await expect(page.getByTestId("draft-badge")).toHaveCount(0);
  return page.url().split("/releases/")[1].split(/[?#]/)[0];
}

/** Click-to-edit one InlineValue and wait for its Saved tick. */
export async function setInline(page: Page, testid: string, value: string, kind: "text" | "select" = "text") {
  await page.getByTestId(testid).click();
  const input = page.getByTestId(`${testid}-input`);
  if (kind === "select") await input.selectOption({ label: value });
  else { await input.fill(value); await input.press("Enter"); }
  await expect(page.getByTestId(`${testid}-saved`)).toBeVisible();
}

/** A draft tour: name, dates, act (and who is coming), added. Returns its path. */
export async function newTour(page: Page, o: { name: string; start?: string; end?: string; act?: string; coming?: string[] }): Promise<string> {
  await page.goto(A("/tours/new"));
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  await page.getByTestId("tour-title-input").fill(o.name);
  await page.getByTestId("tour-title-input").press("Enter");
  if (o.start) await setInline(page, "tour-start", o.start);
  if (o.end) await setInline(page, "tour-end", o.end);
  if (o.act) await setInline(page, "tour-act", o.act, "select");
  // Only the act's people are going; anyone else is added from "Others in the band" (someone already going needs nothing).
  for (const who of o.coming ?? []) { const add = page.getByTestId(`tour-add-${who}`); if (await add.count()) await add.click(); await expect(page.getByTestId(`tour-coming-${who}`)).toBeChecked(); }
  await expect(page.getByTestId("create-tour")).toBeEnabled();
  await page.getByTestId("create-tour").click();
  await expect(page.getByTestId("draft-badge")).toHaveCount(0);
  return new URL(page.url()).pathname;
}
