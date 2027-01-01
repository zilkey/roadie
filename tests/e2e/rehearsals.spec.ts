import { backCrumb } from "./crumbs";
import { test, expect, type Browser, type Page } from "@playwright/test";
import { A, CAL } from "./env";
import { fmtLong } from "./dates";

async function as(browser: Browser, key: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
  return { page, close: () => ctx.close() };
}

/** Opens a rehearsal from the rehearsal list, by its date label or name. */
async function openRehearsal(page: Page, label: string) {
  await page.goto(A("/rehearsals"));
  const list = page.getByTestId("rehearsals-list");
  await expect(list.getByTestId("rehearsals-tabs")).toBeVisible();
  if (!(await list.getByText(label).count())) await list.getByTestId("rehearsals-tabs-past").click(); // Upcoming is the first tab
  await list.getByText(label).first().click();
  await expect(page).toHaveURL(/\/rehearsals\/[^/]+$/);
  await expect(page.getByTestId("rehearsal-page")).toBeVisible();
}


/** The seeded Oct 29 rehearsal at The Attic. The seeded admin has home, 28 MPG and regular gas. */
test("admin logs gas from the rehearsal's Money tab: round trip estimate, the line shows in Money out", async ({ browser }) => {
  const { page, close } = await as(browser, "rudy");
  await openRehearsal(page, "Oct 29");
  await page.getByTestId("reh-tab-money").click();
  await page.getByTestId("money-out-open").click();
  const modal = page.getByTestId("money-out-modal");
  await expect(modal.getByTestId("mo-cat")).toHaveValue("Gas"); // from a rehearsal, gas is preselected

  await modal.getByTestId("mo-gas-driver").selectOption({ label: "Rudy" });
  await expect(modal.getByTestId("mo-gas-from-home")).toContainText("home"); // never the address
  await expect(modal.getByTestId("mo-gas-to-rehearsal")).toContainText("The Attic");
  await expect(modal.getByTestId("mo-gas-mpg")).toHaveCount(0); // settings are saved, so no questions
  await expect(modal.getByTestId("mo-gas-estimate")).toContainText("$3.79/gal Denver");
  await expect(modal.getByTestId("mo-gas-estimate")).toContainText("$4.98"); // 36.8 mi at 28 MPG and $3.79/gal

  await modal.getByTestId("mo-save").click();
  await expect(modal).toBeHidden();

  const row = page.getByTestId("paid-out").locator('[data-testid^="expense-row-"]').filter({ hasText: "$4.98" });
  await expect(row.first()).toBeVisible();
  await expect(row.first()).toContainText("Gas");
  await close();
});

/** Members add their own expense on a rehearsal through the shared card's full form; an admin sees it with who paid. */
test("a member adds an expense on a rehearsal (the card links to the full form) and an admin sees it", async ({ browser }) => {
  const what = `Room rental split ${Date.now().toString(36)}`; // stamped: a retry never meets a first attempt's line
  const hugo = await as(browser, "hugo");
  await openRehearsal(hugo.page, "Oct 29");
  await hugo.page.getByTestId("reh-tab-money").click();
  const card = hugo.page.getByTestId("expenses");
  await card.getByTestId("expenses-full-form").click();
  // the full form opens for this rehearsal, gas the default; Back returns to its Money tab
  await expect(hugo.page).toHaveURL(/\/money\/expense\?rehearsalId=/);
  await expect(hugo.page.getByTestId("add-expense")).toContainText("Rehearsal · ");
  await expect(hugo.page.getByTestId("add-expense")).toContainText("Oct 29");
  await hugo.page.getByTestId("add-expense-close").click(); // Close goes back to the rehearsal's Money tab
  await expect(hugo.page).toHaveURL(/\/rehearsals\/[^/]+\?tab=money$/);
  await card.getByTestId("expenses-full-form").click();
  await hugo.page.getByTestId("exp-cat").click();
  await hugo.page.getByTestId("exp-cat-opt-space").click();
  await hugo.page.getByTestId("exp-amount").fill("25");
  await hugo.page.getByTestId("expense-what").fill(what);
  await hugo.page.getByTestId("exp-save").click();
  await expect(hugo.page).toHaveURL(/\/rehearsals\/[^/]+$/);
  await expect(card.getByTestId("expense-row").filter({ hasText: what })).toBeVisible();
  await hugo.close();

  const rudy = await as(browser, "rudy");
  await openRehearsal(rudy.page, "Oct 29");
  await rudy.page.getByTestId("reh-tab-money").click();
  // admins have no Expenses card: the member's expense is a line in Money out
  await expect(rudy.page.getByTestId("expenses")).toHaveCount(0);
  await expect(rudy.page.getByTestId("paid-out").locator('[data-testid^="expense-row-"]').filter({ hasText: what })).toBeVisible();
  await rudy.close();
});

