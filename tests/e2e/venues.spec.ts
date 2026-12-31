import { test, expect, type Page } from "@playwright/test";
import { A } from "./env";
import { SEED, mmmD } from "./dates";

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}
const STAMP = Date.now();

/** Shows -> the seeded Deep End show -> its venue (a member can; no search, so the duplicate "The Deep End" can't be picked by mistake). */
async function openDeepEndVenueFromShow(page: Page) {
  await page.goto(A("/shows"));
  await page.getByTestId("shows-row").filter({ hasText: "Deep End" }).filter({ hasText: mmmD(SEED.deepEnd) }).first().locator("td.date a").click();
  await page.getByTestId("where-venue").click();
  await expect(page.getByTestId("venue-page")).toBeVisible();
}

/** Booking -> search -> the venue's full record, as an admin of `base`. */
async function openVenue(page: Page, base: (p: string) => string, search: string, exact?: string) {
  await page.goto(base("/booking"));
  await page.getByTestId("booking-seg-venues").click();
  await page.getByTestId("booking-search").fill(search);
  const row = page.getByTestId(/^row-venue-/).filter({ hasText: exact ?? search }).first();
  // a venue with an active pitch opens the pitch from its name; "Venue page" on the pitch page is the place
  await row.getByTestId(/^venue-full-/).click();
  await expect(page.getByTestId(/^(venue|pitch)-page$/)).toBeVisible();
  if (/\/booking\/pitches\//.test(page.url())) await page.getByTestId("venue-tab-details").click(); // a venue's pitch opens the venue's one page on its Pitch tab (#82)
  // The Pitch tab has a Contacts card too: wait for the tab to change, or what a spec opens there goes away with it.
  await expect(page.getByTestId("venue-tab-details")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("venue-page")).toBeVisible();
}

test("a member opens the venue from a show, sees the address but no notes, and fixes the capacity (autosaved, with a shared-for-everyone warning)", async ({ page }) => {
  await signInAs(page, "hugo"); // a member of Nora Quill Band
  await openDeepEndVenueFromShow(page);
  await expect(page.getByTestId("venue-page")).toBeVisible();
  await expect(page.getByTestId("page-title")).toHaveText("Deep End");
  await expect(page.getByTestId("room-address")).toContainText("7 S Broadway");
  // no Booking sub-nav for a member: the page alone, with its way back to Shows as its one crumb
  await expect(page.getByTestId("booking-nav")).toHaveCount(0);
  await expect(page.getByTestId("breadcrumbs-0")).toHaveAttribute("href", /\/shows$/);
  // the band's private notes are not there for a member: no notes form, no contacts, no merge, no archive
  await expect(page.getByTestId("venue-loadin")).toHaveCount(0);
  await expect(page.getByTestId("notes-private")).toHaveCount(0);
  await expect(page.getByTestId("contacts-panel")).toHaveCount(0);
  await expect(page.getByTestId("venue-actions")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Alley door on Broadway");

  // fixing a fact: Edit opens the shared card in place with a warning that every band sees it; it autosaves, Done closes it
  const capacity = String(300 + (STAMP % 100));
  await expect(page.getByTestId("room-capacity")).not.toHaveText(capacity); // (a retry finds the first attempt's number, so no fixed starting value)
  await page.getByTestId("room-edit").click();
  await expect(page.getByTestId("room-card")).toContainText("Every band on Roadie sees these details.");
  await expect(page.getByTestId("room-edit")).toHaveCount(0);
  await page.getByTestId("room-capacity").fill(capacity);
  await expect(page.getByTestId("save-status")).toHaveText(/^Saved/);
  // the room's own phone line (typed any way, shown formatted) and its submission form link
  const line = `30355501${String(STAMP % 100).padStart(2, "0")}`, shown = `(303) 555-01${line.slice(-2)}`, formLink = `https://ogden.example/play-${STAMP}`;
  await page.getByTestId("room-phone").fill(line);
  await page.getByTestId("room-submissionForm").fill(formLink);
  await expect(page.getByTestId("save-status")).toHaveText(/^Saved/);
  await page.getByTestId("room-save").click(); // Done
  await expect(page.getByTestId("room-form")).toHaveCount(0);
  await expect(page.getByTestId("room-capacity")).toHaveText(capacity);
  await expect(page.getByTestId("room-phone")).toHaveText(shown);
  await expect(page.getByTestId("room-submissionForm").getByRole("link")).toHaveAttribute("href", formLink);
  await page.reload();
  await expect(page.getByTestId("room-capacity")).toHaveText(capacity);
  await expect(page.getByTestId("room-phone")).toHaveText(shown);
});

test("merge a duplicate venue into the room to keep: the old page redirects", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  await signInAs(page, "rudy");
  // The duplicate is made here, with a name of its own, so a retry (or a rerun on the same data) has one to merge.
  const dupName = `The Deep End ${STAMP}`;
  await page.goto(A("/booking"));
  await page.getByTestId("booking-add-actions").click();
  await page.getByTestId("add-venue").click();
  await page.getByTestId("new-venue-name").fill(dupName);
  await page.getByTestId("new-venue-city").fill("Denver");
  await page.getByTestId("new-venue-submit").click();
  await expect(page.getByTestId("venue-page")).toBeVisible();
  await expect(page.getByTestId("page-title")).toHaveText(dupName);
  const dupUrl = page.url();
  await page.getByTestId("venue-actions").click();
  await page.getByTestId("venue-menu-merge").click();
  await page.getByTestId("merge-search").fill("deep end");
  await expect(page.getByTestId(/^merge-pick-/).first()).toBeVisible();
  await expect(page.getByTestId("merge-results")).not.toContainText(dupName); // not into itself
  await page.getByTestId(/^merge-pick-/).filter({ hasText: "Deep End" }).filter({ hasNotText: "The Deep End" }).first().click();
  await expect(page.getByTestId("merge-summary")).toContainText(`Every band's shows, pitches and notes at ${dupName} will move to Deep End`);
  await page.getByTestId("merge-confirm").click();
  await expect(page.getByTestId("page-title")).toHaveText("Deep End");
  const keepUrl = page.url();
  expect(keepUrl).not.toBe(dupUrl);
  // the merged venue's old address redirects to the survivor
  await page.goto(dupUrl);
  await expect(page).toHaveURL(keepUrl);
  await page.goto(A("/booking"));
  await page.getByTestId("booking-search").fill(dupName);
  await expect(page.getByTestId(/^row-venue-/)).toHaveCount(0);
});

test("venue contacts: Booking and Day-of chips toggle on tap, no Edit on the card", async ({ page }) => {
  await signInAs(page, "rudy");
  await openVenue(page, A, "heron theatre", "Heron Theatre");
  await expect(page.getByTestId("contacts-edit")).toHaveCount(0);
  const desmond = page.getByTestId("contacts-panel").getByTestId("contact-Desmond Webb");
  const booking = desmond.getByTestId("contact-role-booking"), dayOf = desmond.getByTestId("contact-role-dayOf");
  await expect(booking).toHaveAttribute("aria-pressed", "false");
  await expect(dayOf).toHaveAttribute("aria-pressed", "false");
  await booking.click();
  await expect(booking).toHaveAttribute("aria-pressed", "true");
  await dayOf.click();
  await expect(dayOf).toHaveAttribute("aria-pressed", "true");
  await dayOf.click();
  await expect(dayOf).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(booking).toHaveAttribute("aria-pressed", "true");
  await expect(dayOf).toHaveAttribute("aria-pressed", "false");
  // the same compact grid as a pitch's Contacts: mail and copy icons beside the email, a trash icon at the far right, no Email / Copy email buttons
  await expect(desmond.getByTestId("copy-email")).toHaveText("");
  await expect(desmond.getByTestId("contact-remove-Desmond Webb")).toHaveAccessibleName("Remove Desmond Webb from this venue");
  await expect(page.getByTestId("contacts-panel").getByRole("button", { name: "Copy email" })).toHaveCount(0);
});

test("venue contacts: the plus adds someone already in Contacts or a new person (kept as a draft until Add contact); × takes them off the venue only", async ({ page }) => {
  await signInAs(page, "rudy");
  await openVenue(page, A, "marisol", "Marisol's Other Side");
  const panel = page.getByTestId("contacts-panel");
  const dialog = page.getByTestId("contact-add-dialog");
  // (a retry finds the people the first attempt left on the venue: take them off first)
  const linked = panel.locator('[data-testid^="contact-remove-"]');
  await expect(panel.getByText("No one yet.").or(linked.first())).toBeVisible();
  for (let n = await linked.count(); n > 0; n--) { await linked.first().click(); await expect(linked).toHaveCount(n - 1); }
  await expect(panel).toContainText("No one yet.");

  // Already in Contacts: find Anika by where she works, pick her, Add to venue (Booking is ticked by default)
  await page.getByTestId("contact-add").click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("To Marisol's Other Side");
  await expect(page.getByTestId("contact-add-exist")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("contact-find").fill("rmffest");
  await page.getByTestId(/^contact-hit-/).filter({ hasText: "Anika Shah" }).click();
  await expect(page.getByTestId("contact-add-booking")).toBeChecked();
  await expect(page.getByTestId("contact-add-dayOf")).not.toBeChecked();
  await expect(page.getByTestId("contact-add-submit")).toHaveText("Add to venue");
  await page.getByTestId("contact-add-submit").click();
  await expect(dialog).toBeHidden();
  const anika = panel.getByTestId("contact-Anika Shah");
  await expect(anika.getByTestId("contact-role-booking")).toHaveAttribute("aria-pressed", "true");

  // New person: half-finished, Cancel discards the draft (Undo restores it); a restored draft opens the dialog on the next visit
  const name = `Day Of ${STAMP}`;
  await page.getByTestId("contact-add").click();
  await page.getByTestId("contact-add-new").click();
  await page.getByTestId("contact-form-name").fill(name);
  await expect(page.getByTestId("draft-status")).toHaveText("Draft saved");
  await page.getByTestId("contact-add-cancel").click(); // Cancel discards the draft (with Undo)...
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(panel).toBeVisible();
  await expect(dialog).toBeHidden(); // ...so the dialog does not reopen on load
  await page.getByTestId("contact-add").click();
  await page.getByTestId("contact-add-new").click();
  await expect(page.getByTestId("contact-form-name")).toHaveValue("");
  await page.getByTestId("contact-form-name").fill(name);
  await expect(page.getByTestId("draft-status")).toHaveText("Draft saved");
  await page.getByTestId("contact-add-cancel").click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).click(); // Undo brings the draft back
  await page.reload();
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("contact-add-new")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("contact-form-name")).toHaveValue(name);
  await page.getByTestId("contact-form-emails").fill(`dayof${STAMP}@marisol.example`);
  await page.getByTestId("contact-add-booking").uncheck();
  await page.getByTestId("contact-add-dayOf").check();
  await expect(page.getByTestId("contact-add-submit")).toHaveText("Create contact");
  await page.getByTestId("contact-add-submit").click();
  await expect(dialog).toBeHidden();
  const added = panel.getByTestId(`contact-${name}`);
  await expect(added.getByTestId("contact-role-dayOf")).toHaveAttribute("aria-pressed", "true");
  await expect(added.getByTestId("contact-role-booking")).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(dialog).toBeHidden(); // the draft went with the create
  await expect(added).toBeVisible();

  // × unlinks: the rows go, both people stay in Contacts
  await anika.getByTestId("contact-remove-Anika Shah").click();
  await added.getByTestId(`contact-remove-${name}`).click();
  await expect(panel).toContainText("No one yet.");
  await page.goto(A("/contacts"));
  await page.getByTestId("contacts-search").fill(name);
  await expect(page.getByTestId(/^row-contact-/).filter({ hasText: name })).toHaveCount(1);
});

