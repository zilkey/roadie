import { test, expect, type Page } from "@playwright/test";
import { A, DRIVE, openTab } from "./env";

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}
const idFromUrl = (page: Page, seg: string) => page.url().split(`/${seg}/`)[1].split(/[/?]/)[0];

test.beforeEach(async ({ request }) => { await request.post(`${DRIVE}/__reset`); }); // fake Drive state outlives runs

// The seed has one release, Wild Hearts LP, on the release project of the same name: ten tracks in two sides, a couple of mixes on Low Light, a cover, and money.
test("Releases sits next to Songs; the index shows the seeded release with its tracks, release and money", async ({ page }) => {
  await signInAs(page, "rudy");
  await openTab(page, "releases");
  await expect(page.getByTestId("releases-page")).toBeVisible();
  const row = page.locator('[data-testid^="release-row-"]', { hasText: "Wild Hearts LP" });
  await expect(row.getByTestId("release-progress")).toHaveText(/Tracked 10\/10 · Mixed \d+\/10 · Mastered \d+\/10/);
  await expect(row).toContainText("10 · ");
  await expect(row).toContainText("Mar 6, 2027");
  await row.getByTestId("release-title").click();
  await expect(page.getByTestId("release-page")).toBeVisible();
  await expect(page.getByTestId("page-title")).toContainText("Wild Hearts LP");
  await expect(page.getByTestId("release-meta")).toContainText("10 tracks");
  await expect(page.getByTestId("release-progress")).toHaveText(/Tracked 10\/10 · Mixed \d+\/10 · Mastered \d+\/10/);
  await expect(page.getByTestId("release-spent")).toBeVisible();
  // the tracklist has two sides and the latest mix per track
  await expect(page.getByTestId("side-A")).toBeVisible();
  await expect(page.getByTestId("side-B")).toBeVisible();
  const lowLight = page.locator('[data-testid^="track-row-"]', { hasText: "Low Light" });
  await expect(lowLight.getByTestId("track-mix")).toHaveText("v2 · approved");
  await expect(lowLight.getByTestId("track-status")).toHaveText("Mixed");
});

// Names carry a stamp so a retry (or a rerun on the same data) never meets a first attempt's release or setlist.
const STAMP = Date.now().toString(36);
const SET_NAME = `Release set ${STAMP}`, REL_NAME = `Night Shift EP ${STAMP}`, REL_RENAMED = `Night Shift ${STAMP}`;

