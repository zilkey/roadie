import { test, expect, type Locator, type Page } from "@playwright/test";
import { A, FIRESTORE } from "./env";

// The venue Events tab (#60). Bluebird Room's seeded calendar is an iCal feed answered from fixtures/calendars (never the network);
// Swallow Hill's is a manual note; two past Bluebird shows are seeded directly (no reader keeps past shows).

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

/** Booking -> search -> the venue's page (through the pitch page when the venue has a pitch), as an admin. */
async function openVenue(page: Page, search: string) {
  await page.goto(A("/booking"));
  await page.getByTestId("booking-seg-venues").click();
  await page.getByTestId("booking-search").fill(search);
  await page.getByTestId(/^row-venue-/).filter({ hasText: search }).first().getByTestId(/^venue-full-/).click();
  await expect(page.getByTestId(/^(venue|pitch)-page$/)).toBeVisible();
  if (/\/booking\/pitches\//.test(page.url())) await page.getByTestId("venue-tab-details").click(); // a venue's pitch opens the venue's one page on its Pitch tab (#82)
  // The Pitch tab has a Contacts card too: wait for the tab to change, or what a spec opens there goes away with it.
  await expect(page.getByTestId("venue-tab-details")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("venue-page")).toBeVisible();
}
const DOCS = `http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents`;
const OWNER = { authorization: "Bearer owner" };
const shows = (page: Page) => page.getByTestId("venue-events-list").locator("tbody tr"); // the Venue calendars table, minus the venue (#82)
/** A show's flag and X (data-take: "notFit" or ""). */
const takeIn = (row: Locator) => row.locator('[data-testid^="venue-event-take-"]');

/** Every show: the list starts on likely opener slots. */
const allShows = (page: Page) => page.getByTestId("venue-events-filter-show").selectOption("all");

test.describe.configure({ mode: "serial" });
let bluebirdUrl = "";

test("an admin refreshes the Bluebird Room's calendar and sees the bills, the opener guess, the posters, and the past shows folded away", async ({ page }) => {
  await signInAs(page, "rudy");
  await openVenue(page, "Bluebird Room");
  bluebirdUrl = A(`/booking/venues/${await page.getByTestId("venue-page").getAttribute("data-record-id")}`); // the venue's own route: a member on its pitch route gets Can you play? (#82)
  await expect(page.getByTestId("venue-tab-details")).toHaveAttribute("aria-selected", "true");
  await page.getByTestId("venue-tab-events").click();
  await expect(page).toHaveURL(/tab=events/);
  await expect(page.getByTestId("venue-calendar-type")).toHaveText("iCal feed");
  // venue-calendars.spec.ts may refresh the same calendar first in another worker of this shard
  await expect(page.getByTestId("venue-calendar-health")).toContainText(/Not refreshed yet|Refreshed/);

  await page.getByTestId("venue-calendar-refresh").click();
  await expect(page.getByTestId("venue-calendar-health")).toContainText("found 3 shows");
  await expect(page.getByTestId("venue-calendar-error")).toHaveCount(0);
  // the default on one venue's tab: every show (Venue calendars' list defaults to likely opener slots)
  await expect(page.getByTestId("venue-events-filter-show")).toHaveValue("all");
  await expect(page.getByTestId("venue-events-filter-show")).not.toHaveAttribute("data-on", "1");
  await expect(page.getByTestId("venue-events-filter-hide")).toBeChecked();
  await expect(page.getByTestId("venue-events-filter-when")).toHaveValue("any");
  await expect(shows(page)).toHaveCount(3);
  await expect(page.getByTestId("venue-events-upcoming")).toContainText("Upcoming shows (3)");
  await page.getByTestId("venue-events-filter-show").selectOption("likely");
  await expect(shows(page)).toHaveCount(1);
  await expect(page.getByTestId("venue-events-upcoming")).toContainText("Upcoming shows (1 of 3)");
  await allShows(page);
  await expect(shows(page)).toHaveCount(3);
  // furthest out first
  await expect(shows(page).getByTestId("venue-event-acts")).toHaveText(["Headline Example Trio", "Lone Example Act", "The Example Band with Sample Support"]);
  // When: 6 months out or more still has them all (2031); the remembered filter survives a reload
  await page.getByTestId("venue-events-filter-when").selectOption("6m");
  await expect(shows(page)).toHaveCount(3);
  await page.reload();
  await expect(page.getByTestId("venue-events-filter-show")).toHaveValue("all");
  await expect(page.getByTestId("venue-events-filter-when")).toHaveValue("6m");
  await page.getByTestId("venue-events-filter-when").selectOption("any");

  // (the opener guess and its badges: tests/unit/venue-events.test.ts, openerChance)
  const withSupport = shows(page).filter({ hasText: "The Example Band" });
  const guests = shows(page).filter({ hasText: "Headline Example Trio" });
  // the room's record: two settled bills (the 2020 shows) are not enough to say
  await expect(page.getByTestId("venue-calendar-openers")).toHaveText("Books openers: not enough shows yet");
  // the poster from the feed, a plain square for the shows without one
  await expect(guests.getByTestId("calendar-show-poster-image")).toHaveAttribute("src", "/icon-192.png");
  await expect(withSupport.getByTestId("calendar-show-poster-noimage")).toBeVisible();

  // past shows: a collapsed card, who played the room
  await expect(page.getByTestId("venue-events-past")).toContainText("Past shows (2)");
  await expect(page.getByTestId(/^venue-event-past-/).first()).toBeHidden();
  await page.getByTestId("venue-events-past-toggle").click();
  await expect(page.getByTestId(/^venue-event-past-/)).toHaveCount(2);
  await expect(page.getByTestId("venue-events-past")).toContainText("The Old Example Band, Former Support");
  await expect(page.getByTestId("venue-events-past")).toContainText("Retired Example Duo");

  // refreshing again changes nothing
  await page.getByTestId("venue-calendar-refresh").click();
  await expect(shows(page)).toHaveCount(3);
});

test("an admin marks a show Not a fit in one click; it's saved, and Hide \"not a fit\" drops it", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(`${bluebirdUrl}?tab=events`);
  await allShows(page);
  await page.getByTestId("venue-events-filter-hide").uncheck();
  const row = shows(page).filter({ hasText: "Lone Example Act" });
  const take = takeIn(row);
  // (a retry finds the take the first attempt left)
  if ((await take.getAttribute("data-take")) === "notFit") await row.getByTestId(/^venue-event-notfit-/).click();
  await expect(take).toHaveAttribute("data-take", "");
  await row.getByTestId(/^venue-event-notfit-/).click(); // one click: the X
  await expect(take).toHaveAttribute("data-take", "notFit");
  await page.reload();
  await expect(takeIn(shows(page).filter({ hasText: "Lone Example Act" }))).toHaveAttribute("data-take", "notFit");
  // only that show got a take
  await expect(takeIn(shows(page).filter({ hasText: "The Example Band" }))).toHaveAttribute("data-take", "");

  // Hide "not a fit" drops it; off brings it back
  await page.getByTestId("venue-events-filter-hide").check();
  await expect(shows(page).filter({ hasText: "Lone Example Act" })).toHaveCount(0);
  await expect(shows(page)).toHaveCount(2);
  await page.getByTestId("venue-events-filter-hide").uncheck();
  await expect(shows(page)).toHaveCount(3);
  // the X again clears it
  await shows(page).filter({ hasText: "Lone Example Act" }).getByTestId(/^venue-event-notfit-/).click();
  await expect(takeIn(shows(page).filter({ hasText: "Lone Example Act" }))).toHaveAttribute("data-take", "");
  await page.getByTestId("venue-events-filter-hide").check();
  await expect(shows(page)).toHaveCount(3);
});

