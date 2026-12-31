import { test, expect, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";
import { A, ARTIST_SLUG, FIRESTORE } from "./env";

// One control size. Jeff's rule: dropdowns and inputs stay compact, everywhere, and stop coming back oversized. The kit sets the size
// (globals.css --ctl-h, ui/Fields.tsx), ESLint bans raw controls, and this walks the app at two desktop widths and fails on any visible
// input, dropdown, button, icon button or segmented/toggle group (role=group, radiogroup, tablist, aria-pressed) taller than 40px, or a dropdown wider than 360px (unless it says data-wide). A phone keeps its 44px tap targets.

const MAX_HEIGHT = 40;
const MAX_SELECT_WIDTH = 360;

async function signIn(page: Page) {
  await page.goto("/signin");
  await page.getByTestId("dev-nora").click();
  await expect(page).toHaveURL(/\/calendar$/);
}

/** Open a page and give it a moment to load its data (the live listeners never let the network go idle). */
async function settle(page: Page, url: string) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.locator("main h1, h1").first().waitFor({ timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(1200);
}

/** The first record under a list page: its link, or (a table row that opens on click, with no link of its own) the id in its row's test id. */
async function firstLink(page: Page, list: string, re: string, rowPrefix?: string) {
  await settle(page, A(list));
  let found: string | null = null;
  const look = () => page.evaluate(({ r, prefix }) => {
    const link = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].map((a) => a.getAttribute("href")!).find((h) => new RegExp(r).test(h));
    if (link) return link;
    const row = prefix ? document.querySelector(`[data-testid^="${prefix}"]`) : null;
    return row ? `${location.pathname.split("?")[0]}/${row.getAttribute("data-testid")!.slice(prefix!.length)}` : null;
  }, { r: re, prefix: rowPrefix });
  // Some lists fill in after the page settles: give the first row a moment.
  await expect.poll(async () => (found = await look()), { timeout: 15_000, message: `no record under ${list}: seed one (scripts/seed.ts)` }).toBeTruthy();
  return found;
}

/** A draft post, written straight to the emulator (posts are made from photos in Drive, which the seed has none of), so Posts has a record to open. Removed afterwards: posts.spec expects none. */
async function addDraftPost(api: APIRequestContext): Promise<string> {
  const docs = `http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents`;
  const headers = { authorization: "Bearer owner" };
  const artists = ((await (await api.get(`${docs}/artists`, { headers })).json()) as { documents: { name: string; fields: { slug?: { stringValue: string } } }[] }).documents;
  const artistId = artists.find((d) => d.fields.slug?.stringValue === ARTIST_SLUG)!.name.split("/").pop()!;
  const now = new Date().toISOString();
  const res = await api.post(`${docs}/artists/${artistId}/posts`, { headers, data: { fields: {
    artistId: { stringValue: artistId }, title: { stringValue: "Controls size check draft" }, caption: { stringValue: "" }, aspect: { stringValue: "4:5" }, status: { stringValue: "draft" },
    createdAt: { timestampValue: now }, updatedAt: { timestampValue: now },
    media: { arrayValue: { values: [{ mapValue: { fields: { driveFileId: { stringValue: "controls-check-photo" }, mimeType: { stringValue: "image/jpeg" } } } }] } },
  } } });
  expect(res.ok(), await res.text()).toBeTruthy();
  return ((await res.json()) as { name: string }).name;
}

const STATIC = [
  "/calendar", "/shows", "/songs", "/setlists", "/rehearsals", "/releases", "/todos", "/contacts", "/stage-plots", "/posts", "/fans", "/email-list", "/merch", "/website", "/me", "/review", "/tours",
  "/money", "/money/expense", "/money/shows", "/money/people", "/money/years", "/money/categories", "/money/projects",
  "/booking", "/booking/venues", "/booking/pitches", "/booking/campaigns", "/booking/campaigns/ongoing", "/booking/promoters", "/booking/festivals", "/booking/contacts", "/booking/acts", "/booking/calendars",
  "/booking/templates", "/booking/network", "/booking/email/new", "/booking/email/search", "/booking/email/find",
  "/admin/artist", "/admin/people", "/admin/lineups", "/admin/fields", "/admin/checklists", "/admin/venue-types", "/admin/money", "/admin/history", "/admin/google", "/admin/mcp",
  "/shows/new", "/songs/new", "/releases/new", "/tours/new", "/welcome",
];
// [list page, href pattern, extra query strings to open, row test id prefix when rows open on click rather than through a link]
const DETAILS: [string, string, string[], string?][] = [
  ["/shows", "/shows/[A-Za-z0-9]+$", ["", "?tab=money"]],
  ["/songs", "/songs/[A-Za-z0-9]+$", [""]],
  ["/setlists", "/setlists/[A-Za-z0-9]+$", [""]],
  ["/rehearsals?tab=past", "/rehearsals/[A-Za-z0-9]+$", [""]], // the seeded rehearsals are dated in the past; Upcoming is empty
  ["/releases", "/releases/[A-Za-z0-9]+$", [""]],
  ["/tours", "/tours/[A-Za-z0-9]+$", [""]],
  ["/posts", "/posts/[A-Za-z0-9]+$", [""]],
  ["/stage-plots", "/stage-plots/[A-Za-z0-9]+$", [""]],
  ["/money/projects", "/money/projects/[A-Za-z0-9]+$", [""], "project-row-"],
  ["/booking/pitches", "/booking/pitches/[A-Za-z0-9]+$", ["", "?tab=details", "?tab=events"]],
  ["/booking/venues", "/booking/venues/[A-Za-z0-9]+$", ["", "?tab=details", "?tab=events"]],
  ["/booking/promoters", "/booking/promoters/[A-Za-z0-9]+$", ["", "?tab=details"]],
  ["/booking/festivals", "/booking/festivals/[A-Za-z0-9]+$", ["", "?tab=details"]],
  ["/booking/acts?show=all", "/booking/acts/[A-Za-z0-9]+$", [""]],
  ["/contacts", "/contacts/[A-Za-z0-9]+$", [""]],
];

type Offender = { what: string; h: number; w: number };
async function offenders(page: Page): Promise<Offender[]> {
  return page.evaluate(({ maxH, maxSelectW }) => {
    const bad: { what: string; h: number; w: number }[] = [];
    const sel = 'input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="hidden"]):not([type="range"]):not([type="color"]), select, button.btn, a.btn, button.icon-btn, button[aria-pressed], [role="group"] > button, [role="radiogroup"] button, [role="radiogroup"] label, button:not([role="tab"]):not([class*="card"]):not([data-testid*="cell"]):not([data-testid^="day-"]):not(.sheet-rownum):not(.val)';
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      if (el.closest("dialog:not([open])")) continue;
      // Not controls: a calendar day, the Year in Review's full-height prev/next, a grid's row number.
      if (el.matches('[data-testid^="day-"], [data-testid^="review-"], .sheet-rownum, .val')) continue;
      // A picture tile (a gear icon to drag onto the stage, a photo thumbnail) is marked data-tile: it is the picture, not a form control.
      if (el.closest("[data-tile]")) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.opacity === "0" || cs.position === "absolute" && el.getAttribute("type") === "radio") continue;
      // A plain button that holds a lot (a card you can press, a calendar day) is not a control: only short labels count.
      if (el.tagName === "BUTTON" && !el.matches("button.btn, button.icon-btn, button[aria-pressed], [role=group] > button, [role=radiogroup] button") && (el.innerText ?? "").trim().length > 24) continue;
      const name = `${el.tagName.toLowerCase()}${el.getAttribute("data-testid") ? `[${el.getAttribute("data-testid")}]` : el.getAttribute("aria-label") ? `[${el.getAttribute("aria-label")}]` : ""}`;
      if (r.height > maxH) bad.push({ what: `${name} is ${Math.round(r.height)}px tall`, h: r.height, w: r.width });
      if (el.tagName === "SELECT" && r.width > maxSelectW && !el.hasAttribute("data-wide")) bad.push({ what: `${name} is ${Math.round(r.width)}px wide`, h: r.height, w: r.width });
    }
    return bad;
  }, { maxH: MAX_HEIGHT, maxSelectW: MAX_SELECT_WIDTH });
}

