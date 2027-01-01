import { backCrumb } from "./crumbs";
import { test, expect, type Page } from "@playwright/test";
import { DRIVE, A } from "./env";
import { SEED, fmtLong } from "./dates";


async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}
const idFromUrl = (page: Page, seg: string) => page.url().split(`/${seg}/`)[1].split(/[/?]/)[0];

test.beforeEach(async ({ request }) => { await request.post(`${DRIVE}/__reset`); }); // fake Drive state outlives runs

/** New song: the Songs tab's New creates a draft and opens its page; the title is typed there and "Add song" finishes it. */
async function startSong(page: Page, title: string) {
  await page.getByTestId("tab-songs").click();
  await page.getByTestId("add-song-btn").click();
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  await page.getByTestId("field-title-input").fill(title);
  await page.getByTestId("field-title-input").press("Enter");
}
async function addSong(page: Page) {
  await page.getByTestId("save-song").click();
  await expect(page.getByTestId("draft-badge")).toHaveCount(0);
}

// Songs still being written live on the last tab, Writing. Their audio uploads go to the Songwriting folder, not Demos.
test("Writing tab: add a song in the Writing phase and upload audio to the Songwriting folder", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.getByTestId("tab-songs").click();
  const seg = page.getByTestId("songs-seg");
  await expect(seg.getByRole("tab").last()).toContainText("Writing");
  await page.getByTestId("songs-seg-writing").click();
  await expect(page.getByTestId("songs-list")).toContainText("Halfway Home"); // seeded
  await expect(page.getByTestId("songs-list")).not.toContainText("Glass Coast");

  await page.getByTestId("add-song-btn").click();
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  await page.getByTestId("field-title-input").fill("Porch Light");
  await page.getByTestId("field-title-input").press("Enter");
  await addSong(page);
  await expect(page.getByTestId("song-page")).toBeVisible();
  await expect(page.getByTestId("song-status")).toHaveText("Writing");
  await page.getByTestId("song-upload-actions").click();
  await expect(page.getByTestId("song-upload-menu").getByRole("menuitem")).toHaveText(["Demo", "Chart"]);
  await page.keyboard.press("Escape");
  await page.getByTestId("song-upload-demo-input").setInputFiles({ name: "Porch Light work tape.m4a", mimeType: "audio/mp4", buffer: Buffer.from("not really audio") });
  await expect(page.getByTestId("song-upload-done")).toHaveText("Uploaded to Songwriting.");
  await expect(page.getByTestId("files-demo")).toContainText("Porch Light work tape.m4a");
  // a Writing song's chart goes to the Songwriting folder too
  await page.getByTestId("song-upload-chart-input").setInputFiles({ name: "Porch Light words.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("not really a doc") });
  await expect(page.getByTestId("song-upload-done")).toHaveText("Uploaded to Songwriting.");
  await expect(page.getByTestId("files-chart")).toContainText("Porch Light words.docx");

  // back lands on the Writing tab, and the song isn't counted as Unlinked
  await backCrumb(page).click();
  await expect(page.getByTestId("songs-list")).toContainText("Porch Light");
  await expect(page.getByTestId("songs-seg-writing")).toHaveAttribute("aria-selected", "true");
  await page.getByTestId("songs-seg-unlinked").click();
  await expect(page.getByTestId("songs-list")).not.toContainText("Halfway Home");
});

test("a song moving from Writing into Learning is celebrated", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.getByTestId("tab-songs").click();
  await page.getByTestId("songs-seg-writing").click();
  await expect(page.getByTestId("songs-seg-writing")).toHaveAttribute("aria-selected", "true"); // New song takes the segment it is made in
  await page.getByTestId("add-song-btn").click();
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  await page.getByTestId("field-title-input").fill("Night Shift");
  await page.getByTestId("field-title-input").press("Enter");
  await addSong(page);
  await expect(page.getByTestId("song-status")).toHaveText("Writing");
  await expect(page.getByTestId("toast-text").filter({ hasText: "Out of the writing room!" })).toHaveCount(0);

  // the status is a pill by the title; it changes from More, which lists the four statuses (no Ideas) with the current one ticked
  await page.getByTestId("song-actions").click();
  await expect(page.getByTestId("song-menu").getByRole("menuitemradio")).toHaveText([/Playing$/, /Learning$/, /Writing$/, /Retired$/]);
  await expect(page.getByTestId("song-menu-status-writing")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("song-menu-status-learning").click();
  await expect(page.getByTestId("song-status")).toHaveText("Learning");
  await expect(page.getByTestId("toast-text").filter({ hasText: "Out of the writing room!" })).toHaveText("Out of the writing room! Night Shift is now Learning");
});

test("add a song and attach files picked from a Drive search", async ({ page }) => {
  await signInAs(page, "rudy");
  await startSong(page, "Last Train");
  await page.getByTestId("field-key").click();
  await page.getByTestId("field-key-input").fill("E");
  await page.getByTestId("field-key-input").press("Enter");
  await page.getByTestId("field-length").click();
  await page.getByTestId("field-length-input").fill("4:17");
  await page.getByTestId("field-length-input").press("Enter");
  await addSong(page);
  await page.getByTestId("add-from-drive").click(); // the song exists first; files are attached from its page
  // the title searches Drive: audio, video, Docs, Word and PDF, with a loading line while it looks
  await expect(page.getByTestId("hit-Last Train to Lyons demo.m4a")).toBeVisible();
  await expect(page.getByTestId("drive-searching")).toHaveCount(0);
  await expect(page.getByTestId("hit-Last Train to Lyons chart G.pdf").getByTestId("icon-pdf")).toBeVisible();
  // pasting a Drive link finds that one file, any type (a photo here), without pressing Search
  const picker = page.getByTestId("picker");
  await picker.getByTestId("drive-q").fill("https://drive.google.com/file/d/fake-photo-roots/view?usp=sharing");
  await expect(picker.getByTestId("hit-Roots Music Project stage.jpg")).toBeVisible();
  await expect(picker.locator('[data-testid^="hit-Last Train"]')).toHaveCount(0);
  // a link the band account can't open says so
  await picker.getByTestId("drive-q").fill("https://docs.google.com/document/d/not-a-real-file-id/edit");
  await expect(picker.getByTestId("error")).toContainText("can't open that Drive link");
  await picker.getByTestId("drive-q").fill("Last Train to Lyons");
  await picker.getByTestId("drive-search").click();
  await expect(page.getByTestId("hit-Last Train to Lyons chart E.docx")).toBeVisible();
  await expect(page.getByTestId("hit-Last Train to Lyons lyrics")).toBeVisible();
  await expect(page.getByTestId("hit-Last Train to Lyons demo.m4a").getByTestId("icon-audio")).toBeVisible();
  await expect(page.getByTestId("hit-Last Train to Lyons chart E.docx").getByTestId("icon-doc")).toBeVisible();

  // pick several at once; kind and key are guessed
  for (const n of ["demo.m4a", "chart E.docx", "chart G.pdf", "lyrics"]) await page.getByTestId(`hit-Last Train to Lyons ${n}`).getByTestId("hit-check").check();
  await page.getByTestId("attach-files").click();
  await expect(page.getByTestId("song-page")).toBeVisible();
  await expect(page.getByTestId("page-title")).toHaveText("Last Train");
  // a PDF is a chart too, with its key guessed from the name
  await expect(page.getByTestId("files-chart").getByTestId("file-label")).toHaveCount(2);
  for (const label of ["Chart in E", "Chart in G"]) await expect(page.getByTestId("files-chart").getByTestId("file-label").filter({ hasText: label })).toBeVisible();
  await expect(page.getByTestId("files-demo")).toContainText("Last Train to Lyons demo.m4a");
  await expect(page.getByTestId("files-lyrics")).toBeVisible();
  // a wrong guess is fixed from the row's menu: the demo becomes a recording and moves to Recordings
  await page.getByTestId("files-demo").getByTestId("file-actions").click();
  await page.getByTestId("files-demo").getByTestId("file-menu-kind-recording").click();
  await expect(page.getByTestId("files-recording")).toContainText("Last Train to Lyons demo.m4a");
  await expect(page.getByTestId("files-demo")).toHaveCount(0);
  // Upload a demo puts it in the Demos folder (Settings > Google) under its own name and lists it under Demos
  await page.getByTestId("song-upload-demo-input").setInputFiles({ name: "Last Train voice memo.m4a", mimeType: "audio/mp4", buffer: Buffer.from("not really audio") });
  await expect(page.getByTestId("song-upload-done")).toHaveText("Uploaded to Demos.");
  await expect(page.getByTestId("files-demo")).toContainText("Last Train voice memo.m4a");
  // Upload > Chart takes a PDF (or Word doc...) into the Charts folder and lists it under Charts
  await page.getByTestId("song-upload-actions").click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("song-upload-menu-chart").click();
  await (await chooser).setFiles({ name: "Last Train lead sheet.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 not really") });
  await expect(page.getByTestId("song-upload-done")).toHaveText("Uploaded to Charts.");
  await expect(page.getByTestId("files-chart")).toContainText("Last Train lead sheet.pdf");
  // adding from Drive to an existing song asks for no key
  await page.getByTestId("add-from-drive").click();
  await page.getByTestId("picker").getByTestId("drive-q").fill("https://drive.google.com/file/d/fake-chart-2-b/view");
  const hit = page.getByTestId("hit-Weathervane chart F.pdf");
  await hit.getByTestId("hit-check").check();
  await expect(hit.getByTestId("hit-kind")).toHaveValue("chart");
  await expect(hit.getByTestId("hit-key")).toHaveCount(0);
  await page.getByTestId("add-from-drive").click();
  // it shows up in the list with its key and length in their own columns
  await backCrumb(page).click();
  await page.getByTestId("songs-seg-learning").click(); // a new song starts at Learning
  await page.getByTestId("songs-filter").fill("last train");
  // exactly this song's row: the seed has a "Last Train to Lyons" too
  const row = page.getByTestId("songs-list").locator("tbody tr").filter({ has: page.getByRole("link", { name: "Last Train", exact: true }) });
  await expect(row).toContainText("E");
  await expect(row).toContainText("4:17");

  // archive from the song's actions menu
  await row.getByRole("link").first().click();
  await expect(page.getByTestId("song-page")).toBeVisible();
  // Archive explains itself first, with what the song is on, and offers Retired instead
  await page.getByTestId("song-actions").click();
  await page.getByTestId("song-menu-archive").click();
  const dlg = page.getByTestId("archive-song-dialog");
  await expect(dlg.getByTestId("archive-what")).toContainText("Nothing it's already on changes");
  await expect(dlg.getByTestId("archive-refs")).toContainText("files");
  await dlg.getByTestId("archive-retire").click();
  await expect(dlg).toBeHidden();
  await expect(page.getByTestId("song-status")).toHaveText("Retired");
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved");
  // a Retired song isn't offered Retired again; Archive hides it from the list
  await page.getByTestId("song-actions").click();
  await page.getByTestId("song-menu-archive").click();
  await expect(dlg.getByTestId("archive-retire")).toHaveCount(0);
  await dlg.getByTestId("archive-confirm").click();
  await expect(page).toHaveURL(/\/songs$/);
  await page.getByTestId("songs-filter").fill("last train");
  await expect(page.getByTestId("songs-list").getByRole("link", { name: "Last Train to Lyons", exact: true })).toBeVisible();
  await expect(page.getByTestId("songs-list").getByRole("link", { name: "Last Train", exact: true })).toHaveCount(0);
});