test("a new release from a setlist template gets its own project; tracks are added, broken into sides and reordered", async ({ page }) => {
  await signInAs(page, "rudy");
  // a setlist template to start from
  await page.goto(A("/setlists"));
  await page.getByTestId("page-header").getByTestId("new-setlist-open").click();
  await page.getByTestId("new-setlist-name").fill(SET_NAME);
  await page.getByTestId("new-setlist").click();
  await expect(page.getByTestId("setlist-page")).toBeVisible();
  for (const title of ["Kerosene · Em", "Gold Hour · D"]) {
    await page.getByTestId("add-song-select").selectOption({ label: title });
    await page.getByTestId("add-song-item").click();
    await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved");
  }

  await openTab(page, "releases");
  await page.getByTestId("add-release-btn").click(); // New creates a draft and opens its page
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  await expect(page.getByTestId("create-release")).toBeDisabled(); // a draft needs a real title
  await page.getByTestId("field-title-input").fill(REL_NAME);
  await page.getByTestId("field-title-input").press("Enter");
  await page.getByTestId("release-kind").click();
  await page.getByTestId("release-kind-input").selectOption("ep");
  await expect(page.getByTestId("release-kind-input")).toHaveCount(0); // a select commits on change and closes; Enter would race the re-render
  // the release folder is picked on the page, from anywhere in Drive: by name, with Change, or by pasting a link
  await page.getByTestId("connect-folder-btn").click();
  await page.getByTestId("release-drive-q").fill("Rehearsal");
  await page.getByTestId("release-drive-search").click();
  await page.getByTestId("release-drive-hit-Rehearsal recordings").getByTestId("release-drive-choose").click();
  await expect(page.getByTestId("release-folder-link")).toContainText("Rehearsal recordings");
  await page.getByTestId("release-folder-change").click();
  await page.getByTestId("release-drive-q").fill("https://drive.google.com/drive/folders/fake-folder-demos?usp=sharing");
  await page.getByTestId("release-drive-search").click();
  await expect(page.getByTestId("release-folder-link")).toContainText("Demos");
  await page.getByTestId("create-release").click();
  await expect(page.getByTestId("draft-badge")).toHaveCount(0);
  await expect(page.getByTestId("release-page")).toBeVisible();
  const releaseId = idFromUrl(page, "releases");
  await expect(page.getByTestId("page-title")).toContainText(REL_NAME);
  // no status of its own, no tracks yet; the folder is the one picked
  await expect(page.getByTestId("release-status-select")).toHaveCount(0);
  await expect(page.getByTestId("tracklist")).toContainText("No tracks yet");
  await expect(page.getByTestId("release-folder-link")).toContainText("Demos");

  // the tracklist comes after creating: from the setlist, in its order
  const rows = page.locator('[data-testid^="track-row-"]');
  await page.getByTestId("add-setlist-btn").click();
  await expect(page.getByTestId("add-tracks-dialog")).toBeVisible();
  await page.getByTestId("pick-setlist").selectOption({ label: SET_NAME });
  await page.getByTestId("add-tracks-submit").click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Kerosene");
  await expect(rows.nth(1)).toContainText("Gold Hour");

  // add two more songs; Glass Coast is on the other release too (a release is per record, so it's offered)
  await page.getByTestId("track-song-search").fill("coast");
  await page.getByTestId("song-search-option").filter({ hasText: "Glass Coast" }).click();
  await expect(rows).toHaveCount(3);
  await page.getByTestId("track-song-search").fill("cotton");
  await page.getByTestId("track-song-search").press("Enter");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(2)).toContainText("Glass Coast");
  await expect(rows.nth(3)).toContainText("Cottonwood");

  // Side B starts at track 3
  await page.getByTestId("side-break-btn").click();
  await page.getByTestId("side-break-at").selectOption({ index: 1 });
  await page.getByTestId("side-break-submit").click();
  await expect(page.getByTestId("side-A")).toBeVisible();
  await expect(page.getByTestId("side-B")).toBeVisible();

  // the release's project is on the Money page, and the release is reachable from it
  await openTab(page, "money");
  await page.getByTestId("money-seg-projects").click();
  const prow = page.getByTestId("projects-table").locator('[data-testid^="project-row-"]', { hasText: REL_NAME });
  await expect(prow).toContainText("Release");
  await prow.locator('[data-testid^="project-release-"]').click();
  await expect(page).toHaveURL(new RegExp(`/releases/${releaseId}$`));

  // rename in place: the project follows
  await page.getByTestId("field-title").click();
  await page.getByTestId("field-title-input").fill(REL_RENAMED);
  await page.getByTestId("field-title-input").press("Enter");
  await expect(page.getByTestId("page-title")).toContainText(REL_RENAMED);
  await openTab(page, "money");
  await page.getByTestId("money-seg-projects").click();
  await expect(page.getByTestId("projects-table")).toContainText(REL_RENAMED);
  await expect(page.getByTestId("projects-table")).not.toContainText(REL_NAME);
});