test("the genre filter keeps the shows whose main act plays a picked genre", async ({ page, request }) => {
  await signInAs(page, "rudy");
  await page.goto(`${bluebirdUrl}?tab=events`);
  await allShows(page);
  // give the trio's act a genre (straight into the emulator: an act's About card has no genre field until something's known)
  const href = await shows(page).filter({ hasText: "Headline Example Trio" }).getByTestId(/^act-name-/).first().getAttribute("href");
  const actDoc = `${DOCS}/acts/${href!.split("/").pop()}?updateMask.fieldPaths=genres`;
  const setGenres = (genres?: string[]) => request.patch(actDoc, { headers: OWNER, data: { fields: genres ? { genres: { arrayValue: { values: genres.map((g) => ({ stringValue: g })) } } } : {} } });
  expect((await setGenres(["e2e indie folk"])).ok()).toBeTruthy();
  try {
    await page.getByTestId("venue-events-filter-genre").click();
    await page.getByTestId("venue-events-filter-genre-e2e indie folk").check();
    await expect(page.getByTestId("venue-events-filter-genre")).toHaveText("e2e indie folk");
    await expect(shows(page)).toHaveCount(1);
    await expect(shows(page).getByTestId("venue-event-acts")).toHaveText("Headline Example Trio");
    await expect(page.getByTestId("venue-events-upcoming")).toContainText("Upcoming shows (1 of 3)");
    await page.getByTestId("venue-events-filter-genre-clear").click();
    await expect(shows(page)).toHaveCount(3);
  } finally {
    await setGenres(); // put the act back as it was
  }
});

