import { test, expect, type Browser, type Page } from "@playwright/test";
import { CAL, GMAIL, A, FIRESTORE, bandRecords } from "./env";
import { SEED, day, fmtPitchDate, mmmD } from "./dates";
import { addDays } from "../../src/lib/shows";

/** The date test 1 books the Heron show for, and the dates the ask tests add around the Creamery pitch's (a week apart). */
const BOOKED = day(150);
const EARLY = addDays(SEED.creamery1, -6); // before the pitch's first date, so it sorts first in the ask
const LATE = addDays(SEED.creamery1, 1); // between the Marisol dates' two, on a different pitch


async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}
async function as(browser: Browser, key: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInAs(page, key);
  return { page, close: () => ctx.close() };
}
const showId = (page: Page) => page.url().split("/shows/")[1].split(/[/?]/)[0];

async function cancelShow(page: Page, id: string, reason?: string) {
  await page.goto(A(`/shows/${id}`));
  await page.getByTestId("show-status").click();
  await page.getByTestId("status-opt-canceled").click();
  await expect(page.getByTestId("status-opt-canceled")).toBeChecked();
  if (reason) await page.getByTestId("status-reason").fill(reason);
  await page.getByTestId("status-save").click();
  await expect(page.getByTestId("show-status")).toContainText("Canceled");
}
const row = (page: Page, id: string) => page.locator(`[data-testid="shows-row"][data-id="${id}"]`);
// The tab's own columns: custom field columns (.cf) come and go with Admin > Custom fields, which other specs change in parallel.
const heads = (page: Page, tab: string) => page.getByTestId(`shows-table-${tab}`).locator("th:not(.cf)");

test("Booked it turns a pitch into a show; the calendar event goes out only from its button", async ({ page, request }) => {
  type CalEv = { id: string; title: string; attendees: { email: string }[]; start: string };
  const calIds = new Set(((await (await request.get(`${CAL}/events`)).json()) as CalEv[]).map((e) => e.id)); // fake state outlives runs
  await signInAs(page, "rudy");
  await page.goto(A("/booking"));
  await page.getByTestId("booking-seg-pitches").click();
  await page.getByTestId("pitch-list").locator("tr", { hasText: "Heron Theatre" }).locator("[data-testid^='flag-'][data-flagged='1']").click(); // the filled flag opens the pitch
  await expect(page.getByTestId(/^pitch-(page|body)$/)).toBeVisible();
  const pitchUrl = page.url();
  await page.getByTestId("booked-it").click();
  await page.getByTestId("book-date-other").check();
  await page.getByTestId("book-other-date").fill(BOOKED);
  await expect(page.getByTestId("book-dialog")).toBeVisible(); // Booked it is a modal
  await page.getByTestId("book-submit").click();
  // Create show goes to the new show, where a pitch becoming a show is celebrated: the headline, confetti and stage lights,
  // and the standard toast with Undo (which this test leaves alone: the show is used below)
  await expect(page.getByTestId("show-page")).toBeVisible();
  await expect(page.getByTestId("booked-title")).toHaveText("You booked Heron Theatre!");
  await expect(page.getByTestId("booked-text")).toContainText(/\w{3}, \w{3} \d+/);
  await expect(page.getByTestId("confetti")).toBeAttached();
  await expect(page.getByTestId("stage-lights")).toBeAttached();
  await expect(page.getByTestId("toast").filter({ hasText: "You booked Heron Theatre!" }).getByTestId("undo-button")).toBeVisible();
  await page.goto(pitchUrl);
  await expect(page.getByTestId("status-chip")).toHaveText("Booked");
  await page.locator('[data-testid^="pitch-show-"]').first().click();
  await expect(page.getByTestId("show-page")).toBeVisible();
  const id = showId(page);

  // Saving the show sends nothing to Calendar
  const findEv = async () => ((await (await request.get(`${CAL}/events`)).json()) as CalEv[]).find((e) => !calIds.has(e.id) && e.title.includes("Heron Theatre") && e.start.startsWith(BOOKED));
  expect(await findEv()).toBeUndefined();

  // the pitch is booked and links to the show
  await page.goto(pitchUrl);
  await expect(page.getByTestId("status-chip")).toHaveText("Booked");
  await expect(page.getByTestId(`pitch-show-${id}`)).toBeVisible();

  // Add to calendar from the show, after the preview
  await page.goto(A(`/shows/${id}`));
  await page.getByTestId("where-calendar-open").click();
  await expect(page.getByTestId("cal-preview-invitees")).toContainText("iris@example.com");
  await page.getByTestId("cal-send").click();
  await expect(page.getByTestId("where-calendar")).toContainText("On the band calendar");
  const ev = (await findEv())!;
  expect(ev.attendees.map((a) => a.email)).toEqual(expect.arrayContaining(["rudy@example.com", "iris@example.com"]));

  // Canceling leaves the event until someone removes it
  await cancelShow(page, id);
  expect((await findEv())?.id).toBe(ev.id);
  await page.getByTestId("where-calendar-open").click();
  await page.getByTestId("where-calendar-dialog").getByTestId("cal-remove").click();
  await expect(page.getByTestId("where-calendar")).toContainText("Not on the band calendar");
  expect(await findEv()).toBeUndefined();
});

