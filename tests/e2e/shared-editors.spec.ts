import { test, expect, type Page } from "@playwright/test";
import { archiveShared } from "./archive";
import { A, FIRESTORE } from "./env";

// Approved editors for shared records (tenancy phase 1). The seed approves everyone in Nora Quill Band and makes Rudy a platform
// admin; Fern Valley Trio's Olga is not approved: on a shared venue she sees "Ask to edit" instead of the pencil, her own notes stay
// editable, and her request shows up on Rudy's Admin › Platform page.

const DOCS = `http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents`;
const OWNER = { authorization: "Bearer owner" };
const OTHER = (p: string) => `/artists/fern-valley-trio${p}`;

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

/** The seeded venue's id, read straight from the emulator. */
async function venueId(page: Page, name: string) {
  const res = await page.request.get(`${DOCS}/venues?pageSize=300`, { headers: OWNER });
  const docs = ((await res.json()) as { documents: { name: string; fields: { name?: { stringValue?: string } } }[] }).documents;
  const d = docs.find((x) => x.fields.name?.stringValue === name);
  if (!d) throw new Error(`no seeded venue ${name}`);
  return d.name.split("/").pop()!;
}

test("someone not approved sees Ask to edit on a shared venue, keeps their notes, and a platform admin sees the request", async ({ page, browser }) => {
  const id = await venueId(page, "Deep End");
  await signInAs(page, "olga");
  await page.goto(OTHER(`/booking/venues/${id}`));
  await expect(page.getByTestId("venue-page")).toBeVisible();
  const room = page.getByTestId("room-card");
  await expect(room.getByTestId("room-edit")).toHaveCount(0);
  await expect(page.getByTestId("venue-menu-merge")).toHaveCount(0);
  // her band's own notes on the room are still hers to change
  await expect(page.getByTestId("notes-private")).toContainText("Fern Valley loads in the side door.");
  await room.getByTestId("ask-to-edit").click();
  await expect(room.getByTestId("ask-to-edit-asked")).toBeVisible();

  const other = await browser.newContext();
  const rudy = await other.newPage();
  await signInAs(rudy, "rudy");
  await rudy.goto(A("/admin/platform"));
  await expect(rudy.getByTestId("platform-requests")).toContainText("Olga Park");
  await expect(rudy.getByTestId("platform-editors")).toContainText("Rudy");
  // Every artist is listed, with Suspend (not for the artist he's working in). Not pressed here: other specs use Fern Valley Trio.
  const artists = rudy.getByTestId("platform-artists");
  await expect(artists).toContainText("Fern Valley Trio");
  await expect(artists).toContainText("Nora Quill Band");
  await expect(artists.getByRole("button", { name: "Suspend" }).first()).toBeVisible();
  // Rudy can still change the room
  await rudy.goto(A(`/booking/venues/${id}`));
  await expect(rudy.getByTestId("room-card").getByTestId("room-edit")).toBeVisible();
  await other.close();
});

test("a band admin who runs nothing on Roadie archives a festival: it leaves their calendar and lists, other bands keep it, and it comes back", async ({ page, browser }) => {
  await signInAs(page, "olga");
  const name = `Archive Fest ${Date.now()}`;
  await page.goto(OTHER("/booking"));
  await page.getByTestId("booking-add-actions").click();
  await page.getByTestId("add-festival").click();
  await page.getByTestId("new-festival-name").fill(name);
  await page.getByTestId("new-festival-city").fill("Greeley");
  await page.getByTestId("new-festival-submit").click();
  await expect(page.getByTestId("festival-page")).toBeVisible();
  const url = page.url(), id = url.split("/").pop()!.split("?")[0];
  await page.getByTestId("add-edition").click();
  await page.getByTestId("new-edition-label").fill("2097");
  await page.getByTestId("new-edition-startDate").fill("2097-05-04");
  await page.getByTestId("new-edition-submit").click();
  await expect(page.getByTestId("festival-years")).toContainText("2097");
  const day = page.getByRole("button", { name: "2097-05-04" });
  await page.goto(OTHER("/calendar?m=2097-05"));
  await expect(day).toContainText(name);

  await page.goto(url);
  await page.getByTestId("festival-actions").click();
  await expect(page.getByTestId("festival-menu-remove-shared")).toHaveCount(0); // deleting for every band is not theirs
  await page.getByTestId("festival-menu-archive").click();
  await expect(page).toHaveURL(/\/booking/);
  await page.goto(OTHER("/calendar?m=2097-05"));
  await expect(day).toBeVisible();
  await expect(page.getByTestId("calendar-filter")).toBeVisible();
  await expect(day).not.toContainText(name);
  await page.goto(OTHER(`/booking/festivals?q=${encodeURIComponent(name)}`));
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await expect(page.getByTestId("bucket-festivals")).toHaveCount(0);

  // Another band still has it.
  const rudy = await (await browser.newContext()).newPage();
  await signInAs(rudy, "rudy");
  await rudy.goto(A("/calendar?m=2097-05"));
  await expect(rudy.getByRole("button", { name: "2097-05-04" })).toContainText(name);
  await rudy.context().close();

  await page.goto(url);
  await expect(page.getByTestId("festival-archived")).toContainText("You archived this festival for your band");
  await page.getByTestId("festival-unarchive").click();
  await expect(page.getByTestId("festival-archived")).toHaveCount(0);
  await page.goto(OTHER("/calendar?m=2097-05"));
  await expect(day).toContainText(name);
  await archiveShared(page.request, "festivals", id);
  const eds = ((await (await page.request.get(`${DOCS}/editions?pageSize=300`, { headers: OWNER })).json()) as { documents: { name: string; fields: { festivalId?: { stringValue?: string } } }[] }).documents;
  for (const e of eds.filter((x) => x.fields.festivalId?.stringValue === id)) await archiveShared(page.request, "editions", e.name.split("/").pop()!);
});