/** Your profile: the admin's driving values are shown, and a changed MPG survives a reload. */
test("your profile: the driving and gas card shows the seeded values and an MPG change sticks", async ({ page }) => {
  await page.goto("/signin");
  await page.getByTestId("dev-rudy").click();
  await expect(page).toHaveURL(/\/calendar$/);
  await page.getByTestId("account-menu").click();
  await page.getByRole("menuitem", { name: "Your profile" }).click();
  await expect(page.getByTestId("me-driving-card")).toBeVisible();
  await expect(page.getByTestId("me-home-value")).toContainText("Evergreen");
  await expect(page.getByTestId("me-car-value-0")).toHaveText("Subaru Outback · 28 MPG · Regular");

  // saved settings edit behind Edit; a car's MPG saves on blur
  const setMpg = async (v: string) => {
    await page.getByTestId("me-edit").click();
    await page.getByTestId("me-car-mpg-0").fill(v);
    await page.getByTestId("me-car-mpg-0").blur();
    await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved");
    await page.getByTestId("me-done").click();
    await expect(page.getByTestId("me-car-value-0")).toContainText(`${v} MPG`);
  };
  try {
    await setMpg("30");
    await page.reload();
    await expect(page.getByTestId("me-car-value-0")).toContainText("30 MPG");
  } finally {
    // put the seeded value back, so the rehearsal expense checks above see 28 MPG
    await setMpg("28");
  }
});

/**
 * The seeded Oct 29 rehearsal at The Attic: the preview opens, Send puts it on the band calendar, Remove takes it off.
 * The rest (a deleted event staying deleted until "Put it back", linking an event already on the calendar) is
 * tests/emulator/shows.test.ts ("Rehearsals: preview and send...", "Calendar: an event deleted in Google...", "Calendar: an event already on...").
 */
test("a rehearsal goes on the band calendar only from its button, after a preview", async ({ browser, request }) => {
  const { page, close } = await as(browser, "rudy");
  await openRehearsal(page, "Oct 29");
  const line = page.getByTestId("reh-calendar");
  const dlg = page.getByTestId("reh-calendar-dialog");
  // A retry may meet the event the first attempt sent: take it off first.
  await expect(line).toContainText(/band calendar/);
  if ((await line.textContent())?.includes("On the band calendar")) {
    await page.getByTestId("reh-calendar-open").click();
    await dlg.getByTestId("cal-remove").click();
  }
  await expect(line).toContainText("Not on the band calendar");
  await page.getByTestId("reh-calendar-open").click();
  await expect(dlg.getByTestId("cal-preview-calendar")).toHaveText("Nora Quill Band");
  await expect(dlg.getByTestId("cal-preview-title")).toHaveText(/rehearsal at The Attic$/);
  await expect(dlg.getByTestId("cal-preview-when")).toContainText("Oct 29");
  await expect(dlg.getByTestId("cal-preview-where")).toContainText("The Attic");
  await dlg.getByTestId("cal-send").click();
  await expect(line).toContainText("On the band calendar");
  const events = (await (await request.get(`${CAL}/events?calendarId=fake-band-calendar`)).json()) as { title: string }[];
  expect(events.some((e) => /rehearsal at The Attic$/.test(e.title))).toBeTruthy();

  await page.getByTestId("reh-calendar-open").click();
  await dlg.getByTestId("cal-remove").click();
  await expect(line).toContainText("Not on the band calendar");
  await close();
});