test("Ask who's free: the pitch's dates ahead are picked, and Send says why it's off", async ({ page }) => {
  await signInAs(page, "rudy");
  const open = async (name: string) => {
    await page.goto(A("/booking"));
    await page.getByTestId("booking-seg-pitches").click();
    await page.getByTestId("pitch-list").locator("tr", { hasText: name }).locator("[data-testid^='flag-'][data-flagged='1']").click();
    await expect(page.getByTestId("ask-form")).toBeVisible();
  };
  // Creamery has possible dates: each one is a column in Who's free and starts picked in the ask.
  await open("Creamery Arts Center");
  await expect(page.getByTestId("pitch-dates-col-0")).toHaveText(fmtPitchDate(SEED.creamery1));
  await expect(page.getByTestId(`ask-date-${SEED.creamery1}`)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId(`ask-date-${SEED.creamery2}`)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("whos-free-status")).toHaveText("Not asked yet");
  // Marisol has none: Send is off and says so until a date is added in the grid.
  await open("Marisol");
  // (a retry finds the dates the first attempt left on the pitch: clear them first)
  const dateX = page.getByTestId(/^pitch-dates-remove-\d+$/);
  for (let n = await dateX.count(); n > 0; n--) { await dateX.first().click(); await expect(dateX).toHaveCount(n - 1); }
  await expect(page.getByTestId("ask-no-dates")).toBeVisible();
  await expect(page.getByTestId("ask-send")).toBeDisabled();
  await expect(page.getByTestId("ask-send-why")).toHaveText("Pick a date to send.");
  // A message typed before there's a date gets the real dates as they're added
  await expect(page.getByTestId("ask-message")).toHaveValue(/on \[date\]\./);
  await page.getByTestId("ask-message").fill("Hey all, Marisol on [date]. In?");
  await page.getByTestId("pitch-dates-date").fill(EARLY);
  await page.getByTestId("pitch-dates-add").click();
  await expect(page.getByTestId(`ask-date-${EARLY}`)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("ask-message")).toHaveValue(`Hey all, Marisol on ${fmtPitchDate(EARLY)}. In?`);
  await page.getByTestId("pitch-dates-date").fill(LATE);
  await page.getByTestId("pitch-dates-add").click();
  await expect(page.getByTestId("ask-message")).toHaveValue(`Hey all, Marisol on ${fmtPitchDate(EARLY)} or ${fmtPitchDate(LATE)}. In?`);
  // Dates rewritten by hand aren't touched; a note offers the standard message
  await page.getByTestId("ask-message").fill("Hey all, Marisol in early March. In?");
  await page.getByTestId(`ask-date-${LATE}`).click();
  await expect(page.getByTestId("ask-message")).toHaveValue("Hey all, Marisol in early March. In?");
  await expect(page.getByTestId("ask-message-dates")).toContainText(fmtPitchDate(EARLY));
  await page.getByTestId("ask-message-reset").click();
  await expect(page.getByTestId("ask-message")).toHaveValue(new RegExp(`show at Marisol's Other Side in Denver, CO on ${fmtPitchDate(EARLY)}\\. Can you play\\?`));
  await page.getByTestId("pitch-dates-remove-1").click();
  await expect(page.getByTestId("ask-send")).toBeEnabled();
  await expect(page.getByTestId("ask-send-why")).toHaveCount(0);
  // the column's × takes the date off the pitch again
  await page.getByTestId("pitch-dates-remove-0").click();
  await expect(page.getByTestId("save-status")).toHaveText(/^Saved/);
  await expect(page.getByTestId("ask-no-dates")).toBeVisible();
});

