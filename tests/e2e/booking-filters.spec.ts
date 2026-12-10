import { test, expect, type Page } from "@playwright/test";
import { A, APP, AUTH, FIRESTORE, ARTIST_SLUG } from "./env";

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

test("Pitch List filters: category, city or state, venue type (hidden for festivals)", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking/pitches"));
  const list = page.getByTestId("pitch-list");
  const row = (name: string) => list.locator("tr", { hasText: name });
  await expect(row("Heron Theatre")).toHaveCount(1);

  await page.getByTestId("pitch-category-filter").selectOption("festival");
  await expect(row("Rocky Mountain Folks Festival")).toHaveCount(1);
  await expect(row("Heron Theatre")).toHaveCount(0);
  await expect(page.getByTestId("pitch-type-filter")).toHaveCount(0); // venue types mean nothing to festivals
  await page.getByTestId("pitch-category-filter").selectOption("venue");
  await expect(row("Rocky Mountain Folks Festival")).toHaveCount(0);
  await expect(row("Heron Theatre")).toHaveCount(1);

  // Places: states first, then towns, from what is on the list; a festival's town counts too. Several can be checked.
  const place = page.getByTestId("pitch-place-filter");
  await place.click();
  const placeList = page.getByTestId("pitch-place-filter-list");
  await expect(placeList.getByTestId(/^pitch-place-filter-state:/)).toHaveCount(1);
  await expect(placeList.getByTestId("pitch-place-filter-state:CO")).toHaveCount(1);
  await placeList.getByLabel("Boulder, CO").check();
  await expect(place).toHaveText("Boulder, CO");
  await expect(row("Heron Theatre")).toHaveCount(1);
  await expect(row("Creamery Arts Center")).toHaveCount(1);
  await expect(row("Pine Hollow Lounge")).toHaveCount(0);
  await placeList.getByLabel("Denver, CO").check();
  await expect(place).toHaveText("2 places");
  await expect(row("Pine Hollow Lounge")).toHaveCount(1);
  await placeList.getByLabel("Denver, CO").uncheck();
  await page.keyboard.press("Escape");
  await expect(placeList).toHaveCount(0);

  await page.getByTestId("pitch-type-filter").click();
  await page.getByTestId("pitch-type-filter-list").getByLabel("Theater").check();
  await expect(row("Heron Theatre")).toHaveCount(1);
  await expect(row("Creamery Arts Center")).toHaveCount(0);
  await page.getByTestId("pitch-type-filter-clear").click();
  await expect(row("Creamery Arts Center")).toHaveCount(1);
  await page.keyboard.press("Escape");

  await page.getByTestId("pitch-category-filter").selectOption("");
  await place.click();
  await page.getByTestId("pitch-place-filter-clear").click();
  await placeList.getByLabel("Lyons, CO").check();
  await expect(row("Rocky Mountain Folks Festival")).toHaveCount(1);
  await expect(list.locator("tbody tr")).toHaveCount(1);
});