test("a track's page: status steps, a mix added from Drive becomes v3, approving it; credits and ISRC; costs on the track", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/releases"));
  await page.locator('[data-testid^="release-row-"]', { hasText: "Wild Hearts LP" }).getByTestId("release-title").click();
  await page.locator('[data-testid^="track-row-"]', { hasText: "Low Light" }).getByTestId("track-title").click();
  await expect(page.getByTestId("track-page")).toBeVisible();
  await expect(page.getByTestId("track-pos")).toHaveText("Track 3 of 10 · Side A");
  await expect(page.getByTestId("page-title")).toContainText("Low Light");
  // mixes newest first, the approved one marked, with Rudy's note on v1
  const mixes = page.getByTestId("mixes").locator('.sg-row[data-testid^="file-"]');
  // (A retry meets the v3 the first attempt attached, so v3 is added only when it isn't there yet.)
  await expect(mixes.first()).toBeVisible();
  const retried = (await mixes.count()) === 3;
  if (!retried) {
    await expect(mixes).toHaveCount(2);
    await expect(mixes.nth(0)).toContainText("v2");
    await expect(mixes.nth(0).locator('[data-testid^="approved-"]')).toBeVisible();
    await expect(mixes.nth(1)).toContainText("Guitar solo a touch quieter.");
  }
  // the costs pinned to this track
  await expect(page.getByTestId("track-costs").getByTestId("paid-out")).toContainText("Mix v2 revisions");
  await expect(page.getByTestId("track-costs").getByTestId("paid-out")).toBeVisible();

  // a new mix from the release folder in Drive: v3 from its name, then approve it
  if (!retried) {
    await page.getByTestId("add-mix-from-drive").click();
    await page.getByTestId("drive-q").fill("Low Light v3");
    await page.getByTestId("drive-search").click();
    await page.getByTestId("hit-Low Light v3 mix.wav").getByTestId("hit-check").check();
    await page.getByTestId("attach-mix").click();
  }
  await expect(mixes).toHaveCount(3);
  await expect(mixes.nth(0)).toContainText("v3");
  if (await mixes.nth(0).locator('[data-testid^="approve-"]').count()) await mixes.nth(0).locator('[data-testid^="approve-"]').click();
  await expect(mixes.nth(0).locator('[data-testid^="approved-"]')).toBeVisible();
  // a note on it
  const v3 = mixes.nth(0);
  await v3.locator('[data-testid^="note-input-"]').fill("Vocal up a hair in the last chorus.");
  await v3.locator('[data-testid^="note-submit-"]').click();
  await expect(v3).toContainText("Vocal up a hair in the last chorus.");

  // mastered by tapping the step (already mastered on a retry: tapping would step it back)
  const mastered = page.getByTestId("track-step-mastered");
  if ((await mastered.getAttribute("data-reached")) !== "true") await mastered.click();
  await expect(mastered).toHaveAttribute("data-reached", "true");
  // credits and release details
  await expect(page.getByTestId("credits")).toContainText("Lead vocals, acoustic guitar");
  await page.getByTestId("credit-who").fill("Sam");
  await page.getByTestId("credit-role").fill("Drums");
  await page.getByTestId("credit-add").click();
  await expect(page.getByTestId("credits")).toContainText("Drums");
  await page.getByTestId("field-isrc").click();
  await page.getByTestId("field-isrc-input").fill("USX9P2600003");
  await page.getByTestId("field-isrc-input").press("Enter");
  await expect(page.getByTestId("field-isrc")).toContainText("USX9P2600003");
  // from the song: its own demo and chart are listed, and the song page links back
  await expect(page.getByTestId("from-song")).toContainText("Low Light demo");
  await page.getByTestId("open-song").click();
  await expect(page.getByTestId("song-page")).toBeVisible();
  await expect(page.getByTestId("on-releases")).toContainText("Wild Hearts LP · Track 3");

  // back on the release the track reads mastered
  await page.locator('[data-testid^="on-release-"]').first().click();
  await expect(page.getByTestId("track-page")).toBeVisible();
  // the last crumb is the release: it opens the release, not the song history just left
  await page.getByTestId("breadcrumbs").getByRole("link", { name: /Wild Hearts LP/ }).last().click();
  await expect(page.getByTestId("release-page")).toBeVisible();
  await expect(page.locator('[data-testid^="track-row-"]', { hasText: "Low Light" }).getByTestId("track-status")).toHaveText("Mastered");
  await expect(page.getByTestId("release-progress")).toHaveText(/Mastered [1-9]\d*\/10/);
});