/** The seed has Oct 18 (Rudy's basement) and Oct 29 (The Attic); the clock is pinned between them. */
test("rehearsals page splits into Upcoming and Past tabs, with counts", async ({ browser }) => {
  const { page, close } = await as(browser, "rudy");
  await page.clock.setFixedTime(new Date("2026-10-26T12:00:00-06:00"));
  await page.goto(A("/rehearsals"));
  const upcoming = page.getByTestId("rehearsals-upcoming");
  await expect(page.getByTestId("rehearsals-tabs-upcoming")).toHaveText(/^Upcoming · \d+$/);
  await expect(page.getByTestId("rehearsals-tabs-past")).toHaveText(/^Past · \d+$/);
  await expect(upcoming.getByText("The Attic")).toBeVisible();
  await expect(upcoming.getByText("Rudy's basement")).toHaveCount(0);
  await expect(page.getByTestId("rehearsals-past")).toHaveCount(0);
  await page.getByTestId("rehearsals-tabs-past").click();
  const past = page.getByTestId("rehearsals-past");
  await expect(past.getByText("Rudy's basement")).toBeVisible();
  await expect(past.getByText("Oct 29")).toHaveCount(0); // (not the place: other specs add past rehearsals at The Attic)
  await close();
});


/** The Notes card edits in place: an admin taps the text, types, leaves it, and it saves; a member reads plain text. */
test("rehearsal notes edit in place for an admin and read as plain text for a member", async ({ browser }) => {
  const note = `Run the new ending twice ${Date.now()}`;
  const { page, close } = await as(browser, "rudy");
  await openRehearsal(page, "Oct 29");
  const card = page.getByTestId("reh-notes-card");
  await expect(card.getByTestId("reh-edit")).toHaveCount(0); // no flip, no Done
  await card.getByTestId("reh-notes").click();
  await page.getByTestId("reh-notes-input").fill(note);
  await page.getByTestId("reh-notes-input").blur();
  await expect(page.getByTestId("reh-notes-saved")).toBeVisible();
  await expect(card.getByTestId("reh-notes")).toContainText(note);
  await page.reload();
  await expect(page.getByTestId("reh-notes-card")).toContainText(note);
  await close();

  const hugo = await as(browser, "hugo");
  await openRehearsal(hugo.page, "Oct 29");
  await expect(hugo.page.getByTestId("reh-notes-card")).toContainText(note);
  await expect(hugo.page.getByTestId("reh-notes")).toHaveCount(0);
  await expect(hugo.page.getByTestId("reh-notes-card").getByRole("button")).toHaveCount(0);
  await hugo.close();
});

/** A member ticks only their own Coming box, and it saves; everyone else's box is off limits. Restores the seeded tick. */
test("a member unticks and ticks their own Coming box on a rehearsal, and nobody else's", async ({ browser }) => {
  const hugo = await as(browser, "hugo");
  await openRehearsal(hugo.page, "Oct 29");
  const row = (name: string) => hugo.page.getByTestId("reh-member-row").filter({ hasText: name }).getByTestId("reh-member-coming");
  await expect(row("Hugo")).toBeChecked();
  await expect(row("Nora")).toBeDisabled();
  await row("Hugo").click();
  await expect(row("Hugo")).not.toBeChecked();
  await hugo.page.reload();
  await expect(row("Hugo")).not.toBeChecked();
  await row("Hugo").click();
  await expect(row("Hugo")).toBeChecked();
  await hugo.close();
});