test("a member sees the shows but cannot set a take or change the source", async ({ page }) => {
  await signInAs(page, "hugo");
  await page.goto(`${bluebirdUrl}?tab=events`);
  await expect(page.getByTestId("venue-events-filter-hide")).toHaveCount(0); // members have no takes to hide by
  await expect(page.getByTestId("venue-events-filter-hide-flagged")).toHaveCount(0); // nor flags
  await allShows(page);
  await expect(shows(page)).toHaveCount(3);
  await expect(shows(page).filter({ hasText: "Headline Example Trio" }).getByTestId("venue-event-chance")).toBeVisible();
  // members see the badge but can't change it
  await expect(page.locator('[data-testid^="opener-slot-"]')).toHaveCount(0);
  await expect(page.getByText("Our take")).toHaveCount(0);
  await expect(page.locator('[data-testid^="venue-event-take-"]')).toHaveCount(0);
  await expect(page.getByTestId("venue-calendar-setup")).toHaveCount(0);
  await expect(page.getByTestId("calendar-setup")).toHaveCount(0);
  // a member can refresh
  await expect(page.getByTestId("venue-calendar-refresh")).toBeVisible();
});

test("a venue whose calendar can't be read shows its note; an admin adds a show it posted on Instagram by hand, and removes it", async ({ page }) => {
  await signInAs(page, "rudy");
  await openVenue(page, "Swallow Hill");
  await page.getByTestId("venue-tab-events").click();
  await expect(page.getByTestId("venue-calendar-manual")).toHaveText("Posts shows on Instagram only");
  await expect(page.getByTestId("venue-calendar-refresh")).toHaveCount(0);
  await expect(page.getByTestId("venue-events-empty")).toContainText("No shows added yet");

  await page.getByTestId("venue-events-new").click();
  await expect(page.getByTestId("venue-event-new")).toBeVisible();
  await expect(page.getByTestId("venue-event-new-add")).toBeDisabled(); // a date and who's playing first
  await page.getByTestId("venue-event-new-date").fill("2031-03-14");
  await page.getByTestId("venue-event-new-start").fill("19:30");
  await page.getByTestId("venue-event-new-title").fill("Handwritten Example Duo");
  await page.getByTestId("venue-event-new-link").fill("https://www.instagram.com/p/example");
  await page.getByTestId("venue-event-new-add").click();
  await expect(page.getByTestId("venue-event-new")).toBeHidden();

  const row = shows(page).filter({ hasText: "Handwritten Example Duo" });
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId("calendar-show-date")).toContainText("7:30 PM");
  await expect(row.locator('[data-testid^="hand-added-"]').first()).toContainText("Added by hand");
  await row.locator('[data-testid^="hand-added-remove-"]').click();
  await expect(shows(page)).toHaveCount(0);
  await expect(page.getByTestId("venue-events-empty")).toBeVisible();
});

test("an admin tries an iCal address in the setup dialog and sees what it would find", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(`${bluebirdUrl}?tab=events`);
  await page.getByTestId("venue-calendar-setup").click();
  await expect(page.getByTestId("calendar-setup")).toBeVisible();
  await page.getByTestId("calendar-type").selectOption("ics");
  await page.getByTestId("calendar-main").fill("https://calendar.example.com/shows.ics");
  await page.getByTestId("calendar-try").click();
  await expect(page.getByTestId("calendar-preview")).toContainText("3 shows found");
  await expect(page.getByTestId("calendar-preview")).toContainText("Sample Support (support)");
  await page.getByTestId("calendar-cancel").click();
  await expect(page.getByTestId("calendar-setup")).toBeHidden();
});
