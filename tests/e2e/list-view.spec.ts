import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { A, FIRESTORE } from "./env";

// Grid view on every list (UX slice 9): a desktop opens every list as the spreadsheet grid until the person switches; the choice,
// the columns' order and the grouping are remembered per person and page. The e2e seed starts everyone in the List (so the other
// specs read plain table rows); this spec clears Rudy's own list choice for its length and puts it back after.

const DOCS = `http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents`;
const OWNER = { authorization: "Bearer owner" };
type Fields = Record<string, unknown>;

async function uidOf(request: APIRequestContext, email: string) {
  const res = await request.get(`${DOCS}/users?pageSize=100`, { headers: OWNER });
  const docs = ((await res.json()) as { documents: { name: string; fields: { email?: { stringValue: string } } }[] }).documents;
  return docs.find((d) => d.fields.email?.stringValue === email)!.name.split("/").pop()!;
}
async function listViewsOf(request: APIRequestContext, uid: string): Promise<Fields | undefined> {
  const res = await request.get(`${DOCS}/userPrefs/${uid}`, { headers: OWNER });
  return res.ok() ? ((await res.json()) as { fields?: Fields }).fields?.listViews as Fields | undefined : undefined;
}
async function putListViews(request: APIRequestContext, uid: string, listViews: Fields | undefined) {
  const res = await request.patch(`${DOCS}/userPrefs/${uid}?updateMask.fieldPaths=listViews`, { headers: OWNER, data: { fields: listViews ? { listViews } : {} } });
  expect(res.ok()).toBeTruthy();
}
async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}
/** The x of a grid header: columns left to right. */
const x = async (page: Page, key: string) => (await page.getByTestId(`th-${key}`).boundingBox())!.x;

test.describe.configure({ mode: "serial" });

let uid: string;
let seeded: Fields | undefined;
test.beforeAll(async ({ request }) => {
  uid = await uidOf(request, "rudy@example.com");
  seeded = await listViewsOf(request, uid);
  await putListViews(request, uid, undefined);
});
test.afterAll(async ({ request }) => { await putListViews(request, uid, seeded); });

test("a desktop opens a list as the grid; switching to the list is remembered across a reload", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/songs"));
  await expect(page.getByTestId("sheet")).toBeVisible();
  await expect(page.getByTestId("list-view-grid")).toHaveAttribute("aria-pressed", "true");
  // The grid keeps the list's row testids and gives each cell its own, like the campaign sheet.
  const first = page.locator('tr[data-testid^="song-"]:not([data-testid^="song-pick"])').first();
  await expect(first).toContainText("Cottonwood");
  // One select control per row: the row number (the grid's), not also a Select column
  await expect(first.locator("input[type=checkbox]")).toHaveCount(0);
  await expect(page.getByTestId("th-sel")).toHaveCount(0);
  await expect(first.locator(".sheet-rownum")).toHaveCount(1);
  // the row numbers drive the bulk bar: two picked (shift-click) offer the merge
  await first.locator(".sheet-rownum").click();
  await page.locator('tr[data-testid^="song-"]:not([data-testid^="song-pick"])').nth(1).locator(".sheet-rownum").click({ modifiers: ["Shift"] });
  await expect(page.getByTestId("songs-selection")).toContainText("2 songs selected");
  await first.locator(".sheet-rownum").click();

  await page.getByTestId("list-view-list").click();
  await expect(page.getByTestId("sheet")).toHaveCount(0);
  await expect(page.getByTestId("songs-list").locator("table.dt")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("songs-list").locator("table.dt")).toBeVisible();
  await expect(page.getByTestId("sheet")).toHaveCount(0);
  // Another page keeps its own default; this one stays in the list until the person switches back.
  await page.goto(A("/shows"));
  await expect(page.getByTestId("list-view-grid")).toHaveAttribute("aria-pressed", "true");
  await page.goto(A("/songs"));
  await page.getByTestId("list-view-grid").click();
  await page.reload();
  await expect(page.getByTestId("sheet")).toBeVisible();
});

test("move a column with the header menu's Move left and Move right; the order is kept across a reload", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/songs"));
  await expect(page.getByTestId("sheet")).toBeVisible();
  expect(await x(page, "key")).toBeLessThan(await x(page, "bpm"));
  await page.getByTestId("col-menu-bpm").click();
  await page.getByTestId("col-left-bpm").click();
  await expect.poll(async () => (await x(page, "bpm")) < (await x(page, "key"))).toBeTruthy();
  await page.reload();
  await expect(page.getByTestId("sheet")).toBeVisible();
  expect(await x(page, "bpm")).toBeLessThan(await x(page, "key"));
  // The Columns menu lists the same order, and a ticked-off column leaves the grid.
  await page.getByTestId("list-columns").click();
  await page.getByTestId("column-len").click();
  await expect(page.getByTestId("th-len")).toHaveCount(0);
  await page.getByTestId("column-len").click();
  await expect(page.getByTestId("th-len")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("list-columns-panel")).toHaveCount(0);
  // Move it back.
  await page.getByTestId("col-menu-bpm").click();
  await page.getByTestId("col-right-bpm").click();
  await expect.poll(async () => (await x(page, "key")) < (await x(page, "bpm"))).toBeTruthy();
});