test("build a setlist template, then seed a show's setlist from it against the set length", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/setlists"));
  await page.getByTestId("new-setlist-open").click();
  await page.getByTestId("new-setlist-name").fill("E2E set");
  await page.getByTestId("new-setlist").click();
  await expect(page.getByTestId("setlist-page")).toBeVisible();
  const templateId = idFromUrl(page, "setlists");

  const titles = page.getByTestId("setlist-items").getByTestId("item-title");
  const add = async (title: string) => { await page.getByTestId("add-song-select").selectOption({ label: title }); await page.getByTestId("add-song-item").click(); await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved"); }; // let each add's save echo back before the next, or the echo resets the list and drops it
  await add("Glass Coast · F#m");
  await add("Weathervane · D");
  await expect(page.getByTestId("break-title")).toHaveValue("Break"); // a new break is "Break", 15:00
  await expect(page.getByTestId("break-len")).toHaveValue("15:00");
  await page.getByTestId("add-break").click();
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved");
  await expect(titles).toHaveText(["Glass Coast", "Weathervane", "Break"]);
  await expect(page.getByTestId("total-time")).toHaveText("23:32"); // 3:52 + 0:30 transition + 4:10 + 15:00; a template counts 30s
  // the tempo strip: a bar per song in order (Glass Coast 96, Weathervane 84), the break a rule between
  await expect(page.getByTestId("bpm-range")).toHaveText("Tempo 84–96 bpm");
  // the break's name and length are click-to-edit on its row
  await page.getByTestId("item-2").getByTestId("item-title").click();
  await page.getByTestId("item-2").getByTestId("item-title-input").fill("Talk / tune");
  await page.getByTestId("item-2").getByTestId("item-title-input").press("Enter");
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved");
  await expect(titles).toHaveText(["Glass Coast", "Weathervane", "Talk / tune"]);
  await page.getByTestId("item-2").getByTestId("item-len").click();
  await page.getByTestId("item-2").getByTestId("item-len-input").fill("1:00");
  await page.getByTestId("item-2").getByTestId("item-len-input").press("Enter");
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved");
  await expect(page.getByTestId("item-2").getByTestId("item-len")).toHaveText("1:00");
  await expect(page.getByTestId("total-time")).toHaveText("9:32");
  await expect(page.getByTestId("item-2")).toHaveAttribute("data-kind", "break");
  await expect(page.getByTestId("fit")).toHaveCount(0); // a template has no show

  await expect(page.getByTestId("item-up")).toHaveCount(0); // drag is the only way to reorder
  await expect(page.getByTestId("item-2").getByTestId("item-alt")).toHaveCount(0); // a break has no alternates

  // Alt pins an alternate under Glass Coast; it adds no time
  await page.getByTestId("item-0").getByTestId("item-actions").click();
  await page.getByTestId("item-alt").click();
  await expect(page.getByTestId("alt-dialog")).toBeVisible();
  await page.getByTestId("alt-search").fill("weather");
  await page.getByTestId("alt-dialog").getByTestId("song-search-option").filter({ hasText: "Weathervane" }).click();
  await expect(page.getByTestId("alt-dialog")).toBeHidden();
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved");
  await expect(page.getByTestId("item-0").getByTestId("alt-title")).toHaveText(["Weathervane"]);
  await expect(page.getByTestId("total-time")).toHaveText("9:32");

  // the alternate drags with its song
  await page.getByTestId("item-1").dragTo(page.getByTestId("item-0"));
  await expect(titles).toHaveText(["Weathervane", "Glass Coast", "Talk / tune"]);
  await expect(page.getByTestId("item-1").getByTestId("alt-title")).toHaveText(["Weathervane"]);
  await page.getByTestId("item-2").dragTo(page.getByTestId("item-0"));
  await expect(titles).toHaveText(["Talk / tune", "Weathervane", "Glass Coast"]);
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved"); // the second drag's save, before the reload reads it back
  await page.reload();
  await expect(titles).toHaveText(["Talk / tune", "Weathervane", "Glass Coast"]);
  await expect(page.getByTestId("item-2").getByTestId("alt-title")).toHaveText(["Weathervane"]);
  // every song with a tempo has its metronome (alternates too); a break has none, and a tap plays without leaving the page
  await expect(page.getByTestId("item-0").getByTestId("metronome")).toHaveCount(0);
  await expect(page.getByTestId("item-1").getByTestId("metronome")).toHaveAttribute("data-bpm", "84");
  const glass = page.getByTestId("item-2").getByTestId("metronome").first();
  await expect(glass).toHaveAttribute("data-bpm", "96");
  await expect(page.getByTestId("item-2").getByTestId("alt").getByTestId("metronome")).toHaveAttribute("data-bpm", "84");
  await glass.click();
  await expect(glass).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("setlist-page")).toBeVisible();
  await glass.click();
  await expect(glass).toHaveAttribute("aria-pressed", "false");

  // open the seeded Deep End show (other tests add more Deep End shows) and seed its Setlist tab from the template
  await page.goto(A("/shows"));
  await page.locator("tr").filter({ hasText: "Deep End" }).filter({ hasText: fmtLong(SEED.deepEnd) }).first().locator("td.date a").click();
  await page.getByTestId("show-tab-setlist").click();
  await expect(page.getByTestId("setlist-tab")).toBeVisible();
  await page.getByTestId("seed-template-actions").click();
  await page.getByTestId(`seed-template-menu-${templateId}`).click();
  await page.getByTestId("seed-mode-replace").click(); // the seeded show already has a setlist
  await page.getByTestId("seed-confirm").click();
  await expect(page.getByTestId("seed-dialog")).toBeHidden();
  await expect(page.getByTestId("setlist-items").getByTestId("item-title")).toHaveText(["Talk / tune", "Weathervane", "Glass Coast"]);
  await expect(page.getByTestId("item-2").getByTestId("alt-title")).toHaveText(["Weathervane"]); // seeding brings the alternate
  await expect(page.getByTestId("item-1").getByTestId("metronome")).toHaveAttribute("data-bpm", "84"); // the show's setlist has metronomes too
  await expect(page.getByTestId("total-time")).toHaveText("9:32 of 45:00");
  await expect(page.getByTestId("setlist-total").getByTestId("bpm-range")).toHaveText("Tempo 84–96 bpm"); // the show's total card has the strip too
  await expect(page.getByTestId("fit")).toHaveText("Fits");
  await expect(page.getByTestId("setlist-total")).toHaveAttribute("data-over", "0");
  await page.getByTestId("item-2").getByTestId("alt-remove").click();
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved");
  await expect(page.getByTestId("alt")).toHaveCount(0);

  // the show's average transition is saved on the show and counted between the two songs
  await expect(page.getByTestId("transition")).toHaveValue("30");
  await page.getByTestId("transition").selectOption("60");
  await expect(page.getByTestId("total-time")).toHaveText("10:02 of 45:00");
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(page.getByTestId("transition")).toHaveValue("60");
});

