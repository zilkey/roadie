import { test, expect, type Page } from "@playwright/test";
import { A, APP, AUTH, FIRESTORE, ARTIST_SLUG } from "./env";
import { archiveShared } from "./archive";

/** Booked it books the right place: a festival-year pitch that festival year (venue TBD, not a venue with the edition's id: 2026-12-08 "Venue not found"), a promoter pitch the venue picked. */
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

test("Booked it on a festival-year pitch makes a festival show, venue TBD", async ({ page }) => {
  const cmd = await commands(page);
  const stamp = Date.now().toString(36);
  const f = await cmd("festivals.create", { name: `Bookfest ${stamp}`, type: "festival", address: { city: "Salida", state: "CO" } });
  const e = await cmd("editions.create", { festivalId: f.id, year: 2031, label: "2031" });
  const p = await cmd("pitches.flag", { kind: "edition", id: e.id });
  await cmd("pitches.update", { id: p.id, patch: { dates: ["2031-06-14"] } });
  let showId: string | undefined;
  try {
    await page.goto("/signin");
    await page.getByTestId("dev-rudy").click();
    await expect(page).toHaveURL(/\/calendar$/);
    await page.goto(A(`/booking/pitches/${p.id}`));
    await page.getByTestId("booked-it").click();
    await expect(page.getByTestId("book-dialog")).toBeVisible();
    await expect(page.getByTestId("book-form")).toBeVisible();
    await page.getByTestId("book-date-2031-06-14").check();
    const made = page.waitForResponse((r) => r.url().endsWith("/api/commands/shows.create"));
    await page.getByTestId("book-submit").click();
    const r = await made;
    expect(r.ok(), await r.text()).toBeTruthy();
    showId = ((await r.json()) as { result: { id: string } }).result.id;
    await expect(page).toHaveURL(new RegExp(`/shows/${showId}`)); // Create show goes to the new show
    await expect(page.getByTestId("booked-celebration")).toContainText("You booked");
    await expect(page.locator("body")).toContainText(`Bookfest ${stamp}`);
  } finally {
    if (showId) await cmd("shows.drop", { id: showId });
    await archiveShared(page.request, "editions", e.id);
    await archiveShared(page.request, "festivals", f.id);
  }
});

test("Booked it on a promoter pitch asks which venue, with the promoter's own venues first (and its one venue picked)", async ({ page }) => {
  const cmd = await commands(page);
  const stamp = Date.now().toString(36);
  const pr = await cmd("promoters.create", { name: `Booker Presents ${stamp}`, kind: "promoter" });
  const v = await cmd("venues.create", { name: `Booker Room ${stamp}`, type: "club", address: { city: "Salida", state: "CO" }, region: "denver", promoterIds: [pr.id] });
  const p = await cmd("pitches.flag", { kind: "promoter", id: pr.id });
  await cmd("pitches.update", { id: p.id, patch: { dates: ["2031-07-19"] } });
  let showId: string | undefined;
  try {
    await page.goto("/signin");
    await page.getByTestId("dev-rudy").click();
    await expect(page).toHaveURL(/\/calendar$/);
    await page.goto(A(`/booking/pitches/${p.id}`));
    await page.getByTestId("booked-it").click();
    const pick = page.getByTestId("book-venue");
    await expect(pick).toHaveValue(v.id); // the promoter's one venue, already chosen
    await expect(pick.locator("optgroup").first()).toHaveAttribute("label", `Venues Booker Presents ${stamp} books`);
    await expect(pick.locator("optgroup").first().locator("option")).toHaveText([`Booker Room ${stamp} · Salida`]);
    await pick.selectOption("");
    await expect(page.getByTestId("book-submit")).toBeDisabled(); // no venue, no show
    await pick.selectOption(v.id);
    await page.getByTestId("book-date-2031-07-19").check();
    const made = page.waitForResponse((r) => r.url().endsWith("/api/commands/shows.create"));
    await page.getByTestId("book-submit").click();
    const r = await made;
    expect(r.ok(), await r.text()).toBeTruthy();
    showId = ((await r.json()) as { result: { id: string } }).result.id;
    await expect(page).toHaveURL(new RegExp(`/shows/${showId}`));
    await expect(page.locator("body")).toContainText(`Booker Room ${stamp}`);
  } finally {
    if (showId) await cmd("shows.drop", { id: showId });
    await archiveShared(page.request, "venues", v.id);
    await archiveShared(page.request, "promoters", pr.id);
  }
});

test("Undo in the booking toast puts the pitch back and returns to it; reduced motion has no confetti", async ({ page }) => {
  const cmd = await commands(page);
  const stamp = Date.now().toString(36);
  const v = await cmd("venues.create", { name: `Undo Room ${stamp}`, type: "club", address: { city: "Salida", state: "CO" }, region: "denver" });
  const p = await cmd("pitches.flag", { kind: "venue", id: v.id });
  await cmd("pitches.update", { id: p.id, patch: { dates: ["2031-09-13"] } });
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/signin");
    await page.getByTestId("dev-rudy").click();
    await expect(page).toHaveURL(/\/calendar$/);
    await page.goto(A(`/booking/pitches/${p.id}`));
    await page.getByTestId("booked-it").click();
    const submit = page.getByTestId("book-submit");
    await submit.click();
    await expect(page.getByTestId("booked-title")).toHaveText(`You booked Undo Room ${stamp}!`);
    await expect(page.getByTestId("confetti")).toHaveCount(0); // calmer: a gentle glow and still beams, no confetti
    await expect(page.getByTestId("stage-lights")).toBeAttached(); // the beams stay, still
    await page.getByTestId("toast").getByTestId("undo-button").click();
    await expect(page).toHaveURL(new RegExp(`/booking/pitches/${p.id}`));
    await expect(page.getByTestId("booked-it")).toBeVisible();
  } finally {
    await archiveShared(page.request, "venues", v.id);
  }
});