test("Pitch List: Sort by (kept in ?by=), Website and Contact info filters, the site icon before a name", async ({ page }) => {
  const t = await page.request.post(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo`, {
    data: { postBody: `id_token=${encodeURIComponent(JSON.stringify({ sub: "dev-rudy", email: "rudy@example.com", email_verified: true, name: "Rudy" }))}&providerId=google.com`, requestUri: "http://localhost", returnIdpSignInMethod: true, returnSecureToken: true },
  });
  const token = ((await t.json()) as { idToken: string }).idToken;
  const a = await page.request.get(`http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents/artists?pageSize=300`, { headers: { authorization: "Bearer owner" } });
  const artistId = ((await a.json()) as { documents: { name: string; fields: { slug?: { stringValue: string } } }[] }).documents.find((x) => x.fields.slug?.stringValue === ARTIST_SLUG)!.name.split("/").pop()!;
  const cmd = async (name: string, data: unknown) => {
    const r = await page.request.post(`${APP}/api/commands/${name}`, { data, headers: { authorization: `Bearer ${token}`, "x-artist-id": artistId } });
    expect(r.ok(), `${name}: ${await r.text()}`).toBeTruthy();
  };

  await signInAs(page, "rudy");
  await page.goto(A("/booking/pitches"));
  const list = page.getByTestId("pitch-list");
  const names = list.locator("tbody tr td.name a.nm");
  // Other specs add pitches of their own: compare only the four seeded ones, in the order the table shows them.
  const KNOWN = ["Creamery Arts Center", "Heron Theatre", "Pine Hollow Lounge", "Rocky Mountain Folks Festival 2027"];
  const shown = async () => (await names.allTextContents()).filter((n) => KNOWN.includes(n));
  const expectShown = (want: string[]) => expect.poll(shown).toEqual(want);
  await expect(names.filter({ hasText: "Heron Theatre" })).toHaveCount(1);
  await expectShown(KNOWN);

  // Next step: soonest first, Heron (none) after the dated ones. Kept across a reload. Apply by: the festival's deadline comes before the venues (none).
  await page.getByTestId("pitch-sort").selectOption("nextStep");
  await expect(page).toHaveURL(/by=nextStep/);
  await expectShown(["Pine Hollow Lounge", "Creamery Arts Center", "Rocky Mountain Folks Festival 2027", "Heron Theatre"]);
  await page.reload();
  await expect(page.getByTestId("pitch-sort")).toHaveValue("nextStep");
  await expectShown(["Pine Hollow Lounge", "Creamery Arts Center", "Rocky Mountain Folks Festival 2027", "Heron Theatre"]);
  await page.getByTestId("pitch-sort").selectOption("applyBy");
  await expectShown(["Rocky Mountain Folks Festival 2027", "Creamery Arts Center", "Heron Theatre", "Pine Hollow Lounge"]);
  await page.getByTestId("pitch-sort").selectOption("name");
  await expect(page).not.toHaveURL(/by=/);

  // Contact info: the festival has no contacts; the venues' people have an email or a phone.
  const contact = page.getByTestId("pitch-contact-filter");
  await contact.selectOption("missing");
  await expectShown(["Rocky Mountain Folks Festival 2027"]);
  await contact.selectOption("has");
  await expectShown(["Creamery Arts Center", "Heron Theatre", "Pine Hollow Lounge"]);
  await contact.selectOption("");

  // Website: none of the four has one until the festival gets one; then it has the icon, linking to the site.
  const website = page.getByTestId("pitch-website-filter");
  const folksRow = list.locator("tr", { hasText: "Rocky Mountain Folks Festival 2027" });
  const folks = (await folksRow.getAttribute("data-testid"))!.replace("row-edition-", "");
  await website.selectOption("has");
  await expectShown([]);
  const ed = await page.request.get(`http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents/editions/${folks}`, { headers: { authorization: "Bearer owner" } });
  const festivalId = ((await ed.json()) as { fields: { festivalId: { stringValue: string } } }).fields.festivalId.stringValue;
  await cmd("festivals.update", { id: festivalId, patch: { website: "folksfest.example" } });
  try {
    await expectShown(["Rocky Mountain Folks Festival 2027"]);
    const icon = page.getByTestId(`site-icon-${folks}`);
    await expect(icon).toHaveAttribute("href", "https://folksfest.example");
    await expect(icon.locator("img")).toHaveAttribute("src", /favicons\?domain=folksfest\.example/);
    await website.selectOption("missing");
    await expectShown(["Creamery Arts Center", "Heron Theatre", "Pine Hollow Lounge"]);
    await expect(icon).toHaveCount(0);
  } finally {
    await cmd("festivals.update", { id: festivalId, patch: { website: null } });
  }
});

test("Festivals tab: the sort is kept in ?sort= and survives a reload (the sorting itself: tests/emulator/venue-types-festivals.test.ts)", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking/festivals"));
  const names = page.getByTestId("booking-list").locator("tbody tr td.name > a.nm"); // the festival name (its city sits under it, #82)
  await expect(names).toHaveText(["Levitt Pavilion Summer Series", "Riverbend Music Fest", "Rocky Mountain Folks Festival"]);

  await page.getByTestId("sort-deadline").click();
  await expect(page).toHaveURL(/sort=deadline/);
  await expect(names).toHaveText(["Rocky Mountain Folks Festival", "Riverbend Music Fest", "Levitt Pavilion Summer Series"]);
  // By date: Levitt has no dates, so it goes last either way.
  await page.getByTestId("sort-date").click();
  await expect(names).toHaveText(["Riverbend Music Fest", "Rocky Mountain Folks Festival", "Levitt Pavilion Summer Series"]);

  // The sort survives a reload; a search replaces the list with buckets.
  await page.reload();
  await expect(names).toHaveText(["Riverbend Music Fest", "Rocky Mountain Folks Festival", "Levitt Pavilion Summer Series"]);
  await page.getByTestId("booking-search").fill("anika");
  await expect(page.getByTestId("bucket-festivals").locator("tbody tr td.name > a.nm")).toHaveText(["Riverbend Music Fest"]);
});

test("Festivals tab: the edition year filter is remembered per user (the filtering itself: tests/emulator/venue-types-festivals.test.ts)", async ({ page }) => {
  // Rudy's token and the band's id, to move Levitt's edition to 2026 for the test and back afterwards.
  const t = await page.request.post(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo`, {
    data: { postBody: `id_token=${encodeURIComponent(JSON.stringify({ sub: "dev-rudy", email: "rudy@example.com", email_verified: true, name: "Rudy" }))}&providerId=google.com`, requestUri: "http://localhost", returnIdpSignInMethod: true, returnSecureToken: true },
  });
  const token = ((await t.json()) as { idToken: string }).idToken;
  const a = await page.request.get(`http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents/artists?pageSize=300`, { headers: { authorization: "Bearer owner" } });
  const artistId = ((await a.json()) as { documents: { name: string; fields: { slug?: { stringValue: string } } }[] }).documents.find((x) => x.fields.slug?.stringValue === ARTIST_SLUG)!.name.split("/").pop()!;
  const cmd = async (name: string, data: unknown) => {
    const r = await page.request.post(`${APP}/api/commands/${name}`, { data, headers: { authorization: `Bearer ${token}`, "x-artist-id": artistId } });
    expect(r.ok(), `${name}: ${await r.text()}`).toBeTruthy();
  };

  await signInAs(page, "rudy");
  await page.goto(A("/booking/festivals"));
  const list = page.getByTestId("booking-list");
  const names = list.locator("tbody tr td.name > a.nm");
  const levitt = list.locator("tbody tr").filter({ hasText: "Levitt Pavilion Summer Series" });
  const levittEd = (await levitt.locator('[data-testid^="edition-full-"]').getAttribute("data-testid"))!.replace("edition-full-", "");
  await cmd("editions.update", { id: levittEd, patch: { year: 2026 } });
  try {
    const filter = page.getByTestId("festival-year-filter");
    await expect(filter.locator("option")).toHaveText(["All years", "2027", "2026"]);
    await filter.selectOption("2027");
    await expect(names).toHaveText(["Riverbend Music Fest", "Rocky Mountain Folks Festival"]);
    // Remembered: a reload opens on 2027.
    await page.reload();
    await expect(filter).toHaveValue("2027");
    await expect(names).toHaveText(["Riverbend Music Fest", "Rocky Mountain Folks Festival"]);
    await filter.selectOption("2026");
    await expect(names).toHaveText(["Levitt Pavilion Summer Series"]);
    await filter.selectOption("");
    await expect(names).toHaveText(["Levitt Pavilion Summer Series", "Riverbend Music Fest", "Rocky Mountain Folks Festival"]);
  } finally {
    await cmd("festivals.setYear", { year: null });
    await cmd("editions.update", { id: levittEd, patch: { year: 2027 } });
  }
});