test("a member opens a song and sees its files, with no edit controls", async ({ page }) => {
  await signInAs(page, "hugo");
  await page.getByTestId("tab-songs").click();
  await expect(page.getByTestId("add-song-btn")).toHaveCount(0);
  await page.getByTestId("songs-filter").fill("glass");
  await page.getByTestId("songs-list").getByText("Glass Coast").first().click();
  await expect(page.getByTestId("song-page")).toBeVisible();
  await expect(page.getByTestId("page-title")).toHaveText("Glass Coast");
  await expect(page.getByTestId("files-chart").getByTestId("file-label")).toHaveText("Chart in F#m");
  await expect(page.getByTestId("files-demo")).toContainText("Glass Coast demo v3.m4a");
  // the name opens the file in Drive, in a new tab
  const open = page.getByTestId("files-demo").getByTestId("file-open");
  await expect(open).toHaveText("Glass Coast demo v3.m4a");
  await expect(open).toHaveAttribute("href", /fake-drive-demo-1/);
  await expect(open).toHaveAttribute("target", "_blank");
  await expect(page.getByTestId("last-rehearsed")).toContainText("Oct 18");
  for (const t of ["field-key-input", "add-from-drive", "song-upload-actions", "add-link", "song-actions", "fix-share", "fix-copy", "file-actions", "file-gap"]) await expect(page.getByTestId(t)).toHaveCount(0);

  // setlists and rehearsals are readable, read-only
  await page.goto(A("/setlists"));
  await expect(page.getByTestId("new-setlist")).toHaveCount(0);
  await expect(page.getByTestId("setlists-list")).toBeVisible();
  await page.goto(A("/rehearsals?tab=past"));
  await expect(page.getByTestId("log-rehearsal")).toHaveCount(0);
  // the table shows who was there as initials (seeded Oct 18: Nora, Rudy, Hugo, Felix; title = full name)
  const who = page.getByTestId("rehearsals-list").locator("tr", { hasText: "Rudy's basement" }).getByTestId("rehearsal-who");
  for (const [initial, name] of [["N", "Nora"], ["R", "Rudy"], ["H", "Hugo"], ["F", "Felix"]]) await expect(who.locator(`[title="${name}"]`)).toHaveText(initial);
  await page.getByTestId("rehearsals-list").getByText("Rudy's basement").click();
  await expect(page.getByTestId("rehearsal-songs")).toContainText("Glass Coast");
  // add-a-song is admin only
  await page.goto(A("/songs/new"));
  await expect(page).toHaveURL(/\/calendar$/);
});