test("the Money tab: spent, earned and net, the Money in and Money out cards (lines tagged with their track), adding to the whole release; Files: artwork and an upload", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/releases"));
  await page.locator('[data-testid^="release-row-"]', { hasText: "Wild Hearts LP" }).getByTestId("release-title").click();
  // the tabs sit above the cover card, which belongs to Tracks
  await expect(page.getByTestId("release-cover")).toBeVisible();
  expect((await page.getByTestId("release-tab").boundingBox())!.y).toBeLessThan((await page.getByTestId("release-cover").boundingBox())!.y);
  await page.getByTestId("release-tab-money").click();
  await expect(page.getByTestId("release-money")).toBeVisible();
  await expect(page.getByTestId("release-cover")).toHaveCount(0);
  await expect(page.getByTestId("tile-budget")).toHaveCount(0);
  // The sums are tests/unit/releases.test.ts (spentByTrack) and tests/unit/money.test.ts; here the tiles must move when a line is added.
  await expect(page.getByTestId("tile-net")).toBeVisible();
  const moneyIn = page.getByTestId("income");
  const moneyOut = page.getByTestId("paid-out");
  const mixRow = moneyOut.locator('[data-testid^="expense-row-"]', { hasText: "Mix v2 revisions" });
  await expect(mixRow).toContainText("3 · Low Light"); // the page has loaded its lines
  const spentBefore = await page.getByTestId("release-spent-amount").textContent();
  const earnedBefore = await page.getByTestId("tile-earned").textContent();
  // notes sit in small text under the title
  await expect(mixRow.locator('[data-testid^="expense-notes-"]')).toHaveText("Vocal up a hair in the last chorus");
  // Spent by song: every track in order, the mix revisions on Low Light, the studio days on the whole release
  const bySong = page.getByTestId("spent-by-song");
  await expect(bySong.locator('[data-testid^="spent-by-song-"]')).toHaveCount(11);
  await expect(page.getByTestId("spent-by-song-release")).toBeVisible();
  const incomeRows = await moneyIn.locator('[data-testid^="income-row-"]').count();
  // + Money in is the Money page's form on the release's project
  await moneyIn.getByTestId("money-in-open").click();
  await expect(page.getByTestId("money-in-modal")).toBeVisible();
  await page.getByTestId("mi-got").click();
  await page.getByTestId("mi-cat").selectOption("sync");
  await page.getByTestId("mi-from").fill("Netflix sync");
  await page.getByTestId("mi-amount").fill("780");
  await expect(page.getByTestId("mi-project")).toHaveCount(0); // the release decides project and track
  await expect(page.getByTestId("mi-track")).toHaveCount(0);
  await page.getByTestId("mi-method").selectOption("bank");
  await page.getByTestId("mi-save").click();
  await expect(page.getByTestId("money-in-modal")).toBeHidden();
  await expect(moneyIn.locator('[data-testid^="income-row-"]', { hasText: "Netflix sync" }).first()).toBeVisible();
  await expect(page.getByTestId("tile-earned")).not.toHaveText(earnedBefore ?? "");
  await expect(moneyIn.locator('[data-testid^="income-row-"]')).toHaveCount(incomeRows + 1);
  // + Money out: a session player's pay on the whole release
  await moneyOut.getByTestId("money-out-open").click();
  const out = page.getByTestId("money-out-modal");
  await expect(out).toBeVisible();
  await out.getByTestId("mo-owe").click(); // Money out starts on We paid
  await out.getByTestId("mo-kind").selectOption("pay");
  await out.getByTestId("mo-who-input").fill("Ava Strings");
  await out.getByTestId("mo-amount").fill("200");
  await out.getByTestId("mo-what").fill("cello on Low Light");
  await expect(out.getByTestId("mo-project")).toHaveCount(0); // whole release: no Project or Track pickers
  await expect(out.getByTestId("mo-track")).toHaveCount(0);
  await out.getByTestId("mo-save").click();
  await expect(out).toBeHidden();
  await expect(moneyOut.locator('[data-testid^="payout-row-"]', { hasText: "Ava Strings" }).first()).toBeVisible();
  await expect(page.getByTestId("release-spent-amount")).not.toHaveText(spentBefore ?? "");

  // Files: the cover sits under Artwork; an upload lands in the release folder
  await page.getByTestId("release-tab-files").click();
  await expect(page.getByTestId("release-files")).toBeVisible();
  await expect(page.getByTestId("files-group-artwork")).toContainText("Wild Hearts cover 3000px.png");
  await page.getByTestId("release-upload-promo-input").setInputFiles({ name: "One-sheet.pdf", mimeType: "application/pdf", buffer: Buffer.from("not really a pdf") });
  await expect(page.getByTestId("release-upload-promo-done")).toHaveText("Uploaded to Wild Hearts LP.");
  await expect(page.getByTestId("files-group-promo")).toContainText("One-sheet.pdf");
  await expect(page.getByTestId("track-files-list")).toContainText("3 · Low Light");
});

test("a member is sent to the Calendar from every release page", async ({ page }) => {
  await signInAs(page, "hugo");
  for (const path of ["/releases", "/releases/new"]) {
    await page.goto(A(path));
    await expect(page).toHaveURL(/\/calendar$/);
  }
});
