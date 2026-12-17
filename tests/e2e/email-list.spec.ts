import { test, expect, type Locator, type Page } from "@playwright/test";
import { A, KIT } from "./env";

// The Email list page with Kit connected (fakes/fake-kit): the band's Kit account as a spreadsheet, live. Without Kit: fans.spec.ts.
// The connection is made and dropped here, because the other specs expect a band without Kit.
test.describe.configure({ mode: "serial" });

interface Sub { id: number; email_address: string; first_name: string | null; state: string; forms?: number[]; fields: Record<string, string | null> }
const inKit = async (page: Page, email: string): Promise<Sub | undefined> => ((await (await page.request.get(`${KIT}/__state`)).json()) as { subscribers: Sub[] }).subscribers.find((s) => s.email_address === email);
const tell = (page: Page, what: string, data: unknown) => page.request.post(`${KIT}/${what}`, { data });

async function signIn(page: Page) {
  await page.goto("/signin");
  await page.getByTestId("dev-rudy").click();
  await expect(page).toHaveURL(/\/calendar$/);
}
async function open(page: Page) {
  await signIn(page);
  await page.getByTestId("topbar").getByTestId("tab-emailList").click();
  await expect(page.getByTestId("page-title")).toHaveText("Email list");
  await expect(page.getByTestId("sheet")).toBeVisible();
}
const row = (page: Page, text: string) => page.getByTestId("sheet").locator("tbody tr", { hasText: text });
const cell = (page: Page, text: string, col: string) => row(page, text).locator(`[data-testid$="-${col}"]`);

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await tell(page, "__reset", {});
  await tell(page, "__subscribers", { subscribers: [
    { email: "ann@kit.example", first_name: "Ann", fields: { last_name: "Lee", zip: "80302", notes: "Met at the Creamery" } },
    { email: "bo@kit.example", first_name: "Bo", fields: { zip: "80026" } },
    { email: "cy@kit.example", state: "cancelled" },
  ] });
  await signIn(page);
  await page.goto(A("/website?tab=forms"));
  await page.getByTestId("site-kit-key").fill("kit_e2e_key_list");
  await page.getByTestId("site-kit-connect").click();
  await expect(page.getByTestId("site-kit")).toContainText("Connected to Kit");
  await page.close();
});
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await signIn(page);
  await page.goto(A("/website?tab=forms"));
  await page.getByTestId("site-kit-disconnect").click();
  await expect(page.getByTestId("site-kit-key")).toBeVisible();
  await tell(page, "__reset", {});
  await page.close();
});

test("everyone in Kit with every custom field; search looks everywhere; a header sorts", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("sheet").locator("thead")).toContainText(/Email.*First name.*Last name.*Zip.*Notes.*Status.*Added/);
  await expect(page.getByTestId("email-list")).toContainText("3 people, 2 getting your emails");
  await expect(row(page, "ann@kit.example")).toContainText("Met at the Creamery");
  await expect(row(page, "cy@kit.example")).toContainText("Unsubscribed");
  const search = page.getByTestId("email-list-search");
  await search.fill("creamery LEE");
  await expect(page.getByTestId("email-list-count")).toHaveText("1 of 3");
  await expect(row(page, "ann@kit.example")).toBeVisible();
  await expect(row(page, "bo@kit.example")).toHaveCount(0);
  await search.fill("zzz");
  await expect(page.getByTestId("email-list-empty")).toContainText("Nobody matches “zzz”");
  await search.fill("");
  await expect(page).toHaveURL(/\/email-list$/); // what was searched for is never in the address
  await page.getByTestId("col-f:zip").click();
  await expect(page.getByTestId("sheet").locator("tbody tr").first()).toContainText("bo@kit.example");
});

test("add someone: type, Tab, Enter, and the boxes are ready for the next; someone already there is shown, not changed", async ({ page }) => {
  await open(page);
  await page.getByTestId("email-add-email").click();
  await page.keyboard.type("dee@kit.example");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Dee");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Diaz");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("email-add-note")).toHaveText("Added dee@kit.example.");
  await expect(page.getByTestId("email-add-email")).toHaveValue("");
  await expect(page.getByTestId("email-add-email")).toBeFocused();
  await expect(page.getByTestId("sheet").locator("tbody tr").first()).toContainText("dee@kit.example"); // newest first
  const dee = await inKit(page, "dee@kit.example");
  expect([dee?.state, dee?.first_name, dee?.fields.last_name]).toEqual(["active", "Dee", "Diaz"]);

  await page.keyboard.type("not an address");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("email-add-note")).toContainText("doesn't look like an email");
  await page.getByTestId("email-add-email").fill("ann@kit.example");
  await page.getByTestId("email-add-first-name").fill("Somebody");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("email-add-note")).toContainText("already on the list");
  await expect(page.getByTestId("email-list-count")).toHaveText("1 of 4");
  expect((await inKit(page, "ann@kit.example"))?.first_name).toBe("Ann");
  await page.getByTestId("email-add-email").fill("cy@kit.example");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("email-add-note")).toContainText("unsubscribed, so they can't be added back");
});

