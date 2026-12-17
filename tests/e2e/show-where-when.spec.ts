import { test, expect, type Page } from "@playwright/test";
import { A } from "./env";
import { SEED, day, fmtLongYear, mmmD } from "./dates";
import { newShow, pickWhere } from "./create";

// Dates the shows made here sit on: far enough ahead to stay upcoming, apart from the seed and from each other.
const D_FILL = day(200), D_PENCIL = day(214), D_PENCIL2 = day(215), D_MENU = day(228), D_BIT = day(242);

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

/** A fresh show at Deep End with no times (its own date, so other specs are not touched). */
const newShowAt = (page: Page, date: string) => newShow(page, { date });

test("an admin fills in where and when from the empty card", async ({ page }) => {
  await signInAs(page, "rudy");
  await newShowAt(page, D_FILL);
  const card = page.getByTestId("where-when");

  // Empty: venue link with Directions beside it (both just their text), the address under, placeholders, footer
  await expect(card.getByTestId("where-venue")).toHaveText("Deep End");
  await expect(card.getByTestId("where-maps")).toHaveAttribute("href", /google\.com\/maps\/search\/\?api=1&query=/);
  await expect(card.getByTestId("where-maps")).toHaveText("Directions ↗");
  const [venueBox, mapsBox, cardBox] = await Promise.all([card.getByTestId("where-venue").boundingBox(), card.getByTestId("where-maps").boundingBox(), card.boundingBox()]);
  expect(mapsBox!.x).toBeGreaterThan(venueBox!.x + venueBox!.width); // beside the venue, not under it
  expect(mapsBox!.width).toBeLessThan(cardBox!.width / 3); // the link is its text, not the row
  await expect(card.getByTestId("where-preview")).toHaveCount(0); // no times, no calendar
  await expect(card.getByTestId("where-no-times")).toContainText("No times yet.");
  await expect(card.getByTestId("where-no-contact")).toContainText("No day-of contact.");
  await expect(card.getByTestId("where-foot")).toContainText("Not on the band calendar");

  // Add times swaps the box for the grid with Load in already open; Tab moves to the next time, each saves as you leave it
  await card.getByTestId("where-add-times").click();
  await expect(card.getByTestId("where-no-times")).toHaveCount(0);
  await expect(card.getByTestId("where-times-hint")).toContainText("Tab moves to the next time.");
  await expect(card.getByTestId("where-loadIn-input")).toBeFocused();
  await card.getByTestId("where-loadIn-input").fill("17:00");
  await page.keyboard.press("Tab");
  await expect(card.getByTestId("where-loadIn")).toContainText("5:00 pm");
  await expect(card.getByTestId("where-soundcheck-input")).toBeFocused(); // Tab on an empty time opens it, no Enter needed
  await card.getByTestId("where-soundcheck-input").fill("17:45");
  await card.getByTestId("where-soundcheck-input").press("Enter");
  await expect(card.getByTestId("where-soundcheck")).toContainText("5:45 pm");
  await expect(card.getByTestId("where-soundcheck-saved")).toBeVisible();

  // Set: a value, no Save
  await card.getByTestId("where-set").click();
  await card.getByTestId("where-set-input").fill("18:30");
  await card.getByTestId("where-set-input").press("Enter");
  await expect(card.getByTestId("where-set")).toContainText("6:30 pm");

  // Set length: an error instead of saving when it can't be read
  await card.getByTestId("where-length").click();
  await card.getByTestId("where-length-input").fill("a while");
  await card.getByTestId("where-length-input").press("Enter");
  await expect(card.getByTestId("where-length-error")).toHaveText("Couldn't read that. Try 2h, 2:30 or 90m.");
  await expect(card.getByTestId("where-length-input")).toBeVisible();
  await card.getByTestId("where-length-input").fill("2h");
  await card.getByTestId("where-length-input").press("Enter");
  await expect(card.getByTestId("where-length")).toHaveText("2h");
  await expect(card.getByTestId("where-set")).toContainText("6:30 pm – 8:30 pm");
  await expect(card.getByTestId("where-doors")).toHaveText("Add…"); // doors not set

  // The times read top to bottom in the order they happen (empty ones last), labels left and values right
  await expect(card.getByTestId("where-times").locator("[data-testid^=where-row-]")).toHaveCount(5);
  expect(await card.getByTestId("where-times").locator("[data-testid^=where-row-]").evaluateAll((els) => els.map((e) => e.getAttribute("data-testid"))))
    .toEqual(["where-row-loadIn", "where-row-soundcheck", "where-row-set", "where-row-length", "where-row-doors"]);
  // The calendar preview: one block per time, the set running its length
  const preview = card.getByTestId("where-preview");
  await expect(preview.getByTestId("where-preview-loadIn")).toContainText("Load in");
  await expect(preview.getByTestId("where-preview-set")).toContainText("6:30 pm – 8:30 pm");
  const [lb, sb] = await Promise.all([preview.getByTestId("where-preview-loadIn").boundingBox(), preview.getByTestId("where-preview-set").boundingBox()]);
  expect(sb!.y).toBeGreaterThan(lb!.y);
  expect(sb!.height).toBeGreaterThan(lb!.height * 2); // 2h set vs 45 min load-in

  // Day-of contact from the popover: "Someone else…" becomes a day-of contact of the venue
  await card.getByTestId("where-add-contact").click();
  const menu = card.getByTestId("dayof-menu");
  await expect(menu).toBeVisible();
  await menu.getByTestId("dayof-opt-other").check();
  await expect(menu).toContainText("They’re added to Deep End’s contacts as a day-of contact.");
  await menu.getByTestId("dayof-other-name").fill("Taproom Tom");
  await menu.getByTestId("dayof-other-phone").fill("(303) 555-0117");
  await expect(menu.getByTestId("dayof-save")).toHaveText("Add and use");
  await menu.getByTestId("dayof-save").click();
  await expect(menu).toHaveCount(0);
  await expect(card.getByTestId("where-dayof")).toContainText("Taproom Tom · (303) 555-0117");
  await expect(card.getByTestId("where-dayof-call")).toHaveAttribute("href", "tel:3035550117"); // tap to call, as an icon button
  await expect(card.getByTestId("where-public")).toHaveCount(0);

  // The saved contact now heads the venue's day-of contacts; Cancel and Escape change nothing
  await card.getByTestId("where-dayof").click();
  await expect(menu).toContainText("Day-of contacts at Deep End");
  await expect(menu.getByRole("radio", { name: /Taproom Tom/ }).first()).toBeChecked();
  await menu.getByTestId("dayof-opt-none").check();
  await expect(menu.getByTestId("dayof-save")).toHaveText("Clear contact");
  await menu.getByTestId("dayof-cancel").click();
  await expect(menu).toHaveCount(0);
  await card.getByTestId("where-dayof").click();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(card.getByTestId("where-dayof")).toContainText("Taproom Tom");

  // Reload: the times and the contact were written
  await page.reload();
  await expect(card.getByTestId("where-loadIn")).toContainText("5:00 pm");
  await expect(card.getByTestId("where-set")).toContainText("6:30 pm – 8:30 pm");
  await expect(card.getByTestId("where-dayof")).toContainText("Taproom Tom");

  // Add to calendar shows exactly what goes out before anything is sent
  await card.getByTestId("where-calendar-open").click();
  const dlg = page.getByTestId("where-calendar-dialog");
  await expect(dlg.getByTestId("cal-preview-calendar")).toHaveText("Nora Quill Band");
  await expect(dlg.getByTestId("cal-preview-title")).toContainText("at Deep End");
  await expect(dlg.getByTestId("cal-preview-when")).toContainText(`${fmtLongYear(D_FILL)} · 5:00 pm – `);
  await expect(dlg.getByTestId("cal-preview-where")).toContainText("Deep End");
  await expect(dlg.getByTestId("cal-preview-invitees")).toHaveText("Nobody"); // no one is playing yet
  await expect(dlg.getByTestId("cal-preview-notes")).toContainText("Load in 5:00 pm");
  await expect(dlg.getByTestId("cal-preview-notes")).toContainText("Day-of contact: Taproom Tom");
  await dlg.getByTestId("cal-send").click();
  await expect(card.getByTestId("where-calendar")).toContainText("On the band calendar");
  await expect(card.getByTestId("where-calendar-note")).toContainText("Sent to the band calendar");

  // Opening it again says nothing changed; Update is there, and so is Remove
  await card.getByTestId("where-calendar-open").click();
  await expect(dlg.getByTestId("cal-preview-unchanged")).toBeVisible();
  await expect(dlg.getByTestId("cal-send")).toHaveText("Update event");
  await dlg.getByTestId("cal-remove").click();
  await expect(card.getByTestId("where-calendar")).toContainText("Not on the band calendar");

  // None clears the contact; Add contact opens the same popover to pick them again
  await card.getByTestId("where-dayof").click();
  await menu.getByTestId("dayof-opt-none").check();
  await menu.getByTestId("dayof-save").click();
  await expect(card.getByTestId("where-no-contact")).toContainText("No day-of contact.");
  await card.getByTestId("where-add-contact").click();
  await menu.getByRole("radio", { name: /Taproom Tom/ }).first().check();
  await expect(menu.getByTestId("dayof-save")).toHaveText("Use Taproom");
  await menu.getByTestId("dayof-save").click();
  await expect(card.getByTestId("where-dayof")).toContainText("Taproom Tom · (303) 555-0117");
});

