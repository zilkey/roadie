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