/** An admin drags a song by its grip to reorder the rehearsal's songs; the order saves. A member gets no grip. Restores the seeded order. */
test("an admin reorders a rehearsal's songs by dragging, and the order sticks", async ({ browser }) => {
  const { page, close } = await as(browser, "rudy");
  await openRehearsal(page, "Oct 29");
  const titles = page.getByTestId("rehearsal-songs").locator("li .font-semibold");
  await expect(titles).toHaveText(["Kerosene", "Gold Hour"]);
  const grip = (t: string) => page.getByTestId(`reh-song-row-${t}`).getByTestId("reh-song-grip");
  await grip("Gold Hour").dragTo(page.getByTestId("reh-song-row-Kerosene"));
  await expect(titles).toHaveText(["Gold Hour", "Kerosene"]);
  await expect(page.getByTestId("save-status")).toHaveText(/^Saved/);
  await page.reload();
  await expect(titles).toHaveText(["Gold Hour", "Kerosene"]);
  await expect(page.getByTestId("reh-song-row-Gold Hour").getByTestId("reh-song-note")).toContainText("Check the key change");

  const hugo = await as(browser, "hugo");
  await openRehearsal(hugo.page, "Oct 29");
  await expect(hugo.page.getByTestId("rehearsal-songs").locator("li .font-semibold")).toHaveText(["Gold Hour", "Kerosene"]);
  await expect(hugo.page.getByTestId("reh-song-grip")).toHaveCount(0);
  await hugo.close();

  await grip("Kerosene").dragTo(page.getByTestId("reh-song-row-Gold Hour"));
  await expect(titles).toHaveText(["Kerosene", "Gold Hour"]);
  await expect(page.getByTestId("save-status")).toHaveText(/^Saved/);
  await close();
});

/** The agenda mixes text items with songs: an admin adds an item, drags it between songs, edits it; a member reads it. Removes it after. */
test("an admin adds an agenda item and drags it between the songs", async ({ browser }) => {
  const item = `Warm up ${Date.now()}`;
  const { page, close } = await as(browser, "rudy");
  await openRehearsal(page, "Oct 29");
  const rows = page.getByTestId("rehearsal-songs").locator(":scope > li");
  const texts = () => rows.evaluateAll((els) => els.map((e) => (e.querySelector("[data-testid=reh-song-open], [data-testid=reh-item-text]")?.textContent ?? "").trim()));
  await page.getByTestId("reh-item-input").fill(item);
  await page.getByTestId("reh-item-add").click();
  await expect.poll(texts).toEqual(["Kerosene", "Gold Hour", item]);
  await expect(page.getByTestId("save-status")).toHaveText(/^Saved/);

  await page.getByTestId(`reh-item-row-${item}`).getByTestId("reh-item-grip").dragTo(page.getByTestId("reh-song-row-Gold Hour"));
  await expect.poll(texts).toEqual(["Kerosene", item, "Gold Hour"]);
  await expect(page.getByTestId("save-status")).toHaveText(/^Saved/);
  await page.reload();
  await expect.poll(texts).toEqual(["Kerosene", item, "Gold Hour"]);

  await page.getByTestId(`reh-item-row-${item}`).getByTestId("reh-item-text").click();
  await page.getByTestId("reh-item-text-input").fill(`${item} and tune`);
  await page.getByTestId("reh-item-text-input").press("Enter");
  await expect(page.getByTestId(`reh-item-row-${item} and tune`)).toBeVisible();
  await expect(page.getByTestId("save-status")).toHaveText(/^Saved/);

  const hugo = await as(browser, "hugo");
  await openRehearsal(hugo.page, "Oct 29");
  await expect(hugo.page.getByTestId(`reh-item-row-${item} and tune`)).toBeVisible();
  await expect(hugo.page.getByTestId("reh-item-grip")).toHaveCount(0);
  await expect(hugo.page.getByTestId("reh-item-remove")).toHaveCount(0);
  await hugo.close();

  await page.getByTestId(`reh-item-row-${item} and tune`).getByTestId("reh-item-remove").click();
  await expect.poll(texts).toEqual(["Kerosene", "Gold Hour"]);
  await expect(page.getByTestId("save-status")).toHaveText(/^Saved/);
  await close();
});