test("click a cell and type: it saves to Kit, Undo puts it back, and a refused address says why", async ({ page }) => {
  await open(page);
  await cell(page, "bo@kit.example", "f:notes").click();
  await page.keyboard.type("Plays banjo");
  await page.keyboard.press("Enter");
  await expect(cell(page, "bo@kit.example", "f:notes")).toHaveText("Plays banjo");
  await expect.poll(async () => (await inKit(page, "bo@kit.example"))?.fields.notes).toBe("Plays banjo");
  expect((await inKit(page, "bo@kit.example"))?.fields.zip).toBe("80026");
  await page.getByTestId("undo-button").click();
  await expect(cell(page, "bo@kit.example", "f:notes")).toHaveText("");
  await expect.poll(async () => (await inKit(page, "bo@kit.example"))?.fields.notes).toBe(null);

  await cell(page, "bo@kit.example", "email").dblclick();
  await page.getByTestId("cell-editor-input").fill("ann@kit.example");
  await page.keyboard.press("Enter");
  await expect(page.locator("td.st-failed")).toHaveText("bo@kit.example");
  await page.locator("td.st-failed").click();
  await expect(page.getByTestId("cell-failed")).toContainText("Someone else on the list has that address");
  await page.reload();
  await expect(row(page, "bo@kit.example")).toBeVisible();
});

test("picking an Email cell leaves it in its column, beside the row number, scrolled sideways too", async ({ page }) => {
  await open(page);
  await page.setViewportSize({ width: 900, height: 800 }); // narrow enough that the sheet scrolls sideways
  const email = cell(page, "bo@kit.example", "email");
  const left = async (l: Locator) => Math.round((await l.boundingBox())!.x);
  const lined = async () => expect.poll(async () => (await left(email)) - (await left(page.getByTestId("sheet").locator("thead th.frz")))).toBe(0);
  await email.click();
  await expect(email).toHaveClass(/\bon\b/);
  await lined();
  const before = await left(email);
  const scrolled = await page.locator(".sheet-scroll").evaluate((el) => { el.scrollLeft = 200; return el.scrollLeft; });
  expect(scrolled).toBeGreaterThan(0);
  await lined();
  expect(await left(email)).toBe(before);
});

test("a new column; one with a few repeated answers offers them, and still takes a new one", async ({ page }) => {
  await open(page);
  await page.getByTestId("email-list-new-column").click();
  await page.getByTestId("email-list-column-name").fill("House concert");
  await page.getByTestId("email-list-column-ok").click();
  await expect(page.getByTestId("col-f:house_concert")).toBeVisible();
  await expect(page.getByTestId("email-add-house_concert")).toBeVisible();
  for (const who of ["ann@kit.example", "bo@kit.example", "dee@kit.example"]) {
    await cell(page, who, "f:house_concert").click();
    await page.keyboard.type("Yes");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await inKit(page, who))?.fields.house_concert).toBe("Yes");
  }
  await cell(page, "bo@kit.example", "f:house_concert").dblclick();
  await expect(page.getByTestId("cell-option-Yes")).toBeVisible();
  await page.keyboard.type("Maybe");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await inKit(page, "bo@kit.example"))?.fields.house_concert).toBe("Maybe");
});

