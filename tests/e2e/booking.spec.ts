import { test, expect, type Page } from "@playwright/test";
import { GMAIL, A } from "./env";

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

test("search buckets the results by kind, marks the match, and clearing brings the tab back", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.getByTestId("tab-booking").click();
  await page.getByTestId("booking-search").fill("pine");
  await expect(page.getByTestId("search-summary")).toContainText("for \u201Cpine\u201D");
  const venues = page.getByTestId("bucket-venues");
  await expect(venues).toContainText("Pine Hollow Lounge");
  await expect(venues.locator("mark").first()).toHaveText(/pine/i);
  await expect(page.getByTestId("bucket-festivals")).toHaveCount(0);
  await expect(venues.locator("th", { hasText: "Phone" })).toHaveCount(0); // buckets are compact
  await expect(venues.locator("th", { hasText: "Pitch" })).toHaveCount(1);
  await expect(page.getByTestId("table-caption")).toHaveCount(0);
  const lost = venues.locator("tr", { hasText: "Pine Hollow Lounge" });
  await expect(lost.locator("[data-testid^='flag-'][data-flagged='1']")).toHaveCount(1);
  await expect(lost.locator("a.nm")).toHaveAttribute("href", /\/booking\/pitches\//); // the name opens the pitch
  await page.getByTestId("booking-search").fill("folks");
  const fests = page.getByTestId("bucket-festivals");
  await expect(fests).toContainText("2027");
  await expect(fests.locator("th", { hasText: "Pitch" })).toHaveCount(0);
  await expect(page.getByTestId("bucket-venues")).toHaveCount(0);
  // the visible Clear returns to the tab with no ?q=
  await page.getByTestId("search-clear").click();
  await expect(page.getByTestId("booking-search")).toHaveValue("");
  await expect(page.getByTestId("search-buckets")).toHaveCount(0);
  await expect(page).not.toHaveURL(/q=/);
  await expect(page.getByTestId("search-clear")).toHaveCount(0);
  // "All festivals" opens the whole tab, search cleared
  await page.getByTestId("booking-search").fill("folks");
  await page.getByTestId("bucket-all-festivals").click();
  await expect(page).toHaveURL(/\/booking\/festivals$/);
  await expect(page.getByTestId("booking-search")).toHaveValue("");
  await expect(page.getByTestId("booking-list")).toBeVisible();
  await expect(page.getByTestId("search-buckets")).toHaveCount(0);
  await page.getByTestId("booking-search").fill("folks");
  await page.getByTestId("booking-search").fill("");
  await expect(page.getByTestId("search-buckets")).toHaveCount(0);
  await expect(page).not.toHaveURL(/q=/);
  await page.getByTestId("booking-seg-pitches").click();
  await expect(page.getByTestId("pitch-list")).toBeVisible();
  await expect(page).not.toHaveURL(/q=/);
});