/** A song's note edits in place on the rehearsal for an admin (a member reads it); a typed trailing space stays while typing. */
test("an admin edits a rehearsal song's note in place, and a member reads it", async ({ browser }) => {
  const note = `Tighten the bridge ${Date.now()}`;
  const { page, close } = await as(browser, "rudy");
  await openRehearsal(page, "Oct 18");
  const row = page.getByTestId("reh-song-row-Glass Coast");
  await expect(row.getByTestId("reh-song-note")).toContainText("Tighten the bridge");
  await row.getByTestId("reh-song-note").click();
  await page.getByTestId("reh-song-note-input").fill(note);
  await page.getByTestId("reh-song-note-input").blur();
  await expect(row.getByTestId("reh-song-note-saved")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("reh-song-row-Glass Coast").getByTestId("reh-song-note")).toHaveText(note);
  await close();

  const hugo = await as(browser, "hugo");
  await openRehearsal(hugo.page, "Oct 18");
  const hrow = hugo.page.getByTestId("reh-song-row-Glass Coast");
  await expect(hrow.getByTestId("reh-song-note")).toHaveText(note);
  await expect(hrow.getByRole("button", { name: /Note on/ })).toHaveCount(0);
  await hugo.close();
});

/** A song's title on a rehearsal opens the song page; its Back names the rehearsal and returns to it, even after a reload. */
test("a rehearsal song opens the song page, whose Back returns to the rehearsal", async ({ browser }) => {
  const { page, close } = await as(browser, "rudy");
  await openRehearsal(page, "Oct 18");
  const rehUrl = page.url();
  await page.getByTestId("reh-song-row-Glass Coast").getByTestId("reh-song-open").click();
  await expect(page.getByTestId("song-page")).toBeVisible();
  await expect(page).toHaveURL(/\/songs\/[^/?]+\?rehearsal=/);
  await expect(backCrumb(page)).toHaveText(`Rehearsal · ${fmtLong("2026-10-18")}`);
  await page.reload();
  await backCrumb(page).click();
  await expect(page.getByTestId("rehearsal-page")).toBeVisible();
  expect(page.url()).toBe(rehUrl);
  await close();
});

/** The metronome plays the song's BPM from the rehearsal's song list, keeps going onto that song's page, and a second tap stops it. */
test("a rehearsal song's metronome starts from the list and stops from the song page", async ({ browser }) => {
  const { page, close } = await as(browser, "rudy");
  await openRehearsal(page, "Oct 18");
  const tick = page.getByTestId("reh-song-row-Glass Coast").getByTestId("metronome");
  await expect(tick).toHaveAttribute("data-bpm", "96");
  await tick.click();
  await expect(tick).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/\/rehearsals\/[^/]+$/); // the tap plays; it doesn't open the song
  await page.getByTestId("reh-song-row-Glass Coast").getByTestId("reh-song-open").click();
  const onSong = page.getByTestId("song-page").getByTestId("metronome");
  await expect(onSong).toHaveAttribute("data-bpm", "96");
  await expect(onSong).toHaveAttribute("aria-pressed", "true");
  await onSong.click();
  await expect(onSong).toHaveAttribute("aria-pressed", "false");
  await close();
});

