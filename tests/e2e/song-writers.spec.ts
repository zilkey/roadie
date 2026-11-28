import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { APP, AUTH, FIRESTORE, A, ARTIST_SLUG } from "./env";

// Written by: a song's writers are chips, each a band member or anyone else by name. Data is made through the app's
// commands and removed afterwards.

let api: APIRequestContext;
let token: string;
let artistId: string;
let wren: string, song: string;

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
  wren = (await cmd<{ id: string }>("musicians.create", { name: "Wren Writerly", instruments: ["Keys"] })).id;
  song = (await cmd<{ id: string }>("songs.create", { title: "Written Wide", status: "active", writers: [{ name: "Wren Writerly" }] })).id;
});

test.afterAll(async () => {
  if (song) await cmd("songs.remove", { id: song });
  if (wren) await cmd("musicians.archive", { id: wren });
  await api.dispose();
});

async function signInAs(page: Page, key: string) {
  await page.goto("/signin");
  await page.getByTestId(`dev-${key}`).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

const writersOf = async () => (await cmd<{ writers?: unknown }>("records.get", { kind: "songs", id: song })).writers;

test("song page: add a band member and an outside writer, remove one; members see the names; the songs list finds an outside writer", async ({ page }) => {
  await signInAs(page, "rudy");
  await page.goto(A(`/songs/${song}`));
  const box = page.getByTestId("field-writers");
  await expect(box.getByTestId("writer-chip")).toHaveText(["Wren Writerly✕"]);

  await box.getByTestId("writer-add").fill("Rudy"); // a band member, picked from the list
  await expect(box.getByTestId("writer-chip")).toHaveCount(2);
  await box.getByTestId("writer-add").fill("Ada Quillfeather");
  await box.getByTestId("writer-add").press("Enter");
  await expect(box.getByTestId("writer-chip")).toHaveCount(3);
  await expect(box.getByTestId("writer-chip").nth(2)).toHaveAttribute("data-member", "no");
  await expect.poll(writersOf).toEqual([{ musicianId: wren }, { musicianId: expect.any(String) }, { name: "Ada Quillfeather" }]);

  await box.getByRole("button", { name: "Remove Wren Writerly" }).click();
  await expect.poll(writersOf).toEqual([{ musicianId: expect.any(String) }, { name: "Ada Quillfeather" }]);
  await page.reload();
  await expect(page.getByTestId("field-writers").getByTestId("writer-chip")).toHaveText(["Rudy✕", "Ada Quillfeather✕"]);

  await page.goto(A("/songs"));
  await page.getByTestId("songs-filter").fill("quillfeather");
  await expect(page.locator("main")).toContainText("Written Wide");
});

test("a member sees Written by as text", async ({ page }) => {
  await cmd("songs.update", { id: song, patch: { writers: [{ name: "Wren Writerly" }, { name: "Ada Quillfeather" }] } });
  await signInAs(page, "hugo");
  await page.goto(A(`/songs/${song}`));
  await expect(page.getByTestId("field-writers")).toHaveText("Wren Writerly and Ada Quillfeather");
  await expect(page.getByTestId("writer-add")).toHaveCount(0);
});