test("the pencil changes the venue and date; it autosaves and Done closes it", async ({ page }) => {
  await signInAs(page, "rudy");
  await newShowAt(page, D_PENCIL);
  const card = page.getByTestId("where-when");

  await card.getByTestId("where-when-edit").click();
  await expect(card).toHaveAttribute("data-editing", "1");
  await expect(card.getByTestId("where-when-cancel")).toHaveCount(0);
  await expect(card.getByTestId("where-venue-hint")).toContainText("from the venue record");
  // The times and the day-of contact stay under the form (a new Deep End show may already carry the venue's day-of contact)
  await expect(card.getByTestId("where-no-times")).toBeVisible();
  await expect(card.getByTestId(/^where-(no-contact|dayof-row)$/)).toBeVisible();

  // One Where box for venues, festivals and private events (no separate festival select)
  await expect(card.getByTestId("where-edition")).toHaveCount(0);
  await card.getByTestId("where-pick").click();
  await expect(card.getByTestId("where-option").first()).toBeVisible();
  await expect(card.getByTestId("where-option").and(page.locator('[data-kind="new"]'))).toHaveCount(1);
  await page.keyboard.press("Escape");
  await pickWhere(card, "Washington's");
  await expect(card.getByTestId("error")).toHaveCount(0);
  await card.getByTestId("where-date").fill(D_PENCIL2);
  await expect(card.getByTestId("save-status")).toHaveAttribute("data-state", "saved");
  await card.getByTestId("where-when-done").click();
  await expect(card).not.toHaveAttribute("data-editing", "1");
  await expect(card.getByTestId("where-venue")).toHaveText("Washington's");

  await page.reload();
  await expect(card.getByTestId("where-venue")).toHaveText("Washington's");
  await expect(page.getByTestId("page-title")).toContainText(mmmD(D_PENCIL2));
});