/** People: an admin gives a bandmate a home and two cars in their Edit sheet; logging their gas then asks which car. */
test("an admin sets a bandmate's home and cars on People; the gas form asks which car and uses its MPG", async ({ browser }) => {
  const { page, close } = await as(browser, "rudy");
  const openFelix = async () => {
    await page.goto(A("/admin/people"));
    await page.getByTestId("person-row-felix@example.com").getByTestId("person-actions").click();
    await page.getByTestId("person-menu-edit").click();
    await expect(page.getByTestId("person-sheet-driving")).toBeVisible();
  };
  await openFelix();
  const sheet = page.getByTestId("person-sheet");
  await sheet.getByTestId("person-sheet-home").fill("742 Evergreen");
  await sheet.getByTestId("person-sheet-home-suggestion").first().click();
  await sheet.getByTestId("person-sheet-car-add").click();
  await sheet.getByTestId("person-sheet-car-name-0").fill("Outback");
  await sheet.getByTestId("person-sheet-car-mpg-0").fill("28");
  await sheet.getByTestId("person-sheet-car-add").click();
  await sheet.getByTestId("person-sheet-car-name-1").fill("Truck");
  await sheet.getByTestId("person-sheet-car-mpg-1").fill("abc");
  await sheet.getByTestId("person-sheet-save").click();
  await expect(sheet.getByTestId("person-sheet-car-mpg-error-1")).toHaveText("Enter a number above 0"); // nothing saved yet
  await sheet.getByTestId("person-sheet-car-mpg-1").fill("14");
  await sheet.getByTestId("person-sheet-save").click();
  await expect(sheet).toBeHidden();

  try {
    await openRehearsal(page, "Oct 29");
    await page.getByTestId("reh-tab-money").click();
    await page.getByTestId("money-out-open").click();
    const modal = page.getByTestId("money-out-modal");
    await modal.getByTestId("mo-gas-driver").selectOption({ label: "Felix" });
    await expect(modal.getByTestId("mo-gas-from-home")).toContainText("home");
    await expect(modal.getByTestId("mo-gas-estimate")).toContainText("needs a car");
    await modal.getByTestId("mo-gas-car").selectOption({ label: "Outback · 28 MPG" });
    await expect(modal.getByTestId("mo-gas-estimate")).toContainText("Outback, 28 mpg"); // the miles-and-price math is tests/emulator/gas.test.ts
    await modal.getByTestId("mo-gas-car").selectOption({ label: "Truck · 14 MPG" });
    await expect(modal.getByTestId("mo-gas-estimate")).toContainText("Truck, 14 mpg");
  } finally {
    // leave Felix as seeded (no home, no car) for the other specs
    await openFelix();
    await sheet.getByTestId("person-sheet-home").fill("");
    await sheet.getByTestId("person-sheet-car-remove-1").click();
    await sheet.getByTestId("person-sheet-car-remove-0").click();
    await sheet.getByTestId("person-sheet-save").click();
    await expect(sheet).toBeHidden();
    await openFelix();
    await expect(sheet.getByTestId("person-sheet-car-name-0")).toHaveCount(0);
    await expect(sheet.getByTestId("person-sheet-home")).toHaveValue("");
    await close();
  }
});

test("Add rehearsal drops ?new=1 from the address; Import from setlist offers templates and show setlists, grouped, and a show's songs come in", async ({ browser }) => {
  const { page, close } = await as(browser, "rudy");
  await page.goto(A("/rehearsals/new"));
  await expect(page).toHaveURL(/\/rehearsals\/[^/?]+\?new=1/);
  await page.getByTestId("reh-save").click();
  await expect(page.getByTestId("draft-badge")).toHaveCount(0);
  await expect(page).not.toHaveURL(/new=1/);

  await page.getByTestId("reh-import-setlist").click();
  const dlg = page.getByTestId("imp-dialog");
  await expect(dlg.getByTestId("imp-setlist")).toBeVisible();
  const groups = await dlg.getByTestId("imp-setlist").locator("optgroup").evaluateAll((els) => els.map((e) => (e as HTMLOptGroupElement).label));
  expect(groups).toContain("Show setlists"); // the seed's show setlists; templates come first when the band has any
  if (groups.includes("Templates")) expect(groups.indexOf("Templates")).toBeLessThan(groups.indexOf("Show setlists"));
  const show = dlg.getByTestId("imp-setlist").locator("optgroup option").filter({ hasText: "Deep End" });
  await dlg.getByTestId("imp-setlist").selectOption({ label: await show.first().innerText() });
  await expect(dlg.getByTestId("imp-song").first()).toBeVisible();
  const n = await dlg.getByTestId("imp-song").count();
  expect(n).toBeGreaterThan(0);
  // Close is at the top right of the title row
  const title = await dlg.getByRole("heading").boundingBox();
  const close_ = await dlg.getByTestId("imp-close").boundingBox();
  expect(close_!.y).toBeLessThan(title!.y + title!.height);
  await dlg.getByTestId("imp-confirm").click();
  await expect(dlg).toBeHidden();
  await expect(page.getByTestId("reh-songs-card")).toContainText("Imported from the Deep End");
  await expect(page.getByTestId("reh-songs-card")).toContainText(`${n} song`);
  await close();
});