// One test per page (a cold `next dev` compile of each route is slow), sharing one signed-in browser per width.
for (const width of [1280, 1920]) {
  test.describe(`form controls stay compact at ${width}px`, () => {
    let ctx: BrowserContext;
    let page: Page;
    test.beforeAll(async ({ browser }) => {
      ctx = await browser.newContext({ viewport: { width, height: 900 } });
      page = await ctx.newPage();
      await signIn(page);
    });
    test.afterAll(async () => { await ctx.close(); });

    const check = async (url: string) => {
      await settle(page, url);
      expect((await offenders(page)).map((o) => o.what), `${url}: controls taller than 40px, or a dropdown wider than 360px`).toEqual([]);
    };
    for (const path of STATIC) {
      test(path, async () => { test.setTimeout(120_000); await check(A(path)); });
    }
    for (const [list, re, queries, rowPrefix] of DETAILS) {
      test(`${list} > first record`, async ({ request }) => {
        test.setTimeout(180_000);
        const draft = list === "/posts" ? await addDraftPost(request) : null;
        try {
          const href = await firstLink(page, list, re, rowPrefix);
          expect(href, `no record under ${list}: seed one (scripts/seed.ts)`).toBeTruthy();
          for (const q of queries) await check(href! + q);
        } finally {
          if (draft) await request.delete(`http://${FIRESTORE}/v1/${draft}`, { headers: { authorization: "Bearer owner" } });
        }
      });
    }
  });
}