test("flag a venue, open its pitch, search finds it", async ({ page }) => {
  // A venue made for this run (no pitch yet): a retry, or another spec, never finds it already flagged.
  const name = `Flag Room ${Date.now()}`;
  await signInAs(page, "rudy");
  await page.goto(A("/booking"));
  await page.getByTestId("booking-add-actions").click();
  await page.getByTestId("add-venue").click();
  await page.getByTestId("new-venue-name").fill(name);
  await page.getByTestId("new-venue-city").fill("Boulder");
  await page.getByTestId("new-venue-submit").click();
  await expect(page.getByTestId("venue-page")).toBeVisible();

  await page.getByTestId("tab-booking").click();
  await expect(page.getByTestId("booking-seg-pitches")).toHaveAttribute("aria-current", "page"); // Booking opens on the Pitch List
  await page.getByTestId("booking-search").fill(name);
  await expect(page.getByTestId("bucket-venues")).toBeVisible(); // a search replaces the tab with buckets
  await page.getByTestId("booking-seg-venues").click(); // and it follows to every tab
  await expect(page).toHaveURL(/\/booking\/venues\?q=/); // the tab's own page has mounted
  const row = page.getByTestId(/^row-venue-/);
  await expect(row).toHaveCount(1);
  const flag = row.locator("[data-testid^='flag-'][data-flagged]"); // the flag button itself, not its form's fields
  await expect(flag).toHaveAttribute("data-flagged", "0");
  // tapping the flag opens a modal dialog (outside the row); nothing is added until "Add to Pitch List"
  const form = page.getByTestId(/^flag-form-/);
  await flag.click();
  await expect(form).toBeVisible();
  await expect(flag).toHaveAttribute("data-flagged", "0");
  // Escape closes it
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(flag).toHaveAttribute("data-flagged", "0");
  await flag.click();
  // configuration is a dropdown of the artist's configurations; its value is the configuration id
  await page.getByTestId(/^flag-pitchedAs-/).selectOption({ label: "Duo" });
  // possible dates: one date input and a round +; chips are sorted, the + is off while the input is empty, duplicates are ignored
  const dates = page.getByTestId(/^flag-dates-[^-]+$/);
  const dateInput = dates.getByTestId(/-date$/);
  const plus = dates.getByTestId(/-add$/);
  await expect(plus).toBeDisabled();
  await expect(dates.getByText(/Through|Note \(optional\)|Add a date/)).toHaveCount(0);
  await dateInput.fill("2099-05-01");
  await expect(plus).toBeEnabled();
  await plus.click();
  await expect(dateInput).toHaveValue("");
  await expect(plus).toBeDisabled();
  await dateInput.fill("2020-05-01");
  await dateInput.press("Enter"); // Enter adds too
  await expect(dates.getByTestId(/-chip-\d$/)).toHaveCount(2);
  await page.getByTestId(/^flag-comment-/).fill("Emailed Sam, they book 3 months out");
  await page.getByTestId(/^flag-submit-/).click();
  await expect(form).toHaveCount(0);
  await expect(flag).toHaveAttribute("data-flagged", "1");
  // the row's Pitch cell now shows the configuration and the dates as plain text
  const cell = row.getByTestId(/^pitch-cell-/);
  await expect(cell).toContainText("Duo");
  await expect(cell).toContainText("Fri, May 1"); // dates are text like "Sat, Nov 21"
  await expect(page.getByTestId("booking-seg-pitches")).toBeVisible(); // Ongoing, under All campaigns (no count: #82)

  await page.getByTestId("booking-search").fill("");
  await page.getByTestId("booking-seg-pitches").click();
  const mine = page.getByTestId("pitch-list").locator("tr", { hasText: name });
  await expect(mine).toHaveCount(1);
  await mine.locator("[data-testid^='flag-'][data-flagged='1']").click(); // the filled flag opens the pitch

  await expect(page.getByTestId(/^pitch-(page|body)$/)).toBeVisible();
  await expect(page.getByTestId("pitched-as")).toHaveValue("duo"); // chosen on the flag form
  await expect(page.getByTestId("person-Nora")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("person-Hugo")).toHaveAttribute("aria-pressed", "false");
  // dates from the flag form: Who's free columns, sorted. (Adding and removing them, the next step, status and comments are
  // tests/emulator/booking.test.ts: pitch edits, move, comments, pitch dates.)
  const cols = page.getByTestId("pitch-dates").locator('[data-testid^="pitch-dates-col-"]');
  await expect(cols).toHaveCount(2);
  await expect(cols.nth(1)).toHaveText("Fri, May 1, 2099"); // a date past next year says its year
});

test("Ongoing (was the Pitch List): email and status columns, quiet rows turn yellow, statuses without Waiting", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking/pitches")); // the old address opens Ongoing (#82 Q1)
  await expect(page).toHaveURL(/\/booking\/campaigns\/ongoing$/);
  const list = page.getByTestId("pitch-list");
  await expect(list.locator("th:not(.flag)")).toHaveText(["Name", "Initial email", "Follow-up", "Status", "Next step"]);
  const creamery = list.locator("tr", { hasText: "Creamery Arts Center" }).first();
  await expect(creamery.getByTestId(/^next-step-/)).toContainText("Fill out the spring submission form");
  await expect(creamery.getByTestId(/^next-step-/)).toContainText("by Nov 5");
  // seed: Bluebird pitched, last contact 20 days ago; Fox talking, 3 days ago; Marisol a Future Pitch, never contacted
  const bluebird = list.locator("tr", { hasText: "Bluebird Room" });
  await expect(bluebird).toHaveAttribute("data-quiet", "1");
  await expect(bluebird.getByTestId(/^follow-up-due-/)).toContainText("days quiet"); // the follow-up it owes
  await expect(list.getByTestId("table-caption")).toHaveText("Names and flags open the pitch. Yellow rows have gone quiet.");
  const fox = list.locator("tr", { hasText: "Heron Theatre" });
  await expect(fox).not.toHaveAttribute("data-quiet", "1");
  await expect(fox.getByTestId(/^follow-up-due-/)).toHaveCount(0);
  const marisol = list.locator("tr", { hasText: "Marisol" });
  await expect(marisol.getByTestId("status-chip")).toHaveText("Future Pitch");
  await expect(marisol.getByTestId(/^write-initial-/)).toHaveText("Write it"); // a Future Pitch with no email yet
  await expect(marisol).not.toHaveAttribute("data-quiet", "1");
  const filter = page.getByTestId("pitch-status-filter");
  await expect(filter.locator("option", { hasText: "Waiting" })).toHaveCount(0);
  await expect(filter.locator("option", { hasText: "To Pitch" })).toHaveCount(1);
});