test("drag a column header onto another to move it, and Alt+Arrow on the Columns menu's handle", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/songs"));
  await expect(page.getByTestId("sheet")).toBeVisible();
  await page.getByTestId("th-bpm").dragTo(page.getByTestId("th-status"));
  await expect.poll(async () => (await x(page, "bpm")) < (await x(page, "status"))).toBeTruthy();
  await page.getByTestId("list-columns").click();
  await page.getByTestId("column-handle-bpm").focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(async () => (await x(page, "status")) < (await x(page, "bpm"))).toBeTruthy();
  // Back to the page's order for the next test: status, key, bpm.
  await page.getByTestId("column-handle-bpm").focus();
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await x(page, "key")) < (await x(page, "bpm"))).toBeTruthy();
});

test("Group by puts rows under bands and is remembered", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/songs?tab=unlinked"));
  await expect(page.getByTestId("sheet")).toBeVisible();
  await page.getByTestId("list-group").click();
  await page.getByTestId("group-key").check();
  await expect(page.locator('[data-testid^="band-"][data-testid$="-count"], [data-testid^="band-count-"]').first()).toBeVisible();
  const bands = await page.locator('tr.band').count();
  expect(bands).toBeGreaterThan(1);
  await page.reload();
  await expect(page.locator("tr.band").first()).toBeVisible();
  expect(await page.locator("tr.band").count()).toBe(bands);
  // A band folds, and None brings the plain grid back.
  await page.locator('[data-testid^="band-fold-"]').first().click();
  await page.getByTestId("list-group").click();
  await page.getByTestId("group-none").check();
  await expect(page.locator("tr.band")).toHaveCount(0);
});

test("a grid cell edits in place through the record's own command, with Undo", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/songs"));
  const row = page.locator('tr[data-testid^="song-"]:not([data-testid^="song-pick"])').filter({ hasText: "Cottonwood" });
  const key = row.locator('td[data-testid$="-key"]');
  const before = (await key.innerText()).trim();
  await key.click();
  await page.keyboard.press("Enter");
  await page.keyboard.type("C#m");
  await page.keyboard.press("Enter");
  await expect(key).toHaveText("C#m");
  await expect(page.getByText("Saved Key on Cottonwood")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(key).toHaveText(before);
});

test("one toolbar sits right above every grid: filters left; count, Group, Columns and the view toggle right", async ({ page }) => {
  await signInAs(page, "rudy");
  for (const path of ["/songs", "/shows", "/booking/venues"]) {
    await page.goto(A(path));
    const tools = page.getByTestId("list-tools");
    await expect(tools).toBeVisible();
    await expect(page.getByTestId("sheet")).toBeVisible();
    const right = tools.locator(".lv-right");
    await expect(right.getByTestId("list-count")).toContainText(/\d+ /);
    await expect(right.getByTestId("list-group")).toContainText("Group:");
    await expect(right.getByTestId("list-columns")).toBeVisible();
    await expect(right.getByTestId("list-view-grid")).toBeVisible();
    // The filters are on the left, in the same row, and the grid starts right under the toolbar.
    const t = (await tools.boundingBox())!, left = (await tools.locator(".lv-left").boundingBox())!, r = (await right.boundingBox())!;
    expect(left.y).toBeLessThan(t.y + t.height);
    expect(r.x).toBeGreaterThan(left.x);
    expect(Math.abs(r.y - left.y)).toBeLessThan(t.height);
    const grid = (await tools.locator("xpath=following-sibling::*[1]").boundingBox())!; // the grid's frame (its cell bar and table)
    expect(grid.y - (t.y + t.height)).toBeLessThan(24);
    expect(grid.y).toBeGreaterThanOrEqual(t.y + t.height);
  }
  // A dropdown is as wide as its options, never the whole row.
  await page.goto(A("/booking/venues"));
  await expect(page.getByTestId("venue-pitching-filter")).toBeVisible();
  await expect.poll(async () => (await page.getByTestId("venue-pitching-filter").boundingBox())?.width ?? 9999).toBeLessThan(320); // the toolbar remounts when the list finishes loading
  // Nothing grid-related lives in the page header: the campaign pages' toggle is in the toolbar too.
  await page.goto(A("/booking/campaigns/ongoing"));
  await expect(page.getByTestId("list-tools").getByTestId("view-sheet")).toBeVisible();
  await expect(page.getByTestId("page-header").getByTestId("view-sheet")).toHaveCount(0);
  await expect(page.getByTestId("list-tools").getByTestId("list-group")).toContainText("Group:");
  await expect(page.getByTestId("contact-filter")).toBeVisible();
  const contact = (await page.getByTestId("contact-filter").boundingBox())!;
  expect(contact.width).toBeLessThan(320);
});
