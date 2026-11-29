import { test, expect, type Page } from "@playwright/test";
import { A } from "./env";

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

async function openContact(page: Page, name: string) {
  await page.goto(A("/contacts"));
  await page.getByTestId("contacts-search").fill(name.split(" ")[0].toLowerCase());
  await page.getByTestId(/^contact-full-/).filter({ hasText: name }).click();
  await expect(page.getByTestId("contact-page")).toBeVisible();
}

test("Who knows them on a contact draws Booking → Network: us → who we know → where they get us, one member at a time", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/booking/network"));
  await expect(page.getByTestId("band-network-empty")).toBeVisible();

  // Nora knows Anika (Riverbend Music Fest's producer); Rudy knows Desmond (Heron Theatre and Front Range Presents).
  await openContact(page, "Anika Shah");
  await expect(page.getByTestId("known-by")).toHaveCount(0); // only once We know them is on
  await page.getByTestId("we-know").click();
  await expect(page.getByTestId("we-know")).toHaveAttribute("data-on", "1");
  const who = page.getByTestId("known-by");
  await who.getByRole("button", { name: "Nora", exact: true }).click();
  await expect(who.getByRole("button", { name: "Nora", exact: true })).toHaveAttribute("aria-pressed", "true");
  await openContact(page, "Desmond Webb");
  await page.getByTestId("we-know").click();
  await page.getByTestId("known-by").getByRole("button", { name: "Rudy", exact: true }).click();
  await expect(page.getByTestId("known-by").getByRole("button", { name: "Rudy", exact: true })).toHaveAttribute("aria-pressed", "true");

  await page.goto(A("/booking"));
  await page.getByTestId("booking-seg-network").click();
  await expect(page).toHaveURL(/\/booking\/network$/);
  const map = page.getByTestId("band-network-diagram");
  await expect(map.getByTestId(/^band-net-member-/)).toHaveText(["Nora", "Rudy"]);
  await expect(map.getByTestId(/^band-net-contact-/)).toHaveText(["Anika Shah", "Desmond Webb"]);
  await expect(map.getByTestId(/^band-net-festival-/)).toHaveText("Riverbend Music Fest");
  await expect(map.getByTestId(/^band-net-venue-/)).toHaveText("Heron Theatre");
  await expect(map.getByTestId(/^band-net-promoter-/)).toHaveText("Front Range Presents");
  // Heron Theatre has Desmond as its contact: nothing to ask an intro for.
  await expect(page.getByTestId("band-network-intros")).toContainText("Ask for an intro (0)");

  await page.getByTestId("band-network-who").getByRole("button", { name: "Nora", exact: true }).click();
  await expect(map.getByTestId(/^band-net-member-/)).toHaveText(["Nora"]);
  await expect(map.getByTestId(/^band-net-contact-/)).toHaveText(["Anika Shah"]);
  await expect(map.getByTestId(/^band-net-venue-/)).toHaveCount(0);
  await page.getByTestId("band-network-who-all").click();
  await expect(map.getByTestId(/^band-net-member-/)).toHaveCount(2);

  // Unmarking clears the names too, so other specs see both as before.
  for (const name of ["Anika Shah", "Desmond Webb"]) {
    await openContact(page, name);
    await page.getByTestId("we-know").click();
    await expect(page.getByTestId("we-know")).toHaveAttribute("data-on", "0");
  }
  await page.goto(A("/booking/network"));
  await expect(page.getByTestId("band-network-empty")).toBeVisible();
});