test("names open the pitch when there is one, the place page one click under; no pitch opens the place", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking"));
  await expect(page.getByTestId("booking-seg-all")).toHaveCount(0);
  const lost = (p: Page) => p.getByTestId(/^row-venue-/).filter({ hasText: "Pine Hollow Lounge" });
  await lost(page).getByTestId(/^venue-full-/).click();
  await expect(page.getByTestId(/^pitch-(page|body)$/)).toBeVisible();

  await page.goto(A("/booking/venues"));
  await lost(page).getByTestId(/^venue-full-/).click();
  await expect(page.getByTestId(/^pitch-(page|body)$/)).toBeVisible();
  await page.goto(A("/booking/venues"));
  await lost(page).getByTestId(/^page-link-/).click();
  await expect(page.getByTestId("venue-page")).toBeVisible();

  // a venue with no pitch: the name is the place page
  const name = `No Pitch ${Date.now()}`;
  await page.goto(A("/booking"));
  await page.getByTestId("booking-add-actions").click();
  await page.getByTestId("add-venue").click();
  await page.getByTestId("new-venue-name").fill(name);
  await page.getByTestId("new-venue-city").fill("Boulder");
  await page.getByTestId("new-venue-submit").click();
  await expect(page.getByTestId("venue-page")).toBeVisible();
  await page.goto(A("/booking/venues"));
  await page.getByTestId("booking-search").fill(name);
  const row = page.getByTestId(/^row-venue-/).filter({ hasText: name });
  await expect(row.getByTestId(/^page-link-/)).toHaveCount(0);
  await row.getByTestId(/^venue-full-/).click();
  await expect(page.getByTestId("venue-page")).toBeVisible();
});

test("send an email from a pitch; it shows in fake Gmail, on the timeline, and replies come back", async ({ page, request }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking"));
  await page.getByTestId("booking-seg-pitches").click();
  await page.getByTestId("pitch-list").locator("tr", { hasText: "Pine Hollow Lounge" }).locator("[data-testid^='flag-'][data-flagged='1']").click();
  await expect(page.getByTestId(/^pitch-(page|body)$/)).toBeVisible();
  const pitchUrl = page.url();
  await page.getByTestId("email-new").click();
  await expect(page).toHaveURL(/\/booking\/email\/new\?/);
  const templates = page.getByTestId("template");
  await expect(templates).toBeVisible();
  await expect(page.getByTestId("to-chip-rosa@pinehollow.example")).toBeVisible();
  await templates.selectOption({ label: "First pitch" });
  await expect(page.getByTestId("email-subject")).toHaveValue("Pine Hollow Lounge · Nora Quill Band");
  await expect(page.getByTestId("email-body")).toContainText("Hi Rosa,");
  await expect(page.getByTestId("email-body")).toContainText("Live video: https://noraquill.example");
  await expect(page.getByTestId("email-missing")).toHaveCount(0);
  const subject = `Support slot ${Date.now()}`;
  await page.getByTestId("email-subject").fill(subject);
  await page.getByTestId("email-send").click();
  await expect(page).toHaveURL(/\/booking\/email\/(?!new)[^/?]+$/); // on to the thread page
  await page.goto(pitchUrl);
  await expect(page.getByTestId("timeline").getByTestId("tl-emailSent")).toContainText(subject);
  // the thread is on the venue and listed on the Email card
  const card = page.getByTestId("pitch-email-card");
  // this run's thread (a retry, or an earlier spec, may have left others on the pitch)
  const thread = card.getByTestId("email-threads").locator("a").filter({ hasText: subject });
  await expect(thread).toHaveCount(1);
  await expect(thread.getByTestId(/^thread-new-/)).toHaveCount(0);

  const msgs = (await (await request.get(`${GMAIL}/messages?account=rudy@example.com`)).json()) as { subject: string; to: string[]; threadId: string }[];
  const mine = msgs.find((m) => m.subject === subject);
  expect(mine?.to).toEqual(["rosa@pinehollow.example"]);
  await page.goto(GMAIL);
  await expect(page.getByText(subject).first()).toBeVisible();

  await request.post(`${GMAIL}/threads/${mine!.threadId}/reply`, { data: { from: "rosa@pinehollow.example", body: "Mid-November works." } });
  await page.goto(pitchUrl);
  await page.getByTestId("check-replies").click();
  await expect(page.getByTestId("replies-result")).toHaveText("1 new reply");
  await expect(page.getByTestId("tl-emailReply")).toContainText("Mid-November works.");
  await expect(thread.getByTestId(/^thread-new-/)).toHaveText("New reply");
  await expect(thread).toContainText("Mid-November works.");
  await expect(thread.getByTestId(/^thread-count-/)).toHaveText("2");
  await expect(page.getByTestId("checked")).toHaveText("Checked just now");
});