test("venue type: Other… adds a type for everyone; Settings lists it", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking"));
  await page.getByTestId("booking-add-actions").click();
  await page.getByTestId("add-venue").click();
  const type = page.getByTestId("new-venue-type");
  await expect(type.locator("option", { hasText: "Winery" })).toHaveCount(1); // the seed added it
  await type.selectOption("__new");
  await page.getByTestId("new-venue-type-new").fill("Cidery");
  await page.getByTestId("new-venue-type-add").click();
  await expect(type).toHaveValue("cidery");
  await page.getByTestId("new-venue-name").fill("Stem Ciders");
  await page.getByTestId("new-venue-city").fill("Lafayette");
  await page.getByTestId("new-venue-submit").click();
  await expect(page.getByTestId("venue-page")).toContainText("Cidery");

  await page.goto(A("/admin/venue-types"));
  await expect(page.getByTestId("venue-type-cidery")).toContainText("1");
  await expect(page.getByTestId("venue-type-remove-cidery")).toBeDisabled();
  await expect(page.getByTestId("venue-type-remove-winery")).toBeEnabled();
});

test("Venues: filter by venue type (one or several), Clear all shows every venue again", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking/venues"));
  const list = page.getByTestId("booking-list");
  const row = (name: string) => list.locator("tr", { hasText: name });
  await expect(row("Heron Theatre")).toHaveCount(1);
  await expect(row("Creamery Arts Center")).toHaveCount(1);

  const type = page.getByTestId("venue-type-filter");
  await expect(type).toHaveText("All venue types");
  await type.click();
  const types = page.getByTestId("venue-type-filter-list");
  await types.getByLabel("Theater").check();
  await expect(type).toHaveText("Theater");
  await expect(row("Heron Theatre")).toHaveCount(1);
  await expect(row("Creamery Arts Center")).toHaveCount(0);
  await types.getByLabel("Listening room").check();
  await expect(type).toHaveText("2 venue types");
  await expect(row("Creamery Arts Center")).toHaveCount(1);
  await page.getByTestId("venue-type-filter-clear").click();
  await expect(type).toHaveText("All venue types");
  await expect(row("Heron Theatre")).toHaveCount(1);
});

test("Campaign spreadsheet: the Venue type filter works without showing the Venue type column", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking/campaigns/ongoing?view=sheet"));
  const sheet = page.getByTestId("sheet");
  const row = (name: string) => sheet.getByRole("button", { name: `Select ${name}`, exact: true });
  await expect(row("Heron Theatre")).toHaveCount(1);
  await expect(row("Creamery Arts Center")).toHaveCount(1);
  await expect(page.getByTestId("col-venueType")).toHaveCount(0);

  const type = page.getByTestId("sheet-type-filter");
  await type.click();
  await page.getByTestId("sheet-type-filter-list").getByLabel("Listening room").check();
  await expect(row("Creamery Arts Center")).toHaveCount(1);
  await expect(row("Heron Theatre")).toHaveCount(0);
  await expect(page.getByTestId("filter-chip-venueType")).toContainText("Listening room");
  await expect(page).toHaveURL(/venueType=Listening/); // kept in the address like the column filters

  await page.getByTestId("sheet-type-filter-clear").click();
  await expect(row("Heron Theatre")).toHaveCount(1);
  await expect(page.getByTestId("filter-chip-venueType")).toHaveCount(0);
});
