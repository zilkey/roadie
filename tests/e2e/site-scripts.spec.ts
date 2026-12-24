import { test, expect, type Page } from "@playwright/test";
import { renderSite, type SiteFile } from "@/server/sites/render";
import { APP, ARTIST_SLUG, AUTH, FIRESTORE } from "./env";

// JavaScript on an artist's website (docs/designs/sites, JavaScript). The first tests need no app: a rendered site, answered under its
// own headers in a real browser, with stand-in YouTube players (the suites never reach YouTube).

const SITE = "https://nora-quill.web.app";
const data = { artistName: "Nora Quill", shows: [], links: [] };

/**
 * A stand-in for YouTube's player, as recorded from real embeds on 2026-12-24: silent until greeted (and deaf for its first 600 ms), then
 * infoDelivery messages, and onStateChange once asked for. Its button plays and pauses it.
 */
const PLAYER = `<!doctype html><button id="b">paused</button><script>
  var id = null, wants = false, ready = false, api = new URL(location).searchParams.get("enablejsapi") === "1";
  setTimeout(function () { ready = true; }, 600);
  function send(m) { if (id === null) return; m.id = id; m.channel = "widget"; parent.postMessage(JSON.stringify(m), "*"); }
  function state(s) { send({ event: "infoDelivery", info: { playerState: s, currentTime: 1 } }); if (wants) send({ event: "onStateChange", info: s }); }
  function set(on) { b.textContent = on ? "playing" : "paused"; if (on) { state(-1); state(3); state(1); } else state(2); }
  b.onclick = function () { set(b.textContent !== "playing"); };
  addEventListener("message", function (e) {
    if (!api || !ready) return;
    var m = JSON.parse(e.data);
    if (m.event === "listening") { id = m.id; send({ event: "initialDelivery", info: { playerState: 5 } }); }
    if (m.event === "command" && m.func === "addEventListener" && m.args[0] === "onStateChange") wants = true;
    if (m.event === "command" && m.func === "pauseVideo" && b.textContent === "playing") set(false);
  });
</script>`;

/** Answer SITE with a published render of these files, headers and all, and YouTube with the stand-in. */
async function serve(page: Page, files: SiteFile[]) {
  const r = renderSite({ files, data }, { mode: "public", target: "live", defaultHost: "nora-quill.web.app" });
  await page.route(`${SITE}/**`, (route) => {
    const p = new URL(route.request().url()).pathname;
    const f = r.files[p === "/" ? "/index.html" : p];
    if (!f || !("text" in f)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ body: f.text, headers: { ...r.config.headers[0].headers, "content-type": f.type } });
  });
  await page.route(/^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//, (route) => route.fulfill({ contentType: "text/html", body: PLAYER }));
}
const home = (body: string): SiteFile => ({ path: "index.html", kind: "page", body });

test("starting one YouTube video pauses the one that was playing, also one further down that loads later", async ({ page }) => {
  await serve(page, [home(`<iframe id="v1" src="https://www.youtube.com/embed/one"></iframe><iframe id="v2" src="https://www.youtube-nocookie.com/embed/two?rel=0"></iframe>`
    + `<div style="height:9000px"></div><iframe id="v3" loading="lazy" src="https://www.youtube.com/embed/three"></iframe>`)]);
  await page.goto(SITE);
  const video = (n: number) => page.frameLocator(`#v${n}`).locator("#b");
  // The players answer the page only once they are ready; wait for each, as a person who has seen the page would.
  const answered = (n: number) => expect.poll(() => page.frames().find((f) => f.url().includes(["", "one", "two", "three"][n]))?.evaluate("wants")).toBe(true);
  await answered(1); await answered(2);
  await video(1).click();
  await expect(video(1)).toHaveText("playing");
  await video(2).click();
  await expect(video(1)).toHaveText("paused");
  await expect(video(2)).toHaveText("playing");
  await video(1).click();
  await expect(video(2)).toHaveText("paused");
  await expect(video(1)).toHaveText("playing");
  await page.locator("#v3").scrollIntoViewIfNeeded();
  await answered(3);
  await video(3).click();
  await expect(video(1)).toHaveText("paused");
  await expect(video(3)).toHaveText("playing");
  // pausing by hand starts nothing
  await video(3).click();
  for (const n of [1, 2, 3]) await expect(video(n)).toHaveText("paused");
});