test("Works with, Venues they book and Years: a plus adds, an × removes, no Edit on the card", async ({ page }) => {
  await signInAs(page, "rudy");
  const stamp = Date.now();
  const venue = `Room ${stamp}`, promoter = `Promo ${stamp}`, fest = `Fest ${stamp}`, person = `Booker ${stamp}`;
  const create = async (kind: "venue" | "promoter" | "festival", name: string, city?: string) => {
    await page.goto(A("/booking"));
    await page.getByTestId("booking-add-actions").click();
    await page.getByTestId(`add-${kind}`).click();
    await page.getByTestId(`new-${kind}-name`).fill(name);
    if (city) await page.getByTestId(`new-${kind}-city`).fill(city);
    await page.getByTestId(`new-${kind}-submit`).click();
    await expect(page.getByTestId(`${kind}-page`)).toBeVisible();
  };
  await create("venue", venue, "Lafayette");
  await create("festival", fest, "Greeley");

  // Years: the plus opens Add a year; Cancel closes but keeps the draft (as Add a contact does); × archives it for this band
  const years = page.getByTestId("festival-years");
  await expect(years.getByRole("button", { name: /^Edit/ })).toHaveCount(0);
  await page.getByTestId("add-edition").click();
  const yearDialog = page.getByTestId("year-add-dialog");
  await expect(yearDialog).toBeVisible();
  await page.getByTestId("new-edition-label").fill("2098");
  await expect(page.getByTestId("draft-status")).toHaveText("Draft saved");
  await page.getByTestId("new-edition-cancel").click();
  await expect(yearDialog).toBeHidden();
  await page.getByTestId("add-edition").click();
  await expect(page.getByTestId("new-edition-label")).toHaveValue("2098");
  await page.getByTestId("new-edition-submit").click();
  await expect(yearDialog).toBeHidden();
  const year = years.getByTestId(/^edition-/).filter({ hasText: "2098" });
  await expect(year).toHaveCount(1);
  await year.getByTestId(/^year-remove-/).click();
  await expect(year).toContainText("Archived.");
  await expect(year.getByTestId(/^year-remove-/)).toHaveCount(0);

  // Venues they book: the plus finds the venue, Link venue; the × unlinks without asking
  await create("promoter", promoter);
  const booked = page.getByTestId("promoter-venues");
  await expect(booked.getByRole("button", { name: /^Edit/ })).toHaveCount(0);
  await page.getByTestId("venues-add").click();
  await expect(page.getByTestId("venues-add-dialog")).toBeVisible();
  await page.getByTestId("venues-add-find").fill(venue);
  await page.getByTestId("venues-add-hits").getByRole("button", { name: venue }).click();
  await page.getByTestId("venues-add-submit").click();
  await expect(page.getByTestId("venues-add-dialog")).toBeHidden();
  await expect(booked.getByTestId(`venue-${venue}`)).toBeVisible();
  await booked.getByTestId(`venue-remove-${venue}`).click();
  await expect(booked.getByTestId(`venue-${venue}`)).toHaveCount(0);
  await expect(booked).toContainText("None linked yet.");

  // Works with: a new person on the promoter, then on their page link the festival and take them off it
  await page.getByTestId("contact-add").click();
  await page.getByTestId("contact-add-new").click();
  await page.getByTestId("contact-form-name").fill(person);
  await page.getByTestId("contact-add-submit").click();
  await page.getByTestId(`contact-${person}`).getByRole("link", { name: person }).click();
  await expect(page.getByTestId("contact-page")).toBeVisible();
  const works = page.getByTestId("works-with");
  await expect(works.getByRole("button", { name: /^Edit/ })).toHaveCount(0);
  await expect(works.getByTestId(`works-${promoter}`)).toBeVisible();
  await page.getByTestId("works-add").click();
  await page.getByTestId("works-add-find").fill(fest);
  await page.getByTestId("works-add-hits").getByRole("button", { name: fest }).click();
  await page.getByTestId("works-add-submit").click();
  await expect(page.getByTestId("works-add-dialog")).toBeHidden();
  await expect(works.getByTestId(`works-${fest}`)).toBeVisible();
  await works.getByTestId(`works-remove-${fest}`).click();
  await expect(works.getByTestId(`works-${fest}`)).toHaveCount(0);
  await expect(works.getByTestId(`works-${promoter}`)).toBeVisible();
});

