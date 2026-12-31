import { test, expect, type Page } from "@playwright/test";
import { A, GMAIL } from "./env";

// Acts (#77): bands seen on venue calendars. Refreshing Bluebird Room's seeded iCal feed (fixtures/calendars) links its bills to shared
// acts (src/server/events/acts.ts), so the spec starts there; the later tests open the acts it created.

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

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

/** The Acts tab pages by 2 in e2e (NEXT_PUBLIC_ACTS_PAGE): "Load more" until every listed act is on the page. */
async function loadAll(page: Page) {
  for (let i = 0; i < 50 && (await page.getByTestId("acts-more").count()); i++) await page.getByTestId("acts-more").click();
  await expect(page.getByTestId("acts-more")).toHaveCount(0);
}

test.describe.configure({ mode: "serial" });
const href: Record<string, string> = {};

/** The act page path behind a name in the venue's upcoming shows. */
async function actPath(page: Page, name: string) {
  const link = page.getByTestId("venue-events-list").getByTestId(/^act-name-/).filter({ hasText: name }).first();
  return (await link.getAttribute("href"))!;
}

test("the venue's Events tab lists who opens here, and each name opens the act's page", async ({ page }) => {
  await signInAs(page, "rudy");
  await openVenue(page, "Bluebird Room");
  await page.getByTestId("venue-tab-events").click();
  await page.getByTestId("venue-calendar-refresh").click();
  await expect(page.getByTestId("venue-calendar-health")).toContainText("found 3 shows");
  await page.getByTestId("venue-events-filter-show").selectOption("all"); // every show, not only likely opener slots

  const openers = page.getByTestId("venue-openers");
  await expect(openers).toBeVisible();
  await expect(openers).toContainText("Who opens here");
  await expect(openers).toContainText("Sample Support");
  await expect(openers).not.toContainText("Lone Example Act"); // headliners aren't openers
  const row = page.getByTestId(/^venue-opener-/).filter({ hasText: "Sample Support" });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("1 show");

  href.support = await actPath(page, "Sample Support");
  href.headliner = await actPath(page, "The Example Band");
  href.lone = await actPath(page, "Lone Example Act");
  await row.getByTestId(/^act-name-/).click();
  await expect(page.getByTestId("act-page")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${href.support}$`));
  await expect(page.getByTestId("act-page")).toContainText("Sample Support");
});

test("an act's page lists where they've played, and the shortlist, relationship and note stick", async ({ page }) => {
  await signInAs(page, "rudy");

  // the opener: one show, Opening, with the headliner named
  await page.goto(href.support);
  await expect(page.getByTestId("act-page")).toBeVisible();
  const played = page.getByTestId(/^act-played-/);
  await expect(played).toHaveCount(1);
  await expect(played).toContainText("Bluebird Room");
  await expect(played).toContainText("with The Example Band");
  await expect(played).toContainText("Opening");
  await expect(played.getByTestId(/^played-link-/)).toHaveAttribute("href", "https://tickets.example.com/shows/example-band");
  // the headliner: the same show, Headlining
  await page.goto(href.headliner);
  await expect(page.getByTestId(/^act-played-/)).toContainText("Headlining");

  // About starts empty, with Look up not ready yet
  await page.goto(href.support);
  await expect(page.getByTestId("act-about-empty")).toBeVisible();
  await expect(page.getByTestId("act-lookup")).toBeEnabled();

  // shortlist toggles and survives a reload
  const star = page.getByTestId("act-shortlist");
  if ((await star.getAttribute("aria-pressed")) === "true") await star.click(); // a retry starts from the earlier attempt's data
  await expect(star).toHaveText("Watch");
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await star.click();
  await expect(star).toHaveText("Watching");
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.getByTestId("act-shortlist")).toHaveText("Watching");

  // relationship: pick shows its hint, tapping again clears it
  const hint = page.getByTestId("act-rel-hint");
  await expect(hint).toHaveText("Pick one, or leave it blank.");
  await page.getByTestId("act-rel-openFor").click();
  await expect(page.getByTestId("act-rel-openFor")).toHaveAttribute("aria-pressed", "true");
  await expect(hint).toHaveText("Bigger than us: pitch them for an opening slot.");
  await page.getByTestId("act-rel-cobill").click();
  await expect(hint).toHaveText("About our size: we open for them, they open for us.");
  await expect(page.getByTestId("act-rel-openFor")).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("act-rel-cobill").click();
  await expect(page.getByTestId("act-rel-cobill")).toHaveAttribute("aria-pressed", "false");
  await expect(hint).toHaveText("Pick one, or leave it blank.");

  // the note saves
  await page.getByTestId("act-note").click();
  await page.getByTestId("act-note-input").fill("Great harmonies. Ask about a swap in spring.");
  await page.getByTestId("act-note-input").press("Tab"); // blur commits
  await expect(page.getByTestId("act-note")).toHaveText("Great harmonies. Ask about a swap in spring.");
  await page.reload();
  await expect(page.getByTestId("act-note")).toHaveText("Great harmonies. Ask about a swap in spring.");
  await expect(page.getByTestId("act-contacts")).toBeVisible();
  await expect(page.getByTestId("contact-add")).toBeVisible();
});

test("a venue's Network tab lists an act we know that's booked to play there", async ({ page }) => {
  await signInAs(page, "rudy");
  const sup = href.support.split("/").pop()!;
  await page.goto(href.support);
  await page.getByTestId("we-know").click();
  await expect(page.getByTestId("we-know")).toHaveAttribute("data-on", "1");

  await openVenue(page, "Bluebird Room");
  await page.getByTestId("venue-tab-network").click();
  await expect(page).toHaveURL(/\?tab=network$/);
  const booked = page.getByTestId("network-booked");
  await expect(booked).toContainText("Booked to play here (1)");
  const row = booked.getByTestId(`network-act-${sup}`);
  await expect(row).toContainText("Sample Support");
  await expect(row).toContainText("(we know the band)");
  await expect(row).toContainText("plays here");
  await expect(row).toContainText("(support)");
  await expect(page.getByTestId("network-played")).toContainText("Played here (0)");

  // unmark, so the later tests see the act as before
  await page.goto(href.support);
  await page.getByTestId("we-know").click();
  await expect(page.getByTestId("we-know")).toHaveAttribute("data-on", "0");
});

test("the Acts tab's We know box marks an act, and the We know them filter lists it", async ({ page }) => {
  await signInAs(page, "rudy");
  const sup = href.support.split("/").pop()!;
  await page.goto(A("/booking/acts?show=all"));
  await page.getByTestId("acts-q").fill("Sample Support");
  const box = page.getByTestId(`we-know-${sup}`);
  await expect(box).not.toBeChecked();
  await box.check();
  await expect(box).toBeChecked();
  await page.getByTestId("acts-q").fill("");
  await page.getByTestId("acts-filter").selectOption("known");
  await expect(page.getByTestId(/^act-row-/)).toHaveCount(1);
  await expect(page.getByTestId(`act-row-${sup}`)).toBeVisible();
  await page.goto(href.support); // the act's page shows the same flag
  await expect(page.getByTestId("we-know")).toHaveAttribute("data-on", "1");

  await page.goto(A("/booking/acts?show=known"));
  await page.getByTestId(`we-know-${sup}`).uncheck();
  await expect(page.getByTestId("acts-empty")).toContainText("No acts marked yet");
});

test("the Acts tab shows the shortlist, all acts, a search, and hides an act that isn't a fit until it's searched for", async ({ page }) => {
  await signInAs(page, "rudy");
  const id = (p: string) => p.split("/").pop()!;
  const sup = id(href.support), head = id(href.headliner), lone = id(href.lone);

  await page.goto(A("/booking/acts"));
  await expect(page.getByTestId("acts-tab")).toBeVisible();
  await expect(page.getByTestId("acts-filter")).toHaveValue("shortlist");
  await expect(page.getByTestId(`act-row-${sup}`)).toBeVisible();
  await expect(page.getByTestId(`act-row-${head}`)).toHaveCount(0);
  await expect(page.getByTestId(`act-seen-${sup}`)).toContainText("Bluebird Room (opening)");

  // All acts is more than a page: 2 rows, then "Load more (N left)" until they're all there
  await page.getByTestId("acts-filter").selectOption("all");
  await expect(page.getByTestId(/^act-row-/)).toHaveCount(2);
  await expect(page.getByTestId("acts-more")).toContainText(/Load more \(\d+ left\)/);
  await page.getByTestId("acts-more").click();
  await expect.poll(() => page.getByTestId(/^act-row-/).count()).toBeGreaterThan(2);
  await loadAll(page);
  await expect(page.getByTestId(`act-row-${sup}`)).toBeVisible();
  await expect(page.getByTestId(`act-row-${head}`)).toBeVisible();
  await expect(page.getByTestId(`act-row-${lone}`)).toBeVisible();
  // Back from an act's page comes back to the list as it was: the filter (in the URL), every page open and the scroll
  const rowsOpen = await page.getByTestId(/^act-row-/).count();
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const y = await page.evaluate(() => window.scrollY);
  expect(y).toBeGreaterThan(100);
  await page.getByTestId(/^act-row-/).last().getByTestId(/^act-link-/).click();
  await expect(page.getByTestId("act-page")).toBeVisible();
  await page.getByTestId("breadcrumbs-1").click();
  await expect(page).toHaveURL(/\/booking\/acts\?show=all$/);
  await expect(page.getByTestId(/^act-row-/)).toHaveCount(rowsOpen);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
  await page.setViewportSize({ width: 1280, height: 900 });
  // a new filter starts back at the first page; the search looks through every act, not just the page
  await page.getByTestId("acts-filter").selectOption("opened");
  await page.getByTestId("acts-filter").selectOption("all");
  await expect(page.getByTestId(/^act-row-/)).toHaveCount(2);

  // the star on a row shortlists it
  await page.getByTestId(`act-star-${head}`).click();
  await expect(page.getByTestId(`act-star-${head}`)).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("acts-filter").selectOption("shortlist");
  await expect(page.getByTestId(`act-row-${head}`)).toBeVisible();
  await page.getByTestId(`act-star-${head}`).click(); // and off again
  await expect(page.getByTestId(`act-row-${head}`)).toHaveCount(0);

  // search narrows the list
  await page.getByTestId("acts-filter").selectOption("all");
  await page.getByTestId("acts-q").fill("lone");
  await expect(page.getByTestId("acts-more")).toHaveCount(0);
  await expect(page.getByTestId(`act-row-${lone}`)).toBeVisible();
  await expect(page.getByTestId(`act-row-${sup}`)).toHaveCount(0);
  await page.getByTestId("acts-q").fill("zzz nobody");
  await expect(page.getByTestId("acts-empty")).toHaveText("Nothing matches.");

  // "Not a fit" hides the act from the list until its name is searched for
  await page.goto(href.lone);
  await page.getByTestId("act-rel-notFit").click();
  await expect(page.getByTestId("act-rel-hint")).toHaveText("Hidden from the Acts list unless you ask for it.");
  await page.goto(A("/booking/acts"));
  await page.getByTestId("acts-filter").selectOption("all");
  await loadAll(page);
  await expect(page.getByTestId(`act-row-${head}`)).toBeVisible();
  await expect(page.getByTestId(`act-row-${lone}`)).toHaveCount(0);
  await page.getByTestId("acts-q").fill("lone");
  await expect(page.getByTestId(`act-row-${lone}`)).toBeVisible();
  await expect(page.getByTestId(`act-take-${lone}`)).toHaveValue("notFit");

  // the X on a row dismisses an act as not a fit, with an Undo; again on a searched-for one clears it
  await page.getByTestId("acts-q").fill("");
  await page.getByTestId(`act-dismiss-${head}`).click();
  await expect(page.getByTestId("acts-dismissed")).toContainText("The Example Band is hidden as not a fit.");
  await expect(page.getByTestId(`act-row-${head}`)).toHaveCount(0);
  await page.getByTestId("acts-undo").click();
  await expect(page.getByTestId("acts-dismissed")).toHaveCount(0);
  await loadAll(page);
  await expect(page.getByTestId(`act-row-${head}`)).toBeVisible();
  await page.getByTestId("acts-q").fill("lone");
  await expect(page.getByTestId(`act-dismiss-${lone}`)).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId(`act-dismiss-${lone}`).click();
  await expect(page.getByTestId(`act-dismiss-${lone}`)).toHaveAttribute("aria-pressed", "false");
  // the star and the X are one choice: the star takes it off not a fit, the X takes it off the shortlist
  await page.getByTestId(`act-star-${lone}`).click();
  await expect(page.getByTestId(`act-star-${lone}`)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId(`act-dismiss-${lone}`)).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId(`act-dismiss-${lone}`).click(); // back to not a fit, as the later tests expect
  await expect(page.getByTestId(`act-dismiss-${lone}`)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId(`act-star-${lone}`)).toHaveAttribute("aria-pressed", "false");
});

test("the Our take column sets a take without opening the act, the Our take filter lists by it, and Not a fit from it hides with an Undo", async ({ page }) => {
  await signInAs(page, "rudy");
  const id = (p: string) => p.split("/").pop()!;
  const head = id(href.headliner), lone = id(href.lone);
  await page.goto(A("/booking/acts?show=all"));
  await loadAll(page);
  await expect(page.getByTestId(`act-take-${head}`)).toHaveValue("");
  await page.getByTestId(`act-take-${head}`).selectOption("tourWith");
  await expect(page.getByTestId(`act-take-${head}`)).toHaveValue("tourWith");
  await page.goto(href.headliner); // the act's page shows the same take
  await expect(page.getByTestId("act-rel-tourWith")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("act-rel-hint")).toHaveText("Go out on the road together: a run of dates on one bill.");

  await page.goto(A("/booking/acts?show=all"));
  await page.getByTestId("acts-take-filter").selectOption("tourWith");
  await expect(page).toHaveURL(/take=tourWith/);
  await expect(page.getByTestId(/^act-row-/)).toHaveCount(1);
  await expect(page.getByTestId(`act-row-${head}`)).toBeVisible();
  await page.getByTestId("acts-filter").selectOption("shortlist"); // the filters add up: it isn't watched
  await expect(page.getByTestId("acts-empty")).toHaveText("Nothing matches.");
  await page.getByTestId("acts-filter").selectOption("all");
  // Not a fit in the take filter lists the hidden ones
  await page.getByTestId("acts-take-filter").selectOption("notFit");
  await expect(page.getByTestId(`act-row-${lone}`)).toBeVisible();
  await expect(page.getByTestId(`act-row-${head}`)).toHaveCount(0);
  await page.getByTestId("acts-take-filter").selectOption("none");
  await loadAll(page);
  await expect(page.getByTestId(`act-row-${head}`)).toHaveCount(0);
  await expect(page.getByTestId(`act-row-${lone}`)).toHaveCount(0);
  await expect.poll(() => page.getByTestId(/^act-row-/).count()).toBeGreaterThan(0);

  // Not a fit from the dropdown hides it with an Undo back to its take
  await page.getByTestId("acts-take-filter").selectOption("");
  await loadAll(page);
  await page.getByTestId(`act-take-${head}`).selectOption("notFit");
  await expect(page.getByTestId("acts-dismissed")).toContainText("The Example Band is hidden as not a fit.");
  await expect(page.getByTestId(`act-row-${head}`)).toHaveCount(0);
  await page.getByTestId("acts-undo").click();
  await loadAll(page);
  await expect(page.getByTestId(`act-take-${head}`)).toHaveValue("tourWith");
  await page.getByTestId(`act-take-${head}`).selectOption(""); // cleared again, as the later tests expect
  await expect(page.getByTestId(`act-take-${head}`)).toHaveValue("");
});

test("the booking search has an Acts section: the take dropdown works there, and All acts opens the Acts tab on the search", async ({ page }) => {
  await signInAs(page, "rudy");
  const lone = href.lone.split("/").pop()!, head = href.headliner.split("/").pop()!;
  await page.goto(A("/booking"));
  await page.getByTestId("booking-search").fill("example band");
  const acts = page.getByTestId("bucket-acts");
  await expect(acts.getByTestId(`act-row-${head}`)).toBeVisible();
  await expect(page.getByTestId("bucket-count-acts")).toHaveText("1");
  await expect(acts.locator("th", { hasText: "Sounds like" })).toHaveCount(0); // compact
  await acts.getByTestId(`act-take-${head}`).selectOption("cobill");
  await expect(acts.getByTestId(`act-take-${head}`)).toHaveValue("cobill");
  await acts.getByTestId(`act-take-${head}`).selectOption("");
  await expect(acts.getByTestId(`act-take-${head}`)).toHaveValue("");
  // a Not a fit act still turns up when it's searched for
  await page.getByTestId("booking-search").fill("lone");
  await expect(page.getByTestId("bucket-acts").getByTestId(`act-take-${lone}`)).toHaveValue("notFit");
  await page.getByTestId("bucket-all-acts").click();
  await expect(page).toHaveURL(/\/booking\/acts\?show=all&find=lone$/);
  await expect(page.getByTestId("acts-q")).toHaveValue("lone");
  await expect(page.getByTestId(`act-row-${lone}`)).toBeVisible();
});

test("an act's name on the Booking Venue calendars tab links to its page", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking"));
  await page.getByTestId("booking-seg-calendars").click();
  // every show: the calendars tab starts on likely opener slots
  await page.getByTestId("calendar-filter-show").selectOption("all");
  await page.getByTestId("venue-calendars-more").click(); // furthest out first: the support act's show is the soonest, on page 2
  const link = page.getByTestId(`act-name-${href.support.split("/").pop()}`).first();
  await expect(link).toBeVisible();
  await link.click();
  await expect(page.getByTestId("act-page")).toBeVisible();
});

test("an act added by hand lands on its own page with nothing known about it yet", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking/acts"));
  await page.getByTestId("booking-add-actions").click();
  await page.getByTestId("add-act").click();
  await expect(page.getByTestId("new-act")).toBeVisible();
  await page.getByTestId("new-act-name").fill("Hand Added Quartet");
  await page.getByTestId("new-act-submit").click();
  await expect(page.getByTestId("act-page")).toBeVisible();
  await expect(page.getByTestId("act-page")).toContainText("Hand Added Quartet");
  await expect(page.getByTestId("act-about-empty")).toBeVisible();
  await expect(page.getByTestId("act-shortlist")).toHaveText("Watch");
  await expect(page.getByTestId("act-page")).toContainText("Not on any venue calendar in Roadie.");
});

async function addAct(page: Page, name: string) {
  await page.goto(A("/booking/acts"));
  await page.getByTestId("booking-add-actions").click();
  await page.getByTestId("add-act").click();
  await page.getByTestId("new-act-name").fill(name);
  await page.getByTestId("new-act-submit").click();
  await expect(page.getByTestId("act-page")).toContainText(name);
}

const CO = "4BrothersFountainCO01", UK = "4BrothersFountainUK02";

test("Look up on a name Spotify shares asks which band: None of these keeps the web facts, Look up again asks again, This one picks", async ({ page }) => {
  await signInAs(page, "rudy");
  // The fakes know this exact name (two Spotify artists share it), so it cannot be stamped; the act is the only one using it.
  await addAct(page, "A Brother's Fountain");
  await page.getByTestId("act-lookup").click();

  // two Spotify artists share the name, so the card asks
  await expect(page.getByTestId("act-same-band")).toBeVisible();
  await expect(page.getByTestId("act-same-band")).toContainText("More than one band goes by this name. Which one is it?");
  // what the web found shows while it asks, with a Google search to settle it
  await expect(page.getByTestId("act-hometown")).toHaveText("Fort Collins, CO");
  await expect(page.getByTestId("act-google")).toHaveAttribute("href", /google\.com\/search\?q=.*Brother/);
  for (const c of [CO, UK]) {
    await expect(page.getByTestId(`act-cand-${c}`)).toContainText("Listen on Spotify");
    await expect(page.getByTestId(`act-cand-${c}`)).not.toContainText("No genres");
  }

  // none of these: the web facts stay, no Spotify link
  await page.getByTestId("act-cand-none").click();
  await expect(page.getByTestId("act-same-band")).toHaveCount(0);
  await expect(page.getByTestId("act-hometown")).toHaveText("Fort Collins, CO");
  const links = page.getByTestId("act-links");
  await expect(links).toContainText("Website");
  await expect(links).not.toContainText("Spotify");
  await expect(page.getByTestId("act-lookup")).toHaveText("Look up again");

  // again: Spotify still has two, so it asks again; this one picks
  await page.getByTestId("act-lookup").click();
  await expect(page.getByTestId(`act-cand-pick-${CO}`)).toBeVisible();
  await page.getByTestId(`act-cand-pick-${CO}`).click();
  await expect(page.getByTestId("act-same-band")).toHaveCount(0);
  const genres = page.getByTestId("act-genres");
  await expect(genres).toContainText("folk");
  await expect(genres).toContainText("americana");
  await expect(page.getByTestId("act-hometown")).toHaveText("Fort Collins, CO");
  for (const l of ["Website", "Instagram", "Bandcamp", "Spotify"]) await expect(links).toContainText(l);
  await expect(links).not.toContainText("YouTube");
  await expect(page.getByTestId("act-about")).toContainText("Looked up");
});

test("Pitch them: disabled with nothing to go on, then opens a new email to the act's contact", async ({ page }) => {
  await signInAs(page, "rudy");
  const name = `Pitchable Trio ${Date.now() % 100000}`;
  await addAct(page, name);
  const actUrl = page.url();

  // no contact and no link yet
  await expect(page.getByTestId("act-pitch")).toBeDisabled();
  await expect(page.getByTestId("act-pitch")).toHaveAttribute("title", "Add a contact or a link first");

  // a contact with an email turns it into the compose link
  await page.getByTestId("contact-add").click();
  await page.getByTestId("contact-add-new").click();
  await page.getByTestId("contact-form-name").fill("Tess Booker");
  await page.getByTestId("contact-form-emails").fill("tess@pitchable.example");
  await page.getByTestId("contact-add-submit").click();
  await expect(page.getByTestId("contact-Tess Booker")).toBeVisible();
  await expect(page.getByTestId("act-pitch")).toHaveAttribute("href", /\/booking\/email\/new\?target=act:/);
  await page.getByTestId("act-pitch").click();

  await expect(page.getByTestId("compose-page")).toBeVisible();
  await expect(page.getByTestId("compose-page")).toContainText(`Starts a thread on ${name}`);
  await expect(page.getByTestId("contact-pick-Tess Booker")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("to-chip-tess@pitchable.example")).toContainText("Tess Booker");
  await expect(page.getByTestId("reply-instead")).toHaveCount(0);
  await expect(page.getByTestId("mark-pitched")).toHaveCount(0);
  await expect(page.getByTestId("email-note")).toContainText("The thread lands on this act");

  // Cancel goes back to the act
  await page.getByTestId("email-cancel").click();
  await expect(page).toHaveURL(actUrl);
});

test("an act's Email card: Search Gmail links a thread with the act's manager, the card lists it, and the thread leads back to the act", async ({ page, request }) => {
  const stamp = Date.now();
  const name = `Threaded Trio ${stamp % 100000}`;
  const addr = `mara-${stamp}@threaded.example`; // stamped: a retry finds the thread new
  const subject = `Support slots this spring ${stamp}`;
  const mail = (await (await request.post(`${GMAIL}/messages/receive`, { data: { from: addr, fromName: "Mara Manager", to: ["rudy@example.com"], subject, body: "We have two openings in April." } })).json()) as { threadId: string };

  await signInAs(page, "rudy");
  await addAct(page, name);
  const actUrl = page.url();

  // the card is there with nothing on it; New email and Search Gmail are for the act, with no pitch
  const card = page.getByTestId("email-card");
  await expect(card.getByTestId("email-empty")).toBeVisible();
  await expect(card).toContainText("Every thread with this act's team is kept here.");
  await expect(card.getByTestId("email-new")).toHaveAttribute("href", /\/booking\/email\/new\?target=act:[^&]+$/);

  // their manager is a contact, so Search Gmail looks for mail from or to her
  await page.getByTestId("contact-add").click();
  await page.getByTestId("contact-add-new").click();
  await page.getByTestId("contact-form-name").fill("Mara Manager");
  await page.getByTestId("contact-form-emails").fill(addr);
  await page.getByTestId("contact-add-submit").click();
  await expect(page.getByTestId("contact-Mara Manager")).toBeVisible();

  await card.getByTestId("search-gmail").click();
  await expect(page.getByTestId("gmail-search-page")).toBeVisible();
  await expect(page.getByTestId("gmail-q")).toHaveValue(name);
  await expect(page.getByTestId("gmail-from-chips")).toContainText("Mara Manager");
  await expect(page.getByTestId(`gmail-thread-${mail.threadId}`)).toContainText(subject);
  await page.getByTestId(`gmail-link-${mail.threadId}`).click();
  await expect(page.getByTestId(`gmail-linked-${mail.threadId}`)).toHaveText("On this act");

  // back on the act, the card lists the thread as a new reply
  await page.goto(actUrl);
  await expect(card.getByTestId("email-threads")).toContainText(subject);
  await expect(card.getByRole("heading")).toHaveText("Email · 1 thread");
  await expect(card.getByTestId(/^thread-new-/)).toHaveText("New reply");
  await card.getByTestId("check-replies").click();
  await expect(card.getByTestId("replies-result")).toHaveText("No new replies");

  // the thread opens, and its trail leads back to the act
  await card.getByTestId("email-threads").getByRole("link").click();
  await expect(page.getByTestId("thread-page")).toBeVisible();
  await expect(page.getByTestId("thread-subject")).toHaveText(subject);
  await expect(page.getByTestId("thread-messages")).toContainText("We have two openings in April.");
  await page.getByTestId("breadcrumbs-2").click();
  await expect(page).toHaveURL(actUrl);
});

test("Find their team: each person's own email and LinkedIn; Add links them, with a note on how they were found; the contact links back", async ({ page }) => {
  await signInAs(page, "rudy");
  const name = `A Brother's Fountain ${Date.now() % 100000}`;
  await addAct(page, name);
  const actUrl = page.url();

  await page.getByTestId("act-find-team").click();
  const sam = page.getByTestId("act-team").getByTestId(/^act-team-person-/).filter({ hasText: "Sam Ortiz" });
  await expect(sam).toContainText("sam@ortizpr.example");
  await expect(sam.getByRole("link", { name: "LinkedIn ↗" })).toHaveAttribute("href", "https://www.linkedin.com/in/sam-ortiz-pr");
  await expect(sam.getByRole("link", { name: "LinkedIn ↗" })).toHaveAttribute("target", "_blank");
  // Sam is a contact once any run has added them (a retry, or the Link test below in an earlier attempt): then it is Link, not Add.
  const add = sam.getByTestId(/^act-team-add-/);
  if (await add.count()) await add.click();
  else await sam.getByTestId(/^act-team-attach-/).click();
  await expect(sam.getByTestId(/^act-team-added-/)).toContainText("In contacts");

  // The act's Contacts card lists Sam as a link to their page
  await page.getByTestId("contact-link-Sam Ortiz").click();
  await expect(page.getByTestId("contact-page")).toBeVisible();
  await expect(page.getByTestId("contact-links")).toContainText("LinkedIn");
  await expect(page.getByTestId("contact-google")).toHaveAttribute("href", /google\.com\/search\?q=%22Sam%20Ortiz%22/);
  await expect(page.getByTestId("contact-google")).toHaveAttribute("target", "_blank");
  await expect(page.getByTestId("contact-notes")).toContainText(`Found by "Find their team" for ${name}`);
  await page.getByTestId("works-with").getByRole("link", { name }).click();
  await expect(page).toHaveURL(actUrl);
});

test("Find their team on another act: Sam Ortiz is already a contact (from the test above), so Link links them, no second Add", async ({ page }) => {
  await signInAs(page, "rudy");
  await addAct(page, `A Brother's Fountain ${Date.now() % 100000} B`);

  await page.getByTestId("act-find-team").click();
  // Dana Reyes and "D. Reyes" are one row, and the press inbox is Sam's address: four people, not six.
  await expect(page.getByTestId("act-team").getByTestId(/^act-team-person-/)).toHaveCount(4);
  const sam = page.getByTestId("act-team").getByTestId(/^act-team-person-/).filter({ hasText: "Sam Ortiz" });
  await expect(sam.getByTestId(/^act-team-add-/)).toHaveCount(0);
  await expect(sam.getByTestId(/^act-team-update-/)).toHaveCount(0);
  await sam.getByTestId(/^act-team-attach-/).click();
  await expect(sam.getByTestId(/^act-team-added-/)).toContainText("In contacts");
  await expect(sam.getByTestId(/^act-team-attach-/)).toHaveCount(0);
  await expect(page.getByTestId("contact-link-Sam Ortiz")).toBeVisible();
});