test("a venue is one page with tabs (#82): Pitch shows the active pitch, or Start a pitch with the past ones; Abandon is in the ⋮ menu", async ({ page }) => {
  await signInAs(page, "rudy");
  await openVenue(page, A, "Pine Hollow Lounge"); // this pitch stays open (the shows spec books Heron Theatre, not this one)
  await expect(page.getByTestId("venue-tab-details")).toHaveAttribute("aria-selected", "true");
  await page.getByTestId("venue-tab-pitch").click();
  await expect(page.getByTestId("pitch-body")).toBeVisible(); // the pitch's own content, under the venue's one header
  await expect(page.getByTestId("pitch-status-card")).toBeVisible();
  await expect(page.getByTestId("booked-it")).toBeVisible();
  await page.getByTestId("venue-actions").click();
  await expect(page.getByTestId("pitch-abandon")).toBeVisible();
  await page.keyboard.press("Escape");

  await openDeepEndVenueFromShow(page);
  await page.getByTestId("venue-tab-pitch").click();
  // its pitch became the show, so the tab leads with the booked show and offers a new pitch
  await expect(page.getByTestId("venue-booked")).toContainText("Start a new pitch");
  await expect(page.getByTestId("venue-past-pitches")).toBeVisible(); // what came before, each opening its own pitch
  await expect(page.getByTestId(/^venue-past-pitch-/).first()).toBeVisible();
});