test("Ask who's free: one email per person for every date, a sub answers each date by link, a member signed in", async ({ page, browser, request }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking"));
  await page.getByTestId("booking-seg-pitches").click();
  await page.getByTestId("pitch-list").locator("tr", { hasText: "Creamery Arts Center" }).locator("[data-testid^='flag-'][data-flagged='1']").click(); // the filled flag opens the pitch
  await expect(page.getByTestId(/^pitch-(page|body)$/)).toBeVisible();
  const pitchUrl = page.url();
  await page.getByTestId("pitch-dates-date").fill(EARLY);
  await page.getByTestId("pitch-dates-add").click();
  await expect(page.getByTestId("pitch-dates-col-0")).toHaveText(fmtPitchDate(EARLY));
  await page.getByTestId(`ask-date-${SEED.creamery2}`).click(); // not this one
  await expect(page.getByTestId("ask-person-Hugo")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("ask-person-Sam")).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("ask-person-Sam").click();
  await expect(page.getByTestId("ask-message")).toHaveValue(new RegExp(`show at Creamery Arts Center in Boulder, CO on ${fmtPitchDate(EARLY)} or ${fmtPitchDate(SEED.creamery1)}\\. Can you play\\?`));
  await expect(page.getByTestId("ask-send")).toHaveText(/^Send \d+ emails$/);
  // Count by this ask's own subject, so a retry (or another spec's ask about the same venue) can't change the number.
  const ASKED = `${fmtPitchDate(EARLY)} or ${fmtPitchDate(SEED.creamery1)}`;
  const toHugoNow = async () => ((await (await request.get(`${GMAIL}/messages?account=rudy@example.com`)).json()) as { to: string[]; subject: string; body: string }[])
    .filter((m) => m.to.includes("hugo@example.com") && m.subject.includes("Creamery Arts Center") && m.subject.includes(ASKED));
  const sentBefore = (await toHugoNow()).length;
  await page.getByTestId("ask-send").click();

  // Sam has no email: the link is shown to send by text. Others were emailed, once each for both dates.
  await expect(page.getByTestId("ask-result")).toContainText("Emailed");
  const link = (await page.getByTestId("ask-link-Sam").textContent())!.trim();
  expect(link).toMatch(/\/ask\/[^/]+\/[^/]+\/[\w-]{20,}$/);
  const toHugo = await toHugoNow();
  expect(toHugo).toHaveLength(sentBefore + 1);
  expect(toHugo.at(-1)!.body).toMatch(/\/ask\//);

  // Rudy's grid: everyone asked, no replies yet; Mar 19 wasn't asked about
  await expect(page.getByTestId(`free-Sam-${EARLY}`)).toHaveText("No reply");
  await expect(page.getByTestId(`free-Sam-${SEED.creamery2}`)).toHaveText("Not asked");
  await expect(page.getByTestId("whos-free-status")).toContainText("via email");

  // the sub opens the link in a fresh browser with no login: one card per date
  const anon = await browser.newContext();
  const sub = await anon.newPage();
  await sub.goto(link);
  await expect(sub.getByTestId("ask-label")).toContainText("Creamery Arts Center");
  await expect(sub.locator("[data-testid^='answer-'][data-testid$='-yes']")).toHaveCount(2);
  await sub.getByTestId(`answer-${EARLY}-note`).fill("Can do after 6");
  await sub.getByTestId(`answer-${EARLY}-yes`).click();
  await expect(sub.getByTestId(`answer-${EARLY}-saved`)).toBeVisible();
  await expect(sub.getByTestId(`answer-${EARLY}-yes`)).toHaveAttribute("aria-pressed", "true");
  await sub.getByTestId(`answer-${SEED.creamery1}-maybe`).click();
  await expect(sub.getByTestId(`answer-${SEED.creamery1}-maybe`)).toHaveAttribute("aria-pressed", "true");
  await sub.reload();
  await expect(sub.getByTestId(`answer-${EARLY}-yes`)).toHaveAttribute("aria-pressed", "true");
  await expect(sub.getByTestId(`answer-${EARLY}-note`)).toHaveValue("Can do after 6");
  // a tampered link is refused
  await sub.goto(link.slice(0, -3) + "xyz");
  await expect(sub.getByTestId("ask-problem")).toBeVisible();
  await anon.close();

  // a member opens the pitch signed in and answers there
  const hugo = await as(browser, "hugo");
  await hugo.page.goto(pitchUrl);
  await expect(hugo.page.getByTestId("member-dates")).toBeVisible();
  await hugo.page.getByTestId(`answer-${SEED.creamery1}-no`).click();
  await expect(hugo.page.getByTestId(`answer-${SEED.creamery1}-saved`)).toBeVisible();
  await hugo.close();

  // Rudy sees it live
  await expect(page.getByTestId(`free-Sam-${EARLY}`)).toContainText("Free");
  await expect(page.getByTestId(`free-Sam-${EARLY}`)).toContainText("Can do after 6");
  await expect(page.getByTestId(`free-Sam-${SEED.creamery1}`)).toHaveText("Maybe");
  await expect(page.getByTestId(`free-Hugo-${SEED.creamery1}`)).toHaveText("Can't");
  await expect(page.getByTestId(`free-total-${EARLY}`)).toHaveText(/^1 of \d+$/);

  // Rudy answers for himself on a date nobody asked him about
  await page.reload();
  await expect(page.getByTestId("my-dates")).toBeVisible();
  await page.getByTestId("my-dates").getByTestId(`answer-${SEED.creamery2}-yes`).click();
  await expect(page.getByTestId("my-dates").getByTestId(`answer-${SEED.creamery2}-saved`)).toBeVisible();
});

test("Shows list: title row with New show and no subtitle; one table per tab; the tab survives a reload", async ({ page, browser }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/shows"));
  const head = page.locator(".page-head");
  await expect(head.getByTestId("page-title")).toHaveText("Shows");
  await expect(head.getByTestId("new-show-btn")).toBeVisible();
  await expect(head.locator(".page-meta")).toHaveCount(0);
  await expect(page.getByText("Upcoming, played, canceled and dropped.")).toHaveCount(0);

  await expect(heads(page, "upcoming")).toHaveText(["Date", "Venue", "Status", "Address", "Load in", "Sound check", "Doors", "Show starts", "Set starts", "Sound", "Contact", "Setlist"]);
  const hi = page.getByTestId("shows-row").filter({ hasText: "Deep End" }).filter({ hasText: mmmD(SEED.deepEnd) });
  await expect(hi.getByTestId("shows-status")).toHaveText("Confirmed"); // a hold never looks confirmed
  await expect(hi.locator("td").nth(6)).toHaveText("8:30 pm"); // doors
  await expect(hi.locator("td.addr a")).toHaveAttribute("href", /google\.com\/maps\/search\/\?api=1&query=7%20S%20Broadway/);
  await expect(hi.locator("td").nth(9)).toHaveText("They provide");
  await expect(hi.locator("td.contact")).toHaveCount(1);
  const lake = page.getByTestId("shows-row").filter({ hasText: "Pine Hollow Lounge" }).first();
  await expect(lake.getByTestId("shows-status")).toHaveText("Hold");
  await expect(lake.locator("td").nth(4)).toHaveText("—"); // no load-in
  await expect(lake.locator("td").nth(4).locator(".dash")).toHaveCount(1);

  await page.getByTestId("shows-filter-played").click();
  await expect(page).toHaveURL(/\?tab=played$/);
  await expect(heads(page, "played")).toHaveText(["Date", "Venue", "Duration", "Total income", "Total expenses", "Net"]);
  const creamery = page.getByTestId("shows-row").filter({ hasText: "Creamery Arts Center" });
  await expect(creamery.locator("td").nth(2)).toHaveText("50m");
  await expect(page.getByTestId("shows-totals")).toContainText("Showing");
  await expect(page.getByTestId("shows-more")).toHaveCount(0); // fewer than 50 played
  await page.reload();
  await expect(page.getByTestId("shows-filter-played")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("shows-table-played")).toBeVisible();
  await page.getByTestId("shows-filter-dropped").click();
  await expect(page).toHaveURL(/\?tab=dropped$/);
  await page.getByTestId("shows-filter-canceled").click();
  await expect(page).toHaveURL(/\?tab=canceled$/);

  const hugo = await as(browser, "hugo");
  await hugo.page.goto(A("/shows#played"));
  await expect(heads(hugo.page, "played")).toHaveText(["Date", "Venue", "Duration"]);
  await expect(hugo.page.getByTestId("shows-row").filter({ hasText: "Creamery Arts Center" })).toHaveCount(1); // he played it (trio)
  await expect(hugo.page.getByTestId("shows-filter-canceled")).toHaveCount(0);
  await expect(hugo.page.getByTestId("shows-filter-dropped")).toHaveCount(0);
  await hugo.page.goto(A("/shows#canceled"));
  await expect(hugo.page.getByTestId("shows-filter-upcoming")).toHaveAttribute("aria-selected", "true");
  await expect(hugo.page.getByTestId("new-show-btn")).toHaveCount(0);
  await expect(hugo.page.locator(".page-meta")).toHaveCount(0);
  await hugo.close();
});

test("Shows list: Played Net column matches the show page's Net card; members have no Net column", async ({ page, browser }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/shows#played"));
  await expect(heads(page, "played").last()).toHaveText("Net");
  await expect(page.getByTestId("shows-net").first()).toBeVisible();
  const row = page.getByTestId("shows-row").filter({ has: page.locator('[data-testid="shows-net"]:not(:has(.dash))') }).first();
  const id = await row.getAttribute("data-id");
  // The seeded played show is shared: show-finances.spec edits its expenses in another worker, so the money can change
  // between reading the list and reading the card (2026-11-18: $0 listed, -$16 on the card a moment later). Read both
  // again until a pair agrees; a real mismatch never does.
  await expect(async () => {
    await page.goto(A("/shows#played"));
    const listed = (await page.locator(`[data-testid="shows-row"][data-id="${id}"]`).getByTestId("shows-net").innerText()).trim();
    await page.goto(A(`/shows/${id}`));
    await page.getByTestId("show-tab-money").click();
    const card = (await page.getByTestId("net-net").innerText()).trim(); // "$1,234.56": the list shows whole dollars
    const cents = Math.round(parseFloat(card.replace(/[$,]/g, "")) * 100);
    const dollars = `${cents < 0 ? "-" : ""}$${Math.round(Math.abs(cents) / 100).toLocaleString("en-US")}`;
    expect(listed).toBe(dollars);
  }).toPass({ timeout: 20_000 });

  const hugo = await as(browser, "hugo");
  await hugo.page.goto(A("/shows#played"));
  await expect(heads(hugo.page, "played")).toHaveText(["Date", "Venue", "Duration"]);
  await expect(hugo.page.getByTestId("shows-net")).toHaveCount(0);
  await hugo.close();
});


test("Shows list: totals come from the show's money, even when its stored totals are missing (imported shows)", async ({ page, request }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/shows#played"));
  const row = page.getByTestId("shows-row").filter({ has: page.locator("td.num:nth-child(4):not(:has(.dash))") }).first();
  await expect(row).toBeVisible();
  const id = (await row.getAttribute("data-id"))!;
  const cells = async () => [await row.locator("td.num").nth(0).innerText(), await row.locator("td.num").nth(1).innerText(), await row.getByTestId("shows-net").innerText()];
  const before = await cells();
  // Drop showDeals/{id}.totals the way an import leaves it, then put it back.
  const url = `http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents/${(await bandRecords(request))(`showDeals/${id}`)}`;
  const owner = { authorization: "Bearer owner" };
  const saved = ((await (await request.get(url, { headers: owner })).json()) as { fields: Record<string, unknown> }).fields;
  try {
    expect((await request.patch(`${url}?updateMask.fieldPaths=totals`, { headers: owner, data: { fields: {} } })).ok()).toBeTruthy();
    await page.reload();
    const again = page.getByTestId("shows-row").and(page.locator(`[data-id="${id}"]`));
    await expect(again.getByTestId("shows-net")).toHaveText(before[2]!);
    expect([await again.locator("td.num").nth(0).innerText(), await again.locator("td.num").nth(1).innerText()]).toEqual(before.slice(0, 2));
  } finally {
    if (saved.totals) await request.patch(`${url}?updateMask.fieldPaths=totals`, { headers: owner, data: { fields: { totals: saved.totals } } });
  }
});

test("A played show offers How'd it go? on Show details and in its menu; an upcoming show doesn't", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/shows#played"));
  // The hash picks the tab after load: wait for the Played table, or the first row read is an upcoming show's.
  const id = await page.getByTestId("shows-table-played").getByTestId("shows-row").first().getAttribute("data-id");
  await page.goto(A(`/shows/${id}`));
  await expect(page.getByTestId("after-entry")).toContainText("How'd it go?");
  await expect(page.getByTestId("after-entry-link")).toHaveText("Rate the night");
  await page.getByTestId("show-menu").click();
  await expect(page.getByTestId("show-after")).toHaveText("How'd it go?");
  await page.keyboard.press("Escape");
  await page.getByTestId("after-entry-link").click();
  await expect(page).toHaveURL(new RegExp(`/shows/${id}/after$`));
  await expect(page.getByTestId("after-page")).toBeVisible();

  await page.goto(A("/shows#upcoming"));
  const up = await page.getByTestId("shows-row").first().getAttribute("data-id");
  await page.goto(A(`/shows/${up}`));
  await expect(page.getByTestId("show-page")).toBeVisible();
  await expect(page.getByTestId("after-entry")).toHaveCount(0);
  await page.getByTestId("show-menu").click();
  await expect(page.getByTestId("show-after")).toHaveCount(0);
});

test("Old ?tab=finances links still open a show's Money tab", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/shows#played"));
  const id = await page.getByTestId("shows-row").first().getAttribute("data-id");
  await page.goto(A(`/shows/${id}?tab=finances`));
  await expect(page.getByTestId("show-tab-money")).toHaveAttribute("aria-selected", "true");
  await page.goto(A(`/shows/${id}?tab=money`));
  await expect(page.getByTestId("show-tab-money")).toHaveAttribute("aria-selected", "true");
});
