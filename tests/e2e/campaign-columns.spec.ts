import { test, expect, type Page } from "@playwright/test";
import { A, APP, AUTH, FIRESTORE, ARTIST_SLUG } from "./env";
import { archiveShared } from "./archive";
import { fmtDate } from "./dates";

/** A campaign's own columns (Jeff, 2026-11-28): ⋮ → Columns ticks and orders them, saved on the campaign. */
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

test("campaign columns: Applications open and Apply by on a festivals campaign, ordered, kept on the campaign", async ({ page }) => {
  const cmd = await commands(page);
  const stamp = Date.now().toString(36);
  const c = await cmd("campaigns.create", { name: `Columns ${stamp}` });
  const f = await cmd("festivals.create", { name: `Columnfest ${stamp}`, type: "festival", address: { city: "Salida", state: "CO" } });
  const e = await cmd("editions.create", { festivalId: f.id, year: 2027, label: "2027", appOpens: { date: "2026-12-01", sure: "confirmed" }, appDeadline: { date: "2027-01-15", sure: "estimated" } });
  const p = await cmd("pitches.flag", { kind: "edition", id: e.id, campaignId: c.id });
  try {
    await page.goto("/signin");
    await page.getByTestId("dev-rudy").click();
    await expect(page).toHaveURL(/\/calendar$/);
    await page.goto(A(`/booking/campaigns/${c.id}`));
    const heads = page.getByTestId("pitch-list").locator("thead th:not(.flag)");
    await expect(heads).toHaveText(["Name", "Initial email", "Follow-up", "Status", "Next step"]);

    await page.getByTestId("campaign-more-actions").click();
    await page.getByTestId("campaign-columns").click();
    const dialog = page.getByTestId("campaign-columns-dialog");
    await dialog.getByTestId("column-appOpens").check();
    await expect(heads).toHaveText(["Name", "Initial email", "Follow-up", "Status", "Next step", "Applications open"]);
    await dialog.getByTestId("column-applyBy").check();
    await expect(dialog.getByTestId("column-up-applyBy")).toBeEnabled();
    for (let i = 0; i < 4; i++) {
      await dialog.getByTestId("column-up-appOpens").click();
      await expect(heads.nth(4 - i)).toHaveText("Applications open");
    }
    for (let i = 0; i < 4; i++) {
      await dialog.getByTestId("column-up-applyBy").click();
      await expect(heads.nth(5 - i)).toHaveText("Apply by");
    }
    await expect(dialog.getByTestId("column-up-appOpens")).toBeDisabled();
    await dialog.getByTestId("column-followUp").uncheck();
    await dialog.getByTestId("campaign-columns-done").click();
    await expect(dialog).toBeHidden();

    const want = ["Name", "Applications open", "Apply by", "Initial email", "Status", "Next step"];
    await expect(heads).toHaveText(want);
    await expect(page.getByTestId(`app-opens-${e.id}`)).toHaveText(fmtDate("2026-12-01"));
    await expect(page.getByTestId(`apply-by-${e.id}`)).toHaveText(/Jan 15.*\(est\.\)/);
    await page.reload();
    await expect(heads).toHaveText(want);
  } finally {
    await cmd("pitches.move", { id: p.id, status: "dropped" });
    await cmd("campaigns.close", { id: c.id });
    await archiveShared(page.request, "editions", e.id);
    await archiveShared(page.request, "festivals", f.id);
  }
});
