import { test, expect, type Page } from "@playwright/test";
import { A, APP, AUTH, FIRESTORE, ARTIST_SLUG } from "./env";
import { archiveShared } from "./archive";

/** A pitch's page shows its place's contacts, with email and phone links (Ingrid, 2026-12-14): a festival year's are its festival's, on both tabs. */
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

test("a festival-year pitch shows the festival's contacts on Pitch and Festival details; the plus adds one and its cells edit in place", async ({ page }) => {
  const cmd = await commands(page);
  const stamp = Date.now().toString(36);
  const f = await cmd("festivals.create", { name: `Peoplefest ${stamp}`, type: "festival", address: { city: "Salida", state: "CO" } });
  const e = await cmd("editions.create", { festivalId: f.id, year: 2031, label: "2031" });
  const p = await cmd("pitches.flag", { kind: "edition", id: e.id });
  const made: string[] = [];
  try {
    await signIn(page);
    await page.goto(A(`/booking/pitches/${p.id}`));
    const card = page.getByTestId("place-contacts");
    await expect(card).toContainText("No one yet.");

    const name = `Fest Booker ${stamp}`;
    await card.getByTestId("contact-add").click();
    await expect(page.getByTestId("contact-add-dialog")).toContainText(`To Peoplefest ${stamp}`);
    await page.getByTestId("contact-add-new").click();
    await page.getByTestId("contact-form-name").fill(name);
    await page.getByTestId("contact-form-title").fill("Talent buyer");
    await page.getByTestId("contact-form-emails").fill(`fest${stamp}@example.com`);
    await page.getByTestId("contact-form-phones").fill("(303) 555-0142");
    const created = page.waitForResponse((r) => r.url().endsWith("/api/commands/contacts.create"));
    await page.getByTestId("contact-add-submit").click();
    made.push(((await (await created).json()) as { result: { id: string } }).result.id);

    const row = card.getByTestId(`contact-${name}`);
    await expect(row).toContainText("Talent buyer");
    await expect(row).toContainText(`fest${stamp}@example.com`);
    await expect(row).toContainText("(303) 555-0142");
    await expect(row.getByTestId(`contact-call-${name}`)).toHaveAttribute("href", "tel:+13035550142");
    // Email writes it on this pitch; Copy email is an icon button with a label, not a word.
    await expect(row.getByTestId(`contact-email-${name}`)).toHaveAttribute("href", new RegExp(`target=festival:${f.id}&to=${made[0]}&pitch=${p.id}`));
    await expect(row.getByRole("link", { name: `Email ${name}` })).toBeVisible();
    await expect(row.getByTestId("copy-email")).toHaveAccessibleName(`Copy ${name}'s email`);
    await expect(row.getByTestId("copy-email")).toHaveText("");
    // It is the grid, with no Group by and no Columns menu.
    await expect(card.getByTestId("sheet")).toBeVisible();
    await expect(card.getByTestId("list-group")).toHaveCount(0);
    await expect(card.getByTestId("list-columns")).toHaveCount(0);

    // Cells edit in place (Jeff, 2026-12-16: fix a phone or email right on a pitch): click, Enter, type, Enter.
    const phones = card.getByTestId(`cell-${made[0]}-phones`);
    await phones.click();
    await page.keyboard.press("Enter");
    await page.keyboard.type("(303) 555-0142, (970) 555-0199");
    const saved = page.waitForResponse((r) => r.url().endsWith("/api/commands/contacts.update") && r.ok());
    await page.keyboard.press("Enter");
    await saved;
    await expect(phones).toContainText("(970) 555-0199");
    // Headers sort.
    await card.getByTestId("col-name").click();
    await expect(row).toBeVisible();

    // A festival year's Details tab lists the same people in the same grid (one contacts component everywhere): edit an email in place.
    await page.getByTestId("place-tab-details").click();
    await expect(page.getByTestId("edition-notes-card")).toBeVisible();
    const details = page.getByTestId("place-contacts");
    await expect(details.getByTestId("sheet")).toBeVisible();
    await expect(details.getByTestId(`contact-${name}`)).toContainText("(970) 555-0199");
    const emails = details.getByTestId(`cell-${made[0]}-emails`);
    await emails.click();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(`fest-new${stamp}@example.com`);
    const saved2 = page.waitForResponse((r) => r.url().endsWith("/api/commands/contacts.update") && r.ok());
    await page.keyboard.press("Enter");
    await saved2;
    await expect(emails).toContainText(`fest-new${stamp}@example.com`);
    await expect(emails).not.toContainText(`fest${stamp}@example.com`);
  } finally {
    for (const id of made) await cmd("contacts.remove", { id });
    await cmd("pitches.remove", { id: p.id });
    await archiveShared(page.request, "editions", e.id);
    await archiveShared(page.request, "festivals", f.id);
  }
});

test("venue and promoter pitches show their place's contacts; a venue's have their roles", async ({ page }) => {
  const cmd = await commands(page);
  const stamp = Date.now().toString(36);
  const v = await cmd("venues.create", { name: `People Room ${stamp}`, type: "club", address: { city: "Salida", state: "CO" }, region: "denver" });
  const pr = await cmd("promoters.create", { name: `People Presents ${stamp}`, kind: "promoter" });
  const c1 = await cmd("contacts.create", { name: `Room Booker ${stamp}`, emails: [`room${stamp}@example.com`], phones: ["+13035550143"], attachTo: { kind: "venues", id: v.id } });
  await cmd("contacts.setRoles", { contactId: c1.id, venueId: v.id, roles: ["booking"] });
  const c2 = await cmd("contacts.create", { name: `Promo Person ${stamp}`, emails: [], phones: ["+13035550144"], attachTo: { kind: "promoters", id: pr.id } });
  const pv = await cmd("pitches.flag", { kind: "venue", id: v.id });
  const pp = await cmd("pitches.flag", { kind: "promoter", id: pr.id });
  try {
    await signIn(page);
    const card = page.getByTestId("place-contacts");
    await page.goto(A(`/booking/pitches/${pv.id}`));
    const room = card.getByTestId(`contact-Room Booker ${stamp}`);
    await expect(room).toContainText(`room${stamp}@example.com`);
    await expect(room).toContainText("(303) 555-0143");
    await expect(room.getByTestId(`contact-call-Room Booker ${stamp}`)).toHaveAttribute("href", "tel:+13035550143");
    await expect(room.getByTestId("contact-role-booking")).toHaveAttribute("aria-pressed", "true");
    await expect(card).not.toContainText("Promo Person");

    await page.goto(A(`/booking/pitches/${pp.id}`));
    const promo = card.getByTestId(`contact-Promo Person ${stamp}`);
    await expect(promo).toContainText("(303) 555-0144");
    await expect(promo.getByTestId(`contact-call-Promo Person ${stamp}`)).toHaveAttribute("href", "tel:+13035550144");
    await expect(promo.getByTestId("contact-role-booking")).toHaveCount(0); // roles are a venue's
  } finally {
    for (const id of [pv.id, pp.id]) await cmd("pitches.remove", { id });
    for (const id of [c1.id, c2.id]) await cmd("contacts.remove", { id });
    await archiveShared(page.request, "venues", v.id);
    await archiveShared(page.request, "promoters", pr.id);
  }
});