test("a member sees where and when as plain text", async ({ page }) => {
  await signInAs(page, "hugo");
  await page.goto(A("/shows"));
  const id = await page.getByTestId("shows-row").filter({ hasText: "Deep End" }).filter({ hasText: mmmD(SEED.deepEnd) }).first().getAttribute("data-id");
  await page.goto(A(`/shows/${id}`));
  const card = page.getByTestId("where-when");
  await expect(card.getByTestId("where-venue")).toBeVisible();
  await expect(card.getByTestId("where-when-edit")).toHaveCount(0);
  await expect(card.locator("button.val")).toHaveCount(0);
  await expect(card.getByTestId("where-dayof")).toBeVisible(); // the seeded show has one: text and a tel: link, no button
});

test("preview as band member from a show until Exit, and Archive show lives in the show's ⋮ menu", async ({ page }) => {
  await signInAs(page, "rudy");
  await newShowAt(page, D_MENU);
  await expect(page.getByTestId("show-archive")).toHaveCount(0); // tucked in the menu
  await page.getByTestId("show-menu").click();
  await expect(page.getByTestId("show-menu-list")).toBeVisible();
  await expect(page.getByTestId("show-menu-list").getByRole("menuitem")).toHaveText(["Archive show"]); // preview lives in the account menu
  await page.keyboard.press("Escape");
  await page.getByTestId("account-menu").click();
  await page.getByTestId("account-preview-member").click();

  // The member view: banner, no pencils or menu, and it stays on across pages
  await expect(page.getByTestId("preview-banner")).toContainText("Previewing as a band member");
  await expect(page.getByTestId("preview-exit")).toBeInViewport({ ratio: 1 }); // Exit is always reachable
  await expect(page.getByTestId("show-menu")).toHaveCount(0);
  await expect(page.getByTestId("where-when-edit")).toHaveCount(0);
  // The show page was loaded by address, so its trail starts there: Shows › the show
  await expect(page.getByTestId("breadcrumbs-0")).toHaveText("Shows");
  await page.getByTestId("breadcrumbs-0").click();
  await expect(page).toHaveURL(/\/shows$/);
  await expect(page.getByTestId("preview-banner")).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("show-page")).toBeVisible();
  await expect(page.getByTestId("preview-banner")).toBeVisible();
  await page.getByTestId("preview-exit").click();
  await expect(page.getByTestId("preview-banner")).toHaveCount(0);
  await expect(page.getByTestId("where-when-edit")).toBeVisible();

  // Archive happens straight away, with Undo in a toast (no confirm box); Undo brings the show back
  const url = page.url();
  await page.getByTestId("show-menu").click();
  await page.getByTestId("show-archive").click();
  await expect(page).toHaveURL(/\/shows$/);
  const archived = page.getByTestId("toast").filter({ hasText: "Archived" }); // the Undo toast of what just happened: it follows the page change
  await expect(archived).toBeVisible();
  await archived.getByTestId("undo-button").click();
  await expect(page.getByTestId("toast-text").filter({ hasText: /^Undone/ })).toBeVisible();
  await page.goto(url);
  await expect(page.getByTestId("show-page")).toBeVisible();
});