test("create a rehearsal, add songs from the search, attach the recording from Drive", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/rehearsals")); // New makes a draft rehearsal and opens its page, the When & where card open
  await page.getByTestId("log-rehearsal").click();
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  await page.getByTestId("reh-date").fill("2026-10-20");
  await page.getByTestId("reh-date").blur();
  await page.getByTestId("reh-location-input").fill("2363 Alder");
  await page.getByTestId("reh-location-saved").or(page.getByTestId("reh-location-suggestion")).first().click(); // a place used before comes first, one row per place
  await page.getByTestId("reh-when-done").click();
  for (const n of ["Rudy", "Hugo"]) await page.getByTestId("reh-member-row").filter({ hasText: n }).getByTestId("reh-member-coming").check();
  await page.getByTestId("reh-song-search").fill("low li");
  await page.getByTestId("song-search-option").filter({ hasText: "Low Light" }).click();
  await page.getByTestId("reh-song-row-Low Light").getByTestId("reh-song-note").click();
  await page.getByTestId("reh-song-note-input").fill("Ending is loose");
  await page.getByTestId("reh-song-note-input").blur();
  await expect(page.getByTestId("reh-song-row-Low Light").getByTestId("reh-song-note-saved")).toBeVisible();
  await page.getByTestId("reh-song-search").fill("Sundial");
  await page.getByTestId("reh-song-search").press("Enter");
  await expect(page.getByTestId("reh-song-row-Sundial")).toBeVisible();
  await page.getByTestId("reh-add-recording").click();
  await page.getByTestId("drive-q").fill("Rehearsal video");
  await page.getByTestId("drive-search").click();
  await page.getByTestId("hit-Rehearsal video Ruby Hill ending.mp4").getByTestId("hit-check").check();
  await expect(page.getByTestId("hit-Rehearsal video Ruby Hill ending.mp4").getByTestId("hit-kind")).toHaveValue("rehearsal");
  await page.getByTestId("reh-attach").click();
  await page.getByTestId("reh-save").click(); // Add rehearsal

  await expect(page).toHaveURL(/\/rehearsals\/[^/]+$/);
  await expect(page.getByTestId("rehearsal-songs")).toContainText("Low Light");
  await expect(page.getByTestId("rehearsal-songs")).toContainText("Ending is loose");
  await expect(page.getByTestId("rehearsal-files")).toContainText("Rehearsal video Ruby Hill ending.mp4");
  await expect(page.getByTestId("reh-songs-card").getByText("Edit", { exact: true })).toHaveCount(0);

  // a song's note edits in place on the rehearsal; its title opens the song page, whose Back returns to the rehearsal
  const low = page.getByTestId("reh-song-row-Low Light");
  await expect(low.getByTestId("reh-song-note")).toHaveText("Ending is loose");
  await low.getByTestId("reh-song-note").click();
  await page.getByTestId("reh-song-note-input").fill("Ending is loose\nTry a ritard into the last chorus");
  await page.getByTestId("reh-song-note-input").blur();
  await expect(low.getByTestId("reh-song-note-saved")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("rehearsal-songs")).toContainText("Try a ritard");
  await page.getByTestId("reh-song-row-Low Light").getByTestId("reh-song-open").click();
  await expect(page.getByTestId("song-page")).toBeVisible();
  await expect(backCrumb(page)).toHaveText(`Rehearsal · ${fmtLong("2026-10-20")}`);
  // Upload ▾ Rehearsal take puts a take of this song in the rehearsal's Drive folder and on both the song and the rehearsal
  await page.getByTestId("song-upload-actions").click();
  await expect(page.getByTestId("song-upload-menu").getByRole("menuitem", { name: /Rehearsal take · \w+, Oct 20/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("song-upload-take-input").setInputFiles({ name: "New Recording 4.m4a", mimeType: "audio/mp4", buffer: Buffer.from("not really audio") });
  await expect(page.getByTestId("song-upload-done")).toContainText("2026-10-20 Rehearsal");
  await backCrumb(page).click();
  await expect(page.getByTestId("rehearsal-page")).toBeVisible();
  await expect(page.getByTestId("rehearsal-files")).toContainText("Low Light - 2026-10-20 Rehearsal.m4a");

  // a voice memo shared into the rehearsal's Drive folder by hand shows up under Check Drive folder; attaching it to a song names it like an upload
  const folders = (await (await fetch(`${DRIVE}/files?parent=fake-folder-rehearsals&mimeType=application/vnd.google-apps.folder`)).json()) as { id: string; name: string }[];
  const folder = folders.find((f) => f.name.includes("2026-10-20"))!;
  await fetch(`${DRIVE}/files`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "New Recording 7.m4a", mimeType: "audio/mp4", parents: [folder.id], ownerEmail: "hugo@example.com" }) });
  await page.getByTestId("reh-check-folder").click();
  await expect(page.getByTestId("reh-folder-open")).toContainText("2026-10-20 Rehearsal");
  const memo = page.getByTestId("reh-new-New Recording 7.m4a");
  await expect(memo).toBeVisible();
  await expect(memo.getByTestId("reh-new-attach")).toBeDisabled();
  await memo.getByTestId("reh-new-song").selectOption({ label: "Sundial" });
  await memo.getByTestId("reh-new-attach").click();
  await expect(page.getByTestId("reh-new-none")).toContainText("Nothing new in 2026-10-20 Rehearsal");
  await expect(page.getByTestId("rehearsal-files")).toContainText("Sundial - 2026-10-20 Rehearsal.m4a");

  // audio plays inline: Play opens the row into a waveform that fills in as it plays, Hide closes it; video has no Play
  const files = page.getByTestId("rehearsal-files");
  await expect(files.locator('[data-testid^="file-"]').filter({ hasText: "Ruby Hill ending.mp4" }).getByTestId("file-play")).toHaveCount(0);
  const take = files.locator('[data-testid^="file-"]').filter({ hasText: "Low Light - 2026-10-20 Rehearsal.m4a" });
  await take.getByTestId("file-play").click();
  const panel = take.getByTestId("audio-panel");
  await expect(panel.getByTestId("audio-wave").locator("rect").first()).toBeAttached();
  await expect(panel).toHaveAttribute("data-state", "playing");
  await expect(panel.getByTestId("audio-time")).toContainText("/ 0:04");
  await expect(panel.getByTestId("audio-time")).not.toHaveText(/^0:00/);
  await panel.getByTestId("audio-toggle").click();
  await expect(panel).toHaveAttribute("data-state", "paused");
  // the keyboard drives it from anywhere, even with focus on the row's Hide button: the arrows jump 15s (this take is 4s,
  // so to its end and back to its start), and Space plays and pauses without the button closing or restarting it
  await take.getByTestId("file-play").focus();
  await page.keyboard.press("ArrowRight");
  await expect(panel.getByTestId("audio-time")).toHaveText("0:04 / 0:04");
  await page.keyboard.press("ArrowLeft");
  await expect(panel.getByTestId("audio-time")).toHaveText("0:00 / 0:04");
  await page.keyboard.press("Space");
  await expect(panel).toHaveAttribute("data-state", "playing");
  await page.keyboard.press("Space");
  await expect(panel).toHaveAttribute("data-state", "paused");
  await expect(take.getByTestId("file-play")).toHaveText("Hide");
  await take.getByTestId("file-play").click();
  await expect(take.getByTestId("audio-panel")).toHaveCount(0);

  // a song can be added on the rehearsal itself, and taken off again
  await page.getByTestId("reh-song-search").fill("Ruby");
  await page.getByTestId("song-search-option").filter({ hasText: "Ruby Hill" }).click();
  await expect(page.getByTestId("reh-song-row-Ruby Hill")).toBeVisible();
  await page.getByTestId("reh-song-row-Ruby Hill").getByTestId("reh-song-remove").click();
  await expect(page.getByTestId("reh-song-row-Ruby Hill")).toHaveCount(0);

  // "last rehearsed" now reflects it, and the attached memo is in the song's files
  await page.goto(A("/songs"));
  await page.getByTestId("songs-filter").fill("low light");
  await page.getByTestId("songs-list").getByText("Low Light").first().click();
  await expect(page.getByTestId("last-rehearsed")).toContainText("Oct 20");
  await expect(page.getByTestId("files-rehearsal")).toContainText("Low Light - 2026-10-20 Rehearsal.m4a");
});

