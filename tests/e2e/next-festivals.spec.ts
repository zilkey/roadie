import { test, expect, type Page } from "@playwright/test";
import { A, APP, AUTH, FIRESTORE, ARTIST_SLUG } from "./env";
import { archiveShared } from "./archive";
import { day } from "./dates";

/** The band's home town (General settings) and a campaign's Next 10 tab: festivals not pitched yet, scored and ranked. */
async function commands(page: Page) {
  const t = await page.request.post(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo`, {
    data: { postBody: `id_token=${encodeURIComponent(JSON.stringify({ sub: "dev-rudy", email: "rudy@example.com", email_verified: true, name: "Rudy" }))}&providerId=google.com`, requestUri: "http://localhost", returnIdpSignInMethod: true, returnSecureToken: true },
  });
  const token = ((await t.json()) as { idToken: string }).idToken;
  const a = await page.request.get(`http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents/artists?pageSize=300`, { headers: { authorization: "Bearer owner" } });
  const artistId = ((await a.json()) as { documents: { name: string; fields: { slug?: { stringValue: string } } }[] }).documents.find((x) => x.fields.slug?.stringValue === ARTIST_SLUG)!.name.split("/").pop()!;
  const cmd = async <T = { id: string }>(name: string, data: unknown): Promise<T> => {
    const r = await page.request.post(`${APP}/api/commands/${name}`, { data, headers: { authorization: `Bearer ${token}`, "x-artist-id": artistId } });
    expect(r.ok(), `${name}: ${await r.text()}`).toBeTruthy();
    return ((await r.json()) as { result: T }).result;
  };
  return { cmd, artistId };
}

async function signIn(page: Page) {
  await page.goto("/signin");
  await page.getByTestId("dev-rudy").click();
  await expect(page).toHaveURL(/\/calendar$/);
}

test("home town: typed on General settings, needs both parts, kept, and cleared by emptying it", async ({ page }) => {
  const { cmd, artistId } = await commands(page);
  await cmd("artists.update", { id: artistId, patch: { homeTown: null } });
  await signIn(page);
  await page.goto(A("/admin/artist"));
  const city = page.getByTestId("home-town-city"), state = page.getByTestId("home-town-state");
  const saved = page.getByTestId("save-status").first();
  try {
    await city.fill("Boulder");
    await expect(page.getByTestId("home-town-hint")).toHaveText("Add the state too.");
    await state.fill("CO");
    await state.blur();
    await expect(page.getByTestId("home-town-hint")).toHaveCount(0);
    await expect(saved).toHaveText(/^Saved/);
    await page.reload();
    await expect(city).toHaveValue("Boulder");
    await expect(state).toHaveValue("CO");
    await city.fill("");
    await state.fill("");
    await state.blur();
    await expect(saved).toHaveText(/^Saved/);
    await page.reload();
    await expect(page.getByTestId("home-town-card")).toBeVisible();
    await expect(city).toHaveValue("");
  } finally {
    await cmd("artists.update", { id: artistId, patch: { homeTown: null } });
  }
});

test("Next 10: ranked festivals, the home town prompt, marking one pitched moves the next up, and it fits a phone", async ({ page }) => {
  test.setTimeout(90_000);
  const { cmd, artistId } = await commands(page);
  const stamp = Date.now().toString(36);
  await cmd("artists.update", { id: artistId, patch: { homeTown: null } });
  const c = await cmd("campaigns.create", { name: `Next ${stamp}` });
  const made: { f: string; e: string; p: string }[] = [];
  try {
    // Eleven in the home town, each a month after the one before, so the date alone ranks them.
    for (let i = 0; i < 11; i++) {
      const f = await cmd("festivals.create", { name: `Nextfest ${String(i).padStart(2, "0")} ${stamp}`, type: "festival", address: { city: "Salida", state: "CO" } });
      const e = await cmd("editions.create", { festivalId: f.id, year: Number(day(20 + i * 30).slice(0, 4)), label: day(20 + i * 30).slice(0, 4), startDate: day(20 + i * 30) });
      const p = await cmd("pitches.flag", { kind: "edition", id: e.id, campaignId: c.id });
      made.push({ f: f.id, e: e.id, p: p.id });
    }
    await signIn(page);
    await page.goto(A(`/booking/campaigns/${c.id}`));
    // The usual page is still what opens; the tab is in the address.
    await expect(page.getByTestId("campaign-tab-pitches")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("view-sheet")).toBeVisible();
    await page.getByTestId("campaign-tab-next10").click();
    await expect(page).toHaveURL(/[?&]tab=next10/);
    await expect(page.getByTestId("next-no-home")).toBeVisible();
    await expect(page.getByTestId(`next-location-${made[0].e}`)).toHaveText("0.00");
    await page.getByTestId("next-home-link").click();
    await expect(page.getByTestId("home-town-card")).toBeVisible();

    await cmd("artists.update", { id: artistId, patch: { homeTown: { city: "Salida", state: "CO" } } });
    await page.goto(A(`/booking/campaigns/${c.id}?tab=next10`));
    const rows = page.getByTestId("next-table").locator("tbody tr");
    await expect(rows).toHaveCount(10);
    await expect(page.getByTestId("next-no-home")).toHaveCount(0);
    await expect(page.getByTestId(`next-rank-${made[0].e}`)).toHaveText("1");
    await expect(page.getByTestId(`next-town-${made[0].e}`)).toContainText("Salida, CO");
    await expect(page.getByTestId(`next-town-${made[0].e}`)).toContainText("0 mi");
    await expect(page.getByTestId(`next-genre-${made[0].e}`)).toHaveText("0.50");
    await expect(page.getByTestId(`next-location-${made[0].e}`)).toHaveText("1.00");
    await expect(page.getByTestId(`next-total-${made[0].e}`)).toHaveText(/^2\.4\d$/);
    await expect(page.getByTestId(`next-name-${made[0].e}`)).toHaveAttribute("href", new RegExp(`/booking/festivals/${made[0].f}$`));
    await expect(page.getByTestId(`next-row-${made[10].e}`)).toHaveCount(0);

    // Mark the first one pitched right there: it goes, and the eleventh comes in at the bottom.
    await page.getByTestId(`next-status-${made[0].e}`).click();
    await page.getByTestId(`next-status-${made[0].e}-input`).selectOption("pitched");
    await expect(page.getByTestId(`next-row-${made[0].e}`)).toHaveCount(0);
    await expect(page.getByTestId(`next-rank-${made[1].e}`)).toHaveText("1");
    await expect(page.getByTestId(`next-rank-${made[10].e}`)).toHaveText("10");

    // A phone gets cards with the same facts, and nothing scrolls sideways.
    await page.setViewportSize({ width: 375, height: 812 });
    await page.reload();
    await expect(page.getByTestId(`next-row-${made[1].e}`)).toBeVisible();
    await expect(page.getByTestId(`next-total-${made[1].e}`)).toBeVisible();
    await expect(page.getByTestId(`next-status-${made[1].e}`)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    // Nothing left: says so.
    for (const m of made.slice(1)) await cmd("pitches.move", { id: m.p, status: "pitched" });
    await expect(page.getByTestId("next-empty")).toBeVisible();
  } finally {
    await cmd("artists.update", { id: artistId, patch: { homeTown: null } });
    for (const m of made) {
      await cmd("pitches.move", { id: m.p, status: "dropped" });
      await archiveShared(page.request, "editions", m.e);
      await archiveShared(page.request, "festivals", m.f);
    }
    await cmd("campaigns.close", { id: c.id });
  }
});