test("Email templates: create one and edit it", async ({ page }) => {
  await signInAs(page, "rudy");
  const stamp = Date.now();
  await page.goto(A("/booking/templates"));
  await page.getByTestId("template-new").click();
  await page.getByTestId("template-name").fill(`Tpl ${stamp}`);
  await page.getByTestId("template-subject").fill("Hello");
  // The message keeps its formatting: bold from the toolbar.
  await page.getByTestId("template-body").click();
  await page.keyboard.type("Hi ");
  await page.getByRole("button", { name: "Bold" }).click();
  await page.keyboard.type("{{contact.firstName}}");
  await page.getByRole("button", { name: "Bold" }).click();
  await page.keyboard.type(", ");
  await page.getByRole("button", { name: "Underline" }).click();
  await page.keyboard.type("see you");
  await page.getByTestId("template-save").click();
  const card = page.getByTestId(`template-Tpl ${stamp}`);
  await expect(card).toContainText("Hello");
  await expect(card.getByTestId("template-preview").locator("b")).toHaveText("{{contact.firstName}}");
  await expect(card.getByTestId("template-preview").locator("u")).toHaveText("see you");
  await card.getByTestId("template-edit").click();
  await page.getByTestId("template-list").getByTestId("template-subject").fill("Hello again"); // scoped: the add form may still be closing
  await expect(page.getByTestId("save-status")).toHaveText(/^Saved/);
  await page.reload();
  await expect(page.getByTestId(`template-Tpl ${stamp}`)).toContainText("Hello again");
});

test("the pitch has Booked it in its header (a modal) and Abandon pitch in the ⋮ menu", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking/pitches"));
  await page.getByTestId("pitch-list").locator("tr", { hasText: "Pine Hollow Lounge" }).locator("[data-testid^='flag-'][data-flagged='1']").click();
  await expect(page.getByTestId(/^pitch-(page|body)$/)).toBeVisible();
  const status = (await page.getByTestId("status-chip").textContent()) ?? "";
  await page.getByTestId("booked-it").click();
  await expect(page.getByTestId("book-dialog")).toBeVisible();
  await expect(page.getByTestId("book-form")).toBeVisible();
  await expect(page.getByTestId("book-submit")).toBeVisible();
  await page.getByTestId("book-cancel").click();
  await expect(page.getByTestId("book-dialog")).not.toBeVisible();
  await page.getByTestId("venue-actions").click(); // the ⋮ menu on the venue's one page (#82)
  await page.getByTestId("pitch-abandon").click(); // abandons at once, with an Undo toast; undo it: other specs use this pitch
  await page.getByTestId("toast").filter({ hasText: "Pitch abandoned" }).getByTestId("undo-button").click();
  await expect(page.getByTestId("status-chip")).toHaveText(status);
});