test("Unsubscribe is done at once with Undo (Kit is told a minute later), and Resubscribe asks before Kit emails anyone; people who signed up in Roadie and aren't in Kit are pointed out", async ({ page }) => {
  await open(page);
  // Unsubscribed at once on the page; Kit isn't told yet, so Undo never reaches Kit.
  await cell(page, "dee@kit.example", "leave").getByRole("link").click();
  await expect(page.getByTestId("email-list-leave-dialog")).toContainText("Unsubscribe Dee (dee@kit.example)?");
  await expect(page.getByTestId("email-list-leave-dialog")).toContainText("Kit only lets them back in if they confirm by email");
  await expect(page.getByTestId("email-list-leave-cancel")).toBeFocused();
  await page.getByTestId("email-list-leave-cancel").click(); // asks first: Cancel changes nothing
  await expect(cell(page, "dee@kit.example", "state")).not.toContainText("Unsubscribed");
  await expect(page.getByTestId("toast")).toHaveCount(0);
  await cell(page, "dee@kit.example", "leave").getByRole("link").click();
  await page.keyboard.press("Escape");
  await expect(cell(page, "dee@kit.example", "state")).not.toContainText("Unsubscribed");
  await cell(page, "dee@kit.example", "leave").getByRole("link").click();
  await page.getByTestId("email-list-leave-ok").click();
  await expect(page.getByTestId("toast-text")).toContainText("Unsubscribed dee@kit.example");
  await expect(cell(page, "dee@kit.example", "state")).toContainText("Unsubscribed");
  expect((await inKit(page, "dee@kit.example"))?.state).toBe("active");
  await page.getByTestId("undo-button").click();
  await expect(cell(page, "dee@kit.example", "state")).not.toContainText("Unsubscribed");
  expect((await inKit(page, "dee@kit.example"))?.state).toBe("active");
  expect((await inKit(page, "dee@kit.example"))?.forms).toEqual([]);
  // Reloading shows an unsubscribe Kit hasn't heard of yet as unsubscribed; the Unsubscribed filter lists them.
  await cell(page, "dee@kit.example", "leave").getByRole("link").click();
  await page.getByTestId("email-list-leave-ok").click();
  await expect(cell(page, "dee@kit.example", "state")).toContainText("Unsubscribed");
  await page.reload();
  await expect(page.getByTestId("sheet")).toBeVisible();
  await expect(cell(page, "dee@kit.example", "state")).toContainText("Unsubscribed");
  await page.getByTestId("email-list-filter-unsubscribed").click();
  await expect(row(page, "dee@kit.example")).toBeVisible();
  await expect(row(page, "ann@kit.example")).toHaveCount(0);
  // Resubscribe explains what it does before it does it; while Kit hasn't been told it just cancels the unsubscribe.
  await cell(page, "dee@kit.example", "leave").getByRole("link").click();
  await expect(page.getByTestId("email-list-resub")).toContainText("Kit puts them back on your list");
  await page.getByTestId("email-list-resub-cancel").click();
  await expect(row(page, "dee@kit.example")).toBeVisible();
  await cell(page, "dee@kit.example", "leave").getByRole("link").click();
  await page.getByTestId("email-list-resub-ok").click();
  await page.getByTestId("email-list-filter-all").click();
  await expect(cell(page, "dee@kit.example", "state")).not.toContainText("Unsubscribed");
  expect((await inKit(page, "dee@kit.example"))?.state).toBe("active");
  expect((await inKit(page, "dee@kit.example"))?.forms).toEqual([]);
  // Someone Kit has as unsubscribed themselves: Resubscribe is a confirm email, and says so.
  await tell(page, "__state", { email: "dee@kit.example", state: "cancelled" });
  await page.reload();
  await expect(page.getByTestId("sheet")).toBeVisible();
  await expect(cell(page, "dee@kit.example", "state")).toContainText("Unsubscribed · by them");
  await cell(page, "dee@kit.example", "leave").getByRole("link").click();
  await expect(page.getByTestId("email-list-resub")).toContainText("They unsubscribed themselves");
  await page.getByTestId("email-list-resub-ok").click();
  await expect.poll(async () => (await inKit(page, "dee@kit.example"))?.state).toBe("inactive");
  await expect(cell(page, "dee@kit.example", "state")).not.toContainText("Unsubscribed");

  // The seeded signups (Bo, Cy, Dee @example.com) aren't in Kit. Sending them is in tests/emulator/kit.test.ts: fans.spec.ts needs them unsent.
  await expect(page.getByTestId("email-list-waiting")).toContainText("aren’t on this list yet");
  await expect(page.getByTestId("email-list-send")).toBeEnabled();
});

test("Kit not answering says so, with Try again", async ({ page }) => {
  await signIn(page);
  await tell(page, "__fail", { path: "/v4/subscribers", status: 500 });
  await page.goto(A("/email-list"));
  await expect(page.getByTestId("error")).toContainText("Kit isn't working right now");
  await tell(page, "__fail", {});
  await page.getByTestId("email-list-retry").click();
  await expect(row(page, "ann@kit.example")).toBeVisible();
});