test("script.js runs on the page; injected inline script, eval and calls to other sites don't", async ({ page }) => {
  let reached = false;
  await page.route("https://other.example/**", (route) => { reached = true; return route.fulfill({ body: "ok", headers: { "access-control-allow-origin": "*" } }); });
  await serve(page, [home(`<p id="out">before</p>`), { path: "script.js", kind: "script", body: `
    const out = document.getElementById("out"), did = ["ran"];
    const s = document.createElement("script"); s.textContent = "window.inline = true"; document.body.append(s);
    if (window.inline) did.push("inline");
    try { eval("1"); did.push("eval"); } catch {}
    fetch("https://other.example/x").then(() => did.push("fetch"), () => {}).finally(() => { out.textContent = did.join(); });` }]);
  await page.goto(SITE);
  await expect(page.locator("#out")).toHaveText("ran");
  expect(reached).toBe(false);
});

test("the app's preview runs the draft's script.js, cut off from the app", async ({ page }) => {
  const auth = await page.request.post(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo`, { data: {
    postBody: `id_token=${encodeURIComponent(JSON.stringify({ sub: "dev-rudy", email: "rudy@example.com", email_verified: true, name: "Rudy" }))}&providerId=google.com`,
    requestUri: "http://localhost", returnIdpSignInMethod: true, returnSecureToken: true,
  } });
  const token = ((await auth.json()) as { idToken: string }).idToken;
  const a = await page.request.get(`http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents/artists?pageSize=300`, { headers: { authorization: "Bearer owner" } });
  const artistId = ((await a.json()) as { documents: { name: string; fields: { slug?: { stringValue: string } } }[] }).documents.find((x) => x.fields.slug?.stringValue === ARTIST_SLUG)!.name.split("/").pop()!;
  const cmd = async (name: string, input: unknown) => {
    const res = await page.request.post(`${APP}/api/commands/${name}`, { data: input, headers: { authorization: `Bearer ${token}`, "x-artist-id": artistId } });
    expect(res.ok(), `${name}: ${await res.text()}`).toBeTruthy();
  };
  await cmd("site.write", { path: "videos.html", body: `<h1>Videos</h1><p id="out">before</p>` });
  await cmd("site.write", { path: "script.js", body: `
    const out = document.getElementById("out"), did = ["ran"];
    try { parent.document.title; did.push("app page"); } catch {}
    try { localStorage.length; did.push("app storage"); } catch {}
    if (out) fetch("${APP}/api/version").then(() => did.push("app server"), () => {}).finally(() => { out.textContent = did.join(); });` });
  try {
    await page.goto("/signin");
    await page.getByTestId("dev-rudy").click();
    await expect(page).toHaveURL(/\/calendar$/);
    await page.getByTestId("more-toggle").click();
    await page.getByTestId("more-website").click();
    await page.getByTestId("site-page-videos").click();
    const frame = page.frameLocator('[data-testid="site-preview"]');
    await expect(frame.locator("h1")).toHaveText("Videos");
    await expect(frame.locator("#out")).toHaveText("ran");
    await expect(page.getByTestId("site-video-note")).toHaveCount(0);
    await cmd("site.write", { path: "videos.html", body: `<h1>Videos</h1><iframe src="https://www.youtube.com/embed/a"></iframe>` });
    await page.reload();
    await page.getByTestId("site-page-videos").click();
    await expect(page.getByTestId("site-video-note")).toBeVisible();
  } finally {
    await cmd("site.remove", { path: "script.js" });
    await cmd("site.remove", { path: "videos.html" });
  }
});
