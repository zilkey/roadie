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

test("a festival-year pitch shows the festival's contacts on Pitch and Festival details; the plus adds one and the pencil edits it", async ({ page }) => {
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
    await page.getByTestId("contact-add-new").check();
    await page.getByTestId("contact-form-name").fill(name);
    await page.getByTestId("contact-form-title").fill("Talent buyer");
    await page.getByTestId("contact-form-emails").fill(`fest${stamp}@example.com`);
    await page.getByTestId("contact-form-phones").fill("(303) 555-0142");
    const created = page.waitForResponse((r) => r.url().endsWith("/api/commands/contacts.create"));
    await page.getByTestId("contact-add-submit").click();
    made.push(((await (await created).json()) as { result: { id: string } }).result.id);

    const row = card.getByTestId(`contact-${name}`);
    await expect(row).toContainText("Talent buyer");
    await expect(row.getByRole("link", { name: `fest${stamp}@example.com` })).toHaveAttribute("href", `mailto:fest${stamp}@example.com`);
    await expect(row.getByRole("link", { name: "(303) 555-0142" })).toHaveAttribute("href", "tel:+13035550142");
    // Email writes it on this pitch
    await expect(row.getByTestId(`contact-email-${name}`)).toHaveAttribute("href", new RegExp(`target=festival:${f.id}&to=${made[0]}&pitch=${p.id}`));

    await page.getByTestId("place-tab-details").click();
    await expect(page.getByTestId("edition-notes-card")).toBeVisible();
    await expect(page.getByTestId("place-contacts").getByTestId(`contact-${name}`)).toContainText("(303) 555-0142");

    // The pencil edits the person right here (Jeff, 2026-12-16): add a second phone, change the email; it autosaves, Done closes it.
    const details = page.getByTestId("place-contacts");
    await details.getByTestId(`contact-edit-${name}`).click();
    const saved = page.waitForResponse((r) => r.url().endsWith("/api/commands/contacts.update") && r.ok());
    await details.getByTestId("contact-row-edit-phones").fill("(303) 555-0142, (970) 555-0199");
    await details.getByTestId("contact-row-edit-emails").fill(`fest-new${stamp}@example.com`);
    await details.getByTestId("contact-row-edit-emails").blur();
    await saved;
    await details.getByTestId("contact-row-edit-done").click();
    const edited = details.getByTestId(`contact-${name}`);
    await expect(edited.getByRole("link", { name: "(970) 555-0199" })).toHaveAttribute("href", "tel:+19705550199");
    await expect(edited.getByRole("link", { name: `fest-new${stamp}@example.com` })).toBeVisible();
    await expect(edited).not.toContainText(`fest${stamp}@example.com`);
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
    await expect(room.getByRole("link", { name: `room${stamp}@example.com` })).toHaveAttribute("href", `mailto:room${stamp}@example.com`);
    await expect(room.getByRole("link", { name: "(303) 555-0143" })).toHaveAttribute("href", "tel:+13035550143");
    await expect(room.getByTestId("contact-role-booking")).toHaveAttribute("aria-pressed", "true");
    await expect(card).not.toContainText("Promo Person");

    await page.goto(A(`/booking/pitches/${pp.id}`));
    const promo = card.getByTestId(`contact-Promo Person ${stamp}`);
    await expect(promo.getByRole("link", { name: "(303) 555-0144" })).toHaveAttribute("href", "tel:+13035550144");
    await expect(promo.getByTestId("contact-role-booking")).toHaveCount(0); // roles are a venue's
  } finally {
    for (const id of [pv.id, pp.id]) await cmd("pitches.remove", { id });
    for (const id of [c1.id, c2.id]) await cmd("contacts.remove", { id });
    await archiveShared(page.request, "venues", v.id);
    await archiveShared(page.request, "promoters", pr.id);
  }
});