test("a new song is a draft until Add song: hidden from the list, discardable; an existing song autosaves with Undo", async ({ page }) => {
  await signInAs(page, "rudy");
  await startSong(page, "Draft Song");
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  await page.getByTestId("field-key").click();
  await page.getByTestId("field-key-input").fill("A");
  await page.getByTestId("field-key-input").press("Enter");
  await expect(page.getByTestId("save-status")).toHaveText(/^Saved/);
  await page.reload(); // the draft is a real record: it is still here, still a draft
  await expect(page.getByTestId("page-title")).toHaveText("Draft Song");
  await expect(page.getByTestId("field-key")).toHaveText("A");
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  // not in the Songs list for the band; admins see it under Drafts
  await page.goto(A("/songs?seg=learning"));
  await expect(page.getByTestId("songs-list")).not.toContainText("Draft Song");
  await page.getByTestId("songs-drafts-toggle").click();
  await expect(page.getByTestId("songs-drafts")).toContainText("Draft Song");
  await page.getByTestId("songs-drafts").getByTestId("draft-link").first().click();
  await expect(page.getByTestId("draft-badge")).toBeVisible();
  await page.getByTestId("save-song").click();
  await expect(page.getByTestId("draft-badge")).toHaveCount(0);
  await page.goto(A("/songs?seg=learning")); // a new song starts at Learning
  await expect(page.getByTestId("songs-list")).toContainText("Draft Song");
  await page.goBack();
  await page.getByTestId("field-key").click();
  await page.getByTestId("field-key-input").fill("C#m");
  await page.getByTestId("field-key-input").press("Enter");
  await page.getByTestId("field-length").click();
  await page.getByTestId("field-length-input").fill("3:30");
  await page.getByTestId("field-length-input").press("Enter");
  await expect(page.getByTestId("save-status")).toHaveText(/^Saved/);
  await page.reload();
  await expect(page.getByTestId("page-title")).toHaveText("Draft Song");
  await expect(page.getByTestId("field-key")).toHaveText("C#m");
  await expect(page.getByTestId("field-length")).toHaveText("3:30");
  await page.getByTestId("field-length").click();
  await page.getByTestId("field-length-input").fill("4:00");
  await page.getByTestId("field-length-input").press("Enter");
  await expect(page.getByTestId("save-status")).toHaveText(/^Saved/);
  await expect(page.getByTestId("toast")).toHaveCount(0); // an autosave is the quiet Saved, not a toast
  await page.reload();
  await expect(page.getByTestId("field-length")).toHaveText("4:00");
  // "Saved · Undo": the inline Undo next to the quiet Saved puts the old value back
  await page.getByTestId("field-length").click();
  await page.getByTestId("field-length-input").fill("5:00");
  await page.getByTestId("field-length-input").press("Enter");
  await expect(page.getByTestId("save-status")).toHaveText("Saved · Undo");
  await expect(page.getByTestId("toast")).toHaveCount(0);
  await page.getByTestId("save-undo").click();
  await expect(page.getByTestId("save-status")).toHaveText("Undone");
  await expect(page.getByTestId("field-length")).not.toHaveText("5:00"); // saves within 2 minutes fold into one history entry, so Undo goes back to before them
});