test("the account menu: Preview as band member on any page, Exit preview from the same menu", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/songs"));
  await page.getByTestId("account-menu").click();
  await expect(page.getByTestId("side-admin-mcp")).toBeVisible(); // an admin row
  await page.getByTestId("account-preview-member").click();
  await expect(page.getByTestId("preview-banner")).toContainText("Previewing as a band member");

  // Member view: the admin-only rows are gone, but the menu still offers the way back
  await page.getByTestId("account-menu").click();
  await expect(page.getByTestId("side-admin-mcp")).toHaveCount(0);
  await expect(page.getByTestId("account-preview-member")).toHaveText("Exit preview");
  await page.getByTestId("account-preview-member").click();
  await expect(page.getByTestId("preview-banner")).toHaveCount(0);
  await page.getByTestId("account-menu").click();
  await expect(page.getByTestId("side-admin-mcp")).toBeVisible();
  await expect(page.getByTestId("account-preview-member")).toHaveText("Preview as band member");
});

test("a band member's account menu has no Preview as band member", async ({ page }) => {
  await signInAs(page, "hugo");
  await page.getByTestId("account-menu").click();
  await expect(page.getByTestId("signout")).toBeVisible();
  await expect(page.getByTestId("account-preview-member")).toHaveCount(0);
});

test("a confirmed venue show gets an Add to Bandsintown to-do: Open Bandsintown, Mark as listed", async ({ page }) => {
  await signInAs(page, "rudy");
  await newShowAt(page, D_BIT);
  // The to-do sits on the show's checklists (a new Promotion list here), with the link beside it
  await expect(page.locator(".show-side").getByText("Add to Bandsintown").first()).toBeVisible();
  await expect(page.locator(".show-side [data-testid^=checklist-bandsintown-]").first()).toHaveAttribute("href", /artists\.bandsintown\.com\/artists\/1234567\/events\/new/);

  await page.getByTestId("show-tab-promotion").click();
  await expect(page.getByTestId("bit-state")).toHaveText("Not listed yet");
  await page.getByTestId("bit-mark").click();
  await expect(page.getByTestId("bit-state")).toHaveText("Listed");
  await expect(page.getByTestId("bit-mark")).toHaveCount(0);
});