test("the Booking sub-nav: grouped beside the page, a drill-down list on a phone, and the trail on a record page", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking/venues"));
  const nav = page.getByTestId("booking-nav");
  for (const head of ["Campaigns", "Places", "Discover", "Set up"]) await expect(nav).toContainText(head);
  await expect(page.getByTestId("booking-seg-venues")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("page-title")).toHaveText("Venues");
  await expect(page.getByTestId("booking-seg-contacts")).toHaveAttribute("href", /\/contacts$/); // Contacts is its own section
  await expect(page.getByTestId("booking-seg-templates")).toHaveAttribute("href", /\/booking\/templates$/);

  // a record page: Booking › Venues › the venue, and the section crumb goes back to the list
  await page.getByTestId(/^page-link-/).first().click(); // "Venue page": the venue's own route (its name opens its pitch, #82)
  await expect(page.getByTestId("venue-page")).toBeVisible();
  await expect(page.getByTestId("breadcrumbs")).toBeVisible();
  await expect(page.getByTestId("breadcrumbs-0")).toHaveText("Booking");
  await expect(page.getByTestId("breadcrumbs-current")).toHaveText(await page.getByTestId("page-title").innerText());
  await expect(page.getByTestId("back")).toBeHidden(); // desktop: the trail instead of the back link
  await expect(page.getByTestId("booking-seg-venues")).toHaveAttribute("aria-current", "page");

  // phone: no trail and no in-page back link, only the top bar's back arrow; no strip above the page either
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("breadcrumbs")).toBeHidden();
  await expect(page.getByTestId("back")).toBeHidden();
  await expect(page.getByTestId("back-button")).toBeVisible();
  await expect(page.getByTestId("booking-nav")).toBeHidden();
  // the Booking tab opens the list of Booking's pages; a row drills in, and back comes out to the list
  await page.getByTestId("mtab-booking").click();
  await expect(page.getByTestId("section-menu-page")).toBeVisible();
  await expect(page.getByTestId("section-title")).toHaveText("Booking");
  for (const head of ["Campaigns", "Places", "Discover", "Set up"]) await expect(page.getByTestId("booking-nav")).toContainText(head);
  await page.getByTestId("booking-seg-acts").click();
  await expect(page).toHaveURL(/\/booking\/acts$/);
  await expect(page.getByTestId("section-title")).toHaveText(await page.getByTestId("page-title").innerText());
  await page.getByTestId("back-button").click();
  await expect(page.getByTestId("section-menu-page")).toBeVisible();
});

test("a comment pasted from a venue's booking form keeps its lines and spacing on the timeline", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking/pitches"));
  await page.getByTestId("pitch-list").locator("tr", { hasText: "Pine Hollow Lounge" }).locator("[data-testid^='flag-'][data-flagged='1']").click();
  await expect(page.getByTestId(/^pitch-(page|body)$/)).toBeVisible();
  const sent = [
    `Form sent ${Date.now()}`,
    "Name: Ingrid Avison Band",
    "Genre:   folk / americana",
    "",
    "About us:",
    "  We play originals.",
    "Links: https://example.com/a-very-long-link-that-should-wrap-instead-of-running-off-the-card-and-garbling-the-page",
  ].join("\n");
  const box = page.getByTestId("comment-input");
  await box.focus();
  // A real paste, the way Ingrid does it: plain text from the clipboard into the box.
  await box.evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    if (el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))) document.execCommand("insertText", false, text);
  }, sent);
  await expect(box).toHaveValue(sent);
  await page.getByTestId("comment-send").click();
  const row = page.getByTestId("timeline").getByTestId("tl-comment").filter({ hasText: sent.split("\n")[0] });
  const text = row.getByTestId("tl-text");
  // A long one shows a line; Show all opens it exactly as typed.
  expect(await text.evaluate((el) => getComputedStyle(el).whiteSpace)).not.toBe("pre-wrap");
  await row.getByTestId("tl-more").click();
  expect(await text.evaluate((el) => el.textContent)).toBe(sent);
  expect(await text.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe("pre-wrap");
  // Nothing runs off the card.
  expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("+ New › New venue opens its form where you can see it, on Ongoing (list and sheet) and on Venues", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 }); // a short window: the page runs past the fold
  await signInAs(page, "rudy");
  for (const path of ["/booking/venues", "/booking?view=list", "/booking?view=sheet"]) {
    await page.goto(A(path));
    await expect(page.getByTestId(/^(booking-list|pitch-list|campaign-sheet|campaign-empty)$/).first()).toBeVisible();
    await page.getByTestId("booking-add-actions").click();
    await page.getByTestId("add-venue").click();
    await expect(page.getByTestId("new-venue")).toBeInViewport();
    await expect(page.getByTestId("new-venue-name")).toBeFocused();
    await page.keyboard.type("Ro"); // typing goes to the form, not the sheet's own keys
    await expect(page.getByTestId("new-venue-name")).toHaveValue("Ro");
    await page.getByTestId("new-venue").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("new-venue")).toHaveCount(0);
  }
});
