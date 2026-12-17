import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { APP, AUTH, FIRESTORE, A, ARTIST_SLUG } from "./env";

// Who plays what: musicians' instruments as chips on People (a rename reaches song parts), a song's "Who plays" card,
// a setlist's per-song Parts override, and transitions as their own boxes with their own time. Data is made through the
// app's commands and removed afterwards.

let api: APIRequestContext;
let token: string;
let artistId: string;
let ana: string, ben: string, songA: string, songB: string, template: string;
const made: string[] = [];

async function tokenFor(key: string, name: string) {
  const res = await api.post(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo`, {
    data: {
      postBody: `id_token=${encodeURIComponent(JSON.stringify({ sub: `dev-${key}`, email: `${key}@example.com`, email_verified: true, name }))}&providerId=google.com`,
      requestUri: "http://localhost", returnIdpSignInMethod: true, returnSecureToken: true,
    },
  });
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { idToken: string }).idToken;
}
async function artistIdOf(slug: string) {
  const res = await api.get(`http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents/artists`, { headers: { authorization: "Bearer owner" } });
  const docs = ((await res.json()) as { documents: { name: string; fields: { slug?: { stringValue: string } } }[] }).documents;
  return docs.find((x) => x.fields.slug?.stringValue === slug)!.name.split("/").pop()!;
}
async function cmd<T = Record<string, any>>(name: string, input: unknown): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = await api.post(`${APP}/api/commands/${name}`, { data: input, headers: { authorization: `Bearer ${token}`, "x-artist-id": artistId } });
  expect(res.ok(), `${name}: ${await res.text()}`).toBeTruthy();
  return ((await res.json()) as { result: T }).result;
}

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext();
  token = await tokenFor("rudy", "Rudy");
  artistId = await artistIdOf(ARTIST_SLUG);
  ana = (await cmd<{ id: string }>("musicians.create", { name: "Anaxa Wp", instruments: ["Acoustic", "Keys"] })).id;
  ben = (await cmd<{ id: string }>("musicians.create", { name: "Benno Wp", instruments: ["Keys", "Bass"] })).id;
  const song = async (title: string, parts: { musicianId: string; instruments: string[] }[]) => {
    const { id } = await cmd<{ id: string }>("songs.create", { title, lengthSec: 200, status: "active" });
    made.push(id);
    await cmd("songs.update", { id, patch: { parts } });
    return id;
  };
  songA = await song("Plays Alpha", [{ musicianId: ana, instruments: ["Acoustic"] }, { musicianId: ben, instruments: ["Keys"] }]);
  songB = await song("Plays Bravo", [{ musicianId: ana, instruments: ["Acoustic"] }, { musicianId: ben, instruments: ["Bass"] }]);
  template = (await cmd<{ id: string }>("setlistTemplates.create", { name: "Who plays", items: [{ type: "song", songId: songA }, { type: "song", songId: songB }] })).id;
});

test.afterAll(async () => {
  await cmd("setlists.setShowTransitions", { on: false });
  if (template) await cmd("setlistTemplates.remove", { id: template });
  for (const id of made) await cmd("songs.remove", { id });
  for (const id of [ana, ben]) if (id) await cmd("musicians.archive", { id });
  await api.dispose();
});

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

const partsOf = async (id: string) => (await cmd<{ parts?: { musicianId: string; instruments: string[] }[] }>("records.get", { kind: "songs", id })).parts ?? [];

test("setlist: a part change shows in its own transition box; a Parts override and a transition time are saved with the list", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A(`/setlists/${template}`));
  await page.getByTestId("show-transitions").check();
  const tr = page.getByTestId("item-1").getByTestId("item-transition");
  await expect(tr.getByTestId("transition-change")).toHaveText(["Benno: Keys → Bass"]);
  await expect(page.getByTestId("total-parts")).toContainText("1 transition, 0:30 between songs");

  // this list only: Benno stays on Keys for Bravo
  await page.getByTestId("item-1").getByTestId("item-actions").click();
  await page.getByTestId("item-parts").click();
  const row = page.getByTestId("parts-dialog").locator('[data-testid="parts-row"][data-musician="Benno Wp"]');
  await row.getByTestId("parts-chip").filter({ hasText: "Keys" }).click();
  await page.getByTestId("parts-done").click();
  await expect(page.getByTestId("item-1").getByTestId("item-plays")).toContainText("Benno: Keys");
  await expect(tr.getByTestId("transition-change")).toHaveCount(0);
  await expect(tr.getByTestId("transition-none")).toBeVisible();

  // its own time
  await tr.getByTestId("transition-time").click();
  await tr.getByTestId("transition-time-input").fill("1:15");
  await tr.getByTestId("transition-time-input").press("Enter");
  await expect(page.getByTestId("total-parts")).toContainText("1 transition, 1:15 between songs");
  await expect(page.getByTestId("total-time")).toHaveText("7:55");

  await expect.poll(async () => (await cmd<{ items: { plays?: unknown; transitionSec?: number }[] }>("records.get", { kind: "setlistTemplates", id: template })).items[1])
    .toEqual(expect.objectContaining({ transitionSec: 75, plays: [{ musicianId: ben, instruments: ["Keys"] }] }));
  await page.reload();
  await expect(page.getByTestId("item-1").getByTestId("item-plays")).toContainText("Benno: Keys");
  await expect(page.getByTestId("total-time")).toHaveText("7:55");
});

test("song page: Who plays saves the song's parts", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A(`/songs/${songB}`));
  const row = page.locator('[data-testid="who-plays-row"][data-musician="Anaxa Wp"]');
  await expect(row.getByTestId("who-plays-chip").filter({ hasText: "Acoustic" })).toHaveAttribute("aria-pressed", "true");
  await row.getByTestId("who-plays-chip").filter({ hasText: "Keys" }).click();
  await expect.poll(async () => (await partsOf(songB)).find((p) => p.musicianId === ana)?.instruments).toEqual(["Acoustic", "Keys"]);
  await row.getByTestId("who-plays-none").click();
  await expect.poll(async () => (await partsOf(songB)).find((p) => p.musicianId === ana)?.instruments).toEqual([]);
});

test("People: renaming an instrument in its cell renames it in every song's parts", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A("/admin/people"));
  await page.getByTestId("list-view-grid").click();
  const cell = page.getByRole("row").filter({ hasText: "Anaxa Wp" }).locator('[data-testid$="-instruments"]');
  const was = (await cell.textContent()) ?? "";
  expect(was).toContain("Acoustic");
  const now = was.replace("Acoustic", "Nylon"); // changing one name in the list is a rename
  await cell.dblclick();
  await page.getByTestId("cell-editor-input").fill(now);
  await page.getByTestId("cell-editor-input").press("Enter");
  await expect(cell).toHaveText(now);
  await expect.poll(async () => (await partsOf(songA)).find((p) => p.musicianId === ana)?.instruments).toEqual(["Nylon"]);
});