test("a song's links: paste Spotify, YouTube and web links as references, demos or recordings, play them on the page, remove one", async ({ page }) => {
  await signInAs(page, "rudy");
  await startSong(page, "Linkwork");
  await addSong(page);
  await expect(page.getByTestId("song-page")).toBeVisible();
  const files = page.getByTestId("song-files");
  await expect(files.getByTestId("no-files")).toBeVisible();
  // a blank name reads as where the link goes; a link is a Reference unless picked otherwise
  await files.getByTestId("add-link").click();
  await files.getByTestId("link-url").fill("https://open.spotify.com/track/linkwork");
  await files.getByTestId("link-save").click();
  await expect(files.getByTestId("add-link-form")).toBeHidden();
  await expect(files.getByTestId("files-reference").getByTestId("file-label")).toHaveText(["Spotify"]);
  await files.getByTestId("add-link").click();
  await files.getByTestId("link-url").fill("https://www.youtube.com/watch?v=linkwork01");
  await files.getByTestId("link-title").fill("Live at the Deep End");
  await files.getByTestId("link-kind").selectOption("recording");
  await files.getByTestId("link-description-new").fill("Reference track: the drum feel");
  await files.getByTestId("link-save").click();
  await expect(files.getByTestId("add-link-form")).toBeHidden();
  await expect(files.getByTestId("files-recording").getByTestId("file-label")).toHaveText(["Live at the Deep End"]);
  // no scheme is fine; any other page is named by its site
  await files.getByTestId("add-link").click();
  await files.getByTestId("link-url").fill("soundcloud.com/band/linkwork");
  await files.getByTestId("link-save").click();
  await expect(files.getByTestId("add-link-form")).toBeHidden();
  await expect(files.getByTestId("files-reference").getByTestId("file-label")).toHaveText(["SoundCloud", "Spotify"]);
  // the description shows under the link, and is edited in place
  const ref = files.locator(".sg-row").filter({ hasText: "Live at the Deep End" });
  await expect(ref.getByTestId("link-description")).toHaveText("Reference track: the drum feel");
  await ref.getByTestId("link-description").click();
  await ref.getByTestId("link-description-input").fill("Reference track: the drum feel in the chorus");
  await ref.getByTestId("link-description-input").blur();
  await expect(ref.getByTestId("link-description")).toHaveText("Reference track: the drum feel in the chorus");
  // a link with no description shows none; the row's menu adds one
  const spotify = files.locator(".sg-row").filter({ hasText: "Spotify" });
  await expect(spotify.getByTestId("link-description")).toHaveCount(0);
  await spotify.getByTestId("file-actions").click();
  await spotify.getByTestId("file-menu-describe").click();
  await spotify.getByTestId("link-description-input").fill("The pitch link");
  await spotify.getByTestId("link-description-input").blur();
  await expect(spotify.getByTestId("link-description")).toHaveText("The pitch link");
  // a link's kind is changed from its menu too: references, demos or recordings only
  await spotify.getByTestId("file-actions").click();
  await expect(spotify.getByTestId("file-menu").getByRole("menuitemradio")).toHaveText([/References$/, /Demos$/, /Recordings$/]);
  await spotify.getByTestId("file-menu-kind-demo").click();
  await expect(files.getByTestId("files-demo").getByTestId("file-label")).toHaveText(["Spotify"]);
  // YouTube plays on the page
  const yt = files.locator(".sg-row").filter({ hasText: "Live at the Deep End" });
  await yt.getByTestId("file-play").click();
  await expect(yt.getByTestId("player-embed")).toBeVisible();
  // the same link twice is skipped, and says so
  await files.getByTestId("add-link").click();
  await files.getByTestId("link-url").fill("https://open.spotify.com/track/linkwork");
  await files.getByTestId("link-save").click();
  await expect(files.getByTestId("link-msg")).toHaveText("That link is already on this song.");
  await files.getByTestId("add-link").click();
  await expect(files.getByTestId("add-link-form")).toBeHidden();
  page.once("dialog", (d) => d.accept());
  const sc = files.locator(".sg-row").filter({ hasText: "SoundCloud" });
  await sc.getByTestId("file-actions").click();
  await sc.getByTestId("file-remove").click();
  await expect(files.getByTestId("file-label")).toHaveText(["Spotify", "Live at the Deep End"]);
});
