import { test, expect, type Page } from "@playwright/test";
import { A, APP, AUTH, FIRESTORE, ARTIST_SLUG } from "./env";
import { archiveShared } from "./archive";

/**
 * Fixes from the manual QA pass of the booking flow (Jeff, 2026-12-16): Booked is only ever set by Booked it, a booked pitch's venue
 * leads with its show, a new-venue drawer keeps what was typed, a duplicate venue name is said out loud, a festival year offers
 * its own dates, overdue next steps stand out, and the phone gets cards and a one-row header.
 */
async function commands(page: Page) {
  const t = await page.request.post(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo`, {
    data: { postBody: `id_token=${encodeURIComponent(JSON.stringify({ sub: "dev-rudy", email: "rudy@example.com", email_verified: true, name: "Rudy" }))}&providerId=google.com`, requestUri: "http://localhost", returnIdpSignInMethod: true, returnSecureToken: true },
  });
  const token = ((await t.json()) as { idToken: string }).idToken;
  const a = await page.request.get(`http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents/artists?pageSize=300`, { headers: { authorization: "Bearer owner" } });
  const artistId = ((await a.json()) as { documents: { name: string; fields: { slug?: { stringValue: string } } }[] }).documents.find((x) => x.fields.slug?.stringValue === ARTIST_SLUG)!.name.split("/").pop()!;
  return async <T = { id: string }>(name: string, data: unknown): Promise<T> => {
    const r = await page.request.post(`${APP}/api/commands/${name}`, { data, headers: { authorization: `Bearer ${token}`, "x-artist-id": artistId } });
    expect(r.ok(), `${name}: ${await r.text()}`).toBeTruthy();
    return ((await r.json()) as { result: T }).result;
  };
}
async function signIn(page: Page) {
  await page.goto("/signin");
  await page.getByTestId("dev-rudy").click();
  await expect(page).toHaveURL(/\/calendar$/);
}
/** The date a spec books: far out, its own, so no other spec sees it. */
const DAY = "2031-09-13";

test("picking Booked on the pitch page opens Booked it and changes nothing until Create show; a booked pitch can't be booked twice, and its next step is gone", async ({ page }) => {
  const cmd = await commands(page);
  const stamp = Date.now().toString(36);
  const v = await cmd("venues.create", { name: `Booked Room ${stamp}`, type: "club", address: { city: "Salida", state: "CO" }, region: "denver" });
  const p = await cmd("pitches.flag", { kind: "venue", id: v.id });
  await cmd("pitches.update", { id: p.id, patch: { dates: [DAY], nextStep: { text: "Follow up with Sam", due: "2031-08-01" } } });
  let showId: string | undefined;
  try {
    await signIn(page);
    await page.goto(A(`/booking/pitches/${p.id}`));
    await expect(page.getByTestId("next-text")).toHaveValue("Follow up with Sam");
    // Booked in the status list is Booked it, not a label.
    await page.getByTestId("status").selectOption("booked");
    await expect(page.getByTestId("book-dialog")).toBeVisible(); // a modal, not a form in the page
    await expect(page.getByTestId("book-form")).toBeVisible();
    await expect(page.getByTestId("status")).not.toHaveValue("booked");
    await page.getByTestId("book-cancel").click();
    await expect(page.getByTestId("book-dialog")).not.toBeVisible();
    // Escape closes it too, with nothing changed.
    await page.getByTestId("booked-it").click();
    await expect(page.getByTestId("book-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("book-dialog")).not.toBeVisible();
    await expect(page.getByTestId("status")).not.toHaveValue("booked"); // cancelled: the status is as it was
    // The calendar note says what it does: nothing reaches Google Calendar until the show is added to it.
    await page.getByTestId("booked-it").click();
    await expect(page.getByTestId("book-invites")).toContainText("Invite them when the show goes on the band calendar");
    await page.getByTestId("book-date-" + DAY).check();
    const made = page.waitForResponse((r) => r.url().endsWith("/api/commands/shows.create"));
    await page.getByTestId("book-submit").click();
    const r = await made;
    expect(r.ok(), await r.text()).toBeTruthy();
    showId = ((await r.json()) as { result: { id: string } }).result.id;
    // Create show goes to the show, and the celebration plays there.
    await expect(page).toHaveURL(new RegExp(`/shows/${showId}`));
    await expect(page.getByTestId("book-dialog")).not.toBeVisible();
    // Back on the pitch: Booked it is gone (a second show is a choice in the menu); the old next step is cleared.
    await page.goto(A(`/booking/pitches/${p.id}`));
    await expect(page.getByTestId("status")).toHaveValue("booked");
    await expect(page.getByTestId("booked-it")).toHaveCount(0);
    await expect(page.getByTestId("next-text")).toHaveValue("");
    await page.getByTestId(/^(venue|pitch)-actions$/).click();
    await expect(page.getByTestId("book-another")).toBeVisible();
  } finally {
    if (showId) await cmd("shows.drop", { id: showId });
    await archiveShared(page.request, "venues", v.id);
  }
});

test("after Booked it the venue's Pitch tab leads with the show, its chip opens the show, and a new pitch can be started", async ({ page }) => {
  const cmd = await commands(page);
  const stamp = Date.now().toString(36);
  const v = await cmd("venues.create", { name: `Lead Room ${stamp}`, type: "club", address: { city: "Salida", state: "CO" }, region: "denver" });
  const p = await cmd("pitches.flag", { kind: "venue", id: v.id });
  await cmd("pitches.update", { id: p.id, patch: { dates: [DAY] } });
  let showId: string | undefined;
  try {
    await signIn(page);
    await page.goto(A(`/booking/pitches/${p.id}`));
    await page.getByTestId("booked-it").click();
    await page.getByTestId("book-date-" + DAY).check();
    const made = page.waitForResponse((r) => r.url().endsWith("/api/commands/shows.create"));
    await page.getByTestId("book-submit").click();
    const r = await made;
    showId = ((await r.json()) as { result: { id: string } }).result.id;
    await page.goto(A(`/booking/venues/${v.id}`));
    await page.getByTestId("venue-tab-pitch").click();
    await expect(page.getByTestId("venue-no-pitch")).toHaveCount(0);
    await expect(page.getByTestId("venue-booked")).toBeVisible();
    await expect(page.getByTestId(`venue-booked-show-${showId}`)).toContainText("Sep 13");
    await expect(page.getByTestId("booked-it")).toHaveCount(0);
    // The pitch's row in Past pitches leads to the show.
    await expect(page.getByTestId(`venue-past-pitch-${p.id}`)).toHaveAttribute("href", new RegExp(`/shows/${showId}$`));
    // A new pitch can be started from the same card.
    await expect(page.getByTestId("venue-booked")).toContainText("Start a new pitch");
  } finally {
    if (showId) await cmd("shows.drop", { id: showId });
    await archiveShared(page.request, "venues", v.id);
  }
});

test("a status picked as Booked in the campaign sheet opens Booked it; cancelling leaves it; an overdue next step is marked", async ({ page }) => {
  const cmd = await commands(page);
  const stamp = Date.now().toString(36);
  const v = await cmd("venues.create", { name: `Sheet Room ${stamp}`, type: "club", address: { city: "Salida", state: "CO" }, region: "denver" });
  const c = await cmd("campaigns.create", { name: `Booked sheet ${stamp}` });
  const p = await cmd("pitches.flag", { kind: "venue", id: v.id, campaignId: c.id });
  await cmd("pitches.update", { id: p.id, patch: { dates: [DAY], nextStep: { text: "Ping them", due: "2020-01-15" } } });
  try {
    await signIn(page);
    await page.goto(A(`/booking/campaigns/${c.id}?view=sheet`));
    await expect(page.getByTestId("campaign-sheet")).toBeVisible();
    await expect(page.getByTestId(`due-overdue-${p.id}`)).toBeVisible(); // Jan 15 2020 is long past: the overdue chip
    const status = page.getByTestId(`cell-${p.id}-status`);
    await status.dblclick();
    await page.getByTestId("cell-option-booked").click();
    await expect(page.getByTestId("book-dialog")).toBeVisible();
    await expect(page.getByTestId("book-form")).toBeVisible();
    await page.getByTestId("book-cancel").click();
    await expect(page.getByTestId("book-dialog")).not.toBeVisible();
    await expect(status).not.toContainText("Booked");
    await expect(page.getByTestId("cell-failed")).toHaveCount(0);
  } finally {
    await cmd("pitches.remove", { id: p.id });
    await cmd("campaigns.close", { id: c.id });
    await archiveShared(page.request, "venues", v.id);
  }
});

test("the new-venue drawer: Escape in the new-type field closes only that, and closing the drawer keeps what was typed", async ({ page }) => {
  await signIn(page);
  await page.goto(A("/booking/venues"));
  await page.getByTestId("booking-add-actions").click();
  await page.getByTestId("add-venue").click();
  const drawer = page.getByTestId("new-venue-drawer");
  await expect(drawer).toBeVisible();
  const stamp = Date.now().toString(36);
  await page.getByTestId("new-venue-name").fill(`Draft Hall ${stamp}`);
  await page.getByTestId("new-venue-city").fill("Salida");
  await page.getByTestId("new-venue-type").selectOption("__new");
  await expect(page.getByTestId("new-venue-type-new")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("new-venue-type-new")).toHaveCount(0); // the list closed...
  await expect(drawer).toBeVisible(); // ...and the drawer stayed
  await expect(page.getByTestId("new-venue-name")).toHaveValue(`Draft Hall ${stamp}`);
  // Now close the drawer with Escape: the draft is kept and comes back.
  await page.getByTestId("new-venue-name").focus();
  await page.keyboard.press("Escape");
  await expect(drawer).not.toBeVisible();
  await page.getByTestId("booking-add-actions").click();
  await page.getByTestId("add-venue").click();
  await expect(page.getByTestId("new-venue-name")).toHaveValue(`Draft Hall ${stamp}`);
  await expect(page.getByTestId("new-venue-city")).toHaveValue("Salida");
  // Cancel throws the draft away.
  await drawer.getByRole("button", { name: "Cancel" }).click();
  await expect(drawer).not.toBeVisible();
  await page.getByTestId("booking-add-actions").click();
  await page.getByTestId("add-venue").click();
  await expect(page.getByTestId("new-venue-name")).toHaveValue("");
  await page.keyboard.press("Escape");
});

test("a new venue with the name and town of one already there says so, and opens it only when asked", async ({ page }) => {
  await signIn(page);
  await page.goto(A("/booking/venues"));
  await page.getByTestId("booking-add-actions").click();
  await page.getByTestId("add-venue").click();
  await page.getByTestId("new-venue-name").fill("Bluebird Room");
  await page.getByTestId("new-venue-city").fill("Denver");
  const note = page.getByTestId("new-venue-exists");
  await expect(note).toContainText("already in Roadie"); // as soon as the name and town match, not only on Save
  await expect(note).toContainText("Bluebird Room");
  await expect(note).toContainText("already in Roadie");
  await expect(page).toHaveURL(/\/booking\/venues$/); // still here: nothing opened by itself, nothing lost
  await expect(page.getByTestId("new-venue-name")).toHaveValue("Bluebird Room");
  await page.getByTestId("new-venue-keep-editing").click();
  await expect(note).toHaveCount(0);
  await page.getByTestId("new-venue-submit").click();
  await page.getByTestId("new-venue-open-existing").click();
  await expect(page.getByTestId("venue-page")).toBeVisible();
  await expect(page.getByTestId("page-title")).toHaveText("Bluebird Room");
  // Opening the existing one drops the half-typed new venue: it isn't left in Unfinished, and the drawer opens blank.
  const cmd = await commands(page);
  const left = ((await cmd("drafts.list", {})) as { drafts: { title: string }[] }).drafts;
  expect(left.filter((d) => d.title.includes("Bluebird Room"))).toEqual([]);
  await page.goto(A("/booking/venues"));
  await page.getByTestId("booking-add-actions").click();
  await page.getByTestId("add-venue").click();
  await expect(page.getByTestId("new-venue-name")).toHaveValue("");
  await page.getByTestId("new-venue-drawer").getByRole("button", { name: "Cancel" }).click();
});

test("a festival year with no possible dates says when it runs, and Booked it offers those days", async ({ page }) => {
  const cmd = await commands(page);
  const stamp = Date.now().toString(36);
  const f = await cmd("festivals.create", { name: `Runfest ${stamp}`, type: "festival", address: { city: "Salida", state: "CO" } });
  const e = await cmd("editions.create", { festivalId: f.id, year: 2031, label: "2031", startDate: "2031-08-14", endDate: "2031-08-15" });
  const p = await cmd("pitches.flag", { kind: "edition", id: e.id });
  let showId: string | undefined;
  try {
    await signIn(page);
    await page.goto(A(`/booking/festivals/${f.id}`));
    await expect(page.getByTestId("festival-pitch")).toContainText("The festival runs Aug 14–15, 2031");
    await expect(page.getByTestId("festival-pitch")).not.toContainText("No dates yet");
    await page.goto(A(`/booking/pitches/${p.id}`));
    await page.getByTestId("booked-it").click();
    await expect(page.getByTestId("book-date-2031-08-14")).toBeVisible();
    await expect(page.getByTestId("book-date-2031-08-15")).toBeVisible();
    await expect(page.getByTestId("book-date-2031-08-14")).toBeChecked(); // the first day is picked for you
    const made = page.waitForResponse((r) => r.url().endsWith("/api/commands/shows.create"));
    await page.getByTestId("book-date-2031-08-15").check();
    await page.getByTestId("book-submit").click();
    const r = await made;
    expect(r.ok(), await r.text()).toBeTruthy();
    showId = ((await r.json()) as { result: { id: string } }).result.id;
  } finally {
    if (showId) await cmd("shows.drop", { id: showId });
    await archiveShared(page.request, "editions", e.id);
    await archiveShared(page.request, "festivals", f.id);
  }
});

test("clicking a cell in the campaign sheet doesn't scroll the sheet sideways; the keyboard still brings the cell into view", async ({ page }) => {
  const cmd = await commands(page);
  const stamp = Date.now().toString(36);
  const v = await cmd("venues.create", { name: `Scroll Room ${stamp}`, type: "club", address: { city: "Salida", state: "CO" }, region: "denver" });
  const c = await cmd("campaigns.create", { name: `Scroll camp ${stamp}` });
  const p = await cmd("pitches.flag", { kind: "venue", id: v.id, campaignId: c.id });
  try {
    await signIn(page);
    await page.setViewportSize({ width: 900, height: 900 });
    await page.goto(A(`/booking/campaigns/${c.id}?view=sheet`));
    await expect(page.getByTestId("campaign-sheet")).toBeVisible();
    const scroller = page.locator(".sheet-scroll").first();
    await expect(page.getByTestId(`cell-${p.id}-city`)).toBeAttached();
    await scroller.evaluate((el) => { el.scrollLeft = 120; });
    const before = await scroller.evaluate((el) => el.scrollLeft);
    expect(before).toBeGreaterThan(0);
    await page.getByTestId(`cell-${p.id}-lineup`).click({ position: { x: 4, y: 4 } }); // a partly hidden cell, clicked by pointer
    await page.waitForTimeout(300);
    expect(await scroller.evaluate((el) => el.scrollLeft)).toBe(before);
    for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowRight"); // the keyboard walks right and the sheet follows
    await expect(page.getByTestId(`cell-${p.id}-city`)).toBeInViewport();
  } finally {
    await cmd("pitches.remove", { id: p.id });
    await cmd("campaigns.close", { id: c.id });
    await archiveShared(page.request, "venues", v.id);
  }
});

test("on a phone a campaign shows cards, not the spreadsheet; the pitch header keeps its button on the title's row; Edit doesn't wrap", async ({ page }) => {
  const cmd = await commands(page);
  const stamp = Date.now().toString(36);
  const v = await cmd("venues.create", { name: `Phone Room ${stamp}`, type: "club", address: { city: "Salida", state: "CO" }, region: "denver" });
  const c = await cmd("campaigns.create", { name: `Phone camp ${stamp}` });
  const p = await cmd("pitches.flag", { kind: "venue", id: v.id, campaignId: c.id });
  try {
    await signIn(page);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(A(`/booking/campaigns/${c.id}`));
    await expect(page.getByTestId("campaign-sheet")).toHaveCount(0);
    await expect(page.getByTestId("pitch-list")).toBeVisible();
    await page.goto(A(`/booking/pitches/${p.id}`));
    const title = await page.getByTestId("page-title").boundingBox();
    const button = await page.getByTestId("booked-it").boundingBox();
    expect(title && button && button.y < title.y + title.height).toBeTruthy(); // one row: the button starts above the title's bottom
    const edit = page.getByTestId("edit-configurations");
    if (await edit.count()) expect((await edit.boundingBox())!.height).toBeLessThan(30); // "Edit" on one line
  } finally {
    await cmd("pitches.remove", { id: p.id });
    await cmd("campaigns.close", { id: c.id });
    await archiveShared(page.request, "venues", v.id);
  }
});
