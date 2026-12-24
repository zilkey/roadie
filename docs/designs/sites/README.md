# Sites: Roadie writes, previews and publishes artists' websites

Status: built and serving Ingrid Avison's site at `ingrid-avison.web.app`. Not done: the DNS change that moves
`ingridavison.com` off Bandzoogle ([Cutover and rollback](#cutover-and-rollback)). Issue: zilkey/roadie-issues#90.
Canvas: https://claude.ai/artifact/D7uszAiyCLJbhgHBwPLCKE

This file describes what is built. Parts of the first proposal that were never built are listed once, under
[Not built](#not-built), and nowhere else. The contact form, the mailing-list signup and the Kit connection are in
[forms-email.md](forms-email.md).

## What an artist gets

Roadie hosts an artist's website. The editor is the Roadie chat panel next to a preview: you ask Roadie (the assistant) for
a change, it edits the draft, and the preview updates. The public site changes only when a person presses **Publish**. The
one automatic change is the **data refresh**: when the shows or links a site lists change, the published pages are
rendered again with today's data, and no draft edit goes with it. Any published version can be rolled back.

Published pages are static HTML. A site may have one JavaScript file of its own ([JavaScript](#javascript)). Each artist has a live site and a staging site.

Two requirements shaped the design:

1. **An outage of the Roadie app must not take the pages down.** The app (`roadie-web-prod`) can be broken or part-way
   through a rollout, and every published page keeps serving. Editing, publishing, the refresh **and the forms** stop: the
   contact form and (with Kit or no provider) the signup form post to the app. Only a pasted provider form keeps working.
2. **Roadie does not send to the mailing list.** The provider (Kit) holds the list of record and does all sending,
   unsubscribes and compliance. Roadie keeps its own copy of who signed up (Fans) and passes signups on.

## Terms

| Term | Meaning |
| --- | --- |
| **Roadie app** | The Next.js app at app.myroadie.online (`roadie-web-prod` in project `roadie-prod-iab`). |
| **Roadie (the assistant)** | The chat panel in the app. Its tools are app commands; `src/server/assistant/policy.ts` decides which. |
| **Website page** | The app page at `/artists/{slug}/website` (admins; shown when `artists.features.sites` is on): the preview, Publish, History and Forms. "Website › Forms" is its Forms card. |
| **Draft** | The site's editable files in Firestore: pages, partials, one stylesheet, one script (`script.js`), `site.json` and images. The assistant changes only the draft. |
| **Version** | One release to one Hosting site: an immutable record of every file's source and of the files Hosting serves. Versions are numbered 1, 2, 3… per artist, across live and staging. (They aren't called releases, because `releases` are the music records.) |
| **Live** / **Staging** | Each artist's two Firebase Hosting sites. Staging is never indexed by search engines. |
| **Preview** | The draft, or a version, rendered inside the app. It isn't public. |
| **Block** | A tag such as `<roadie-shows>` in a page, replaced with Roadie data when a version is rendered. |
| **Person only** | A command the assistant and MCP can never call: it's in `EXCLUDED` (`policy.ts`) and its roles leave out `mcp`. |

## How it works

```
 EDIT (app up)                    RELEASE (app up)                        SERVE (no app needed)
 Website page                     publish / promote / rollback /          visitor → ingrid-avison.web.app
   preview = render(draft)        refresh, all through releaseVersion():    │      (ingridavison.com after cutover)
   chat → site.* commands           build a Hosting version → lease       Firebase Hosting, project roadie-prod-iab
       │                            → release → record                    global CDN, static files only
       ▼
 Firestore (roadie-prod-iab)                                              FORMS (app needed)
   sites, sitePages, siteSources,                                         contact, signup → POST app.myroadie.online
   siteAssets, siteVersions, siteMessages                                 /api/site-forms/{artistId}/… (forms-email.md)
```

Serving a page calls nothing in the app or Firestore. A form post does.

## Hosting

Every version is a complete set of static files: HTML, CSS, JavaScript, images, `sitemap.xml` and `robots.txt`. Firebase Hosting serves
them from Google's CDN, with versions, releases and rollback built in.

| Need | How Firebase Hosting covers it |
| --- | --- |
| Independent of the app | Hosting is a different product from App Hosting, so a broken `roadie-web-prod` doesn't touch it. |
| Upload only what changed | The REST API takes the SHA-256 of each gzipped file and returns only the hashes it lacks. |
| Atomic switch | `releases.create` points a site at a finalized version; every request switches at once. |
| Rollback | A new release pointing at an older version. |
| History | `retainedReleaseCount` on the live channel is set to 100 when a site is created. |
| Redirects, headers | A version's serving config holds the 301s from `site.json`, the headers (CSP, `X-Robots-Tag` on staging) and `cleanUrls`. |
| Custom domains and TLS | Added by hand in the Firebase console or its API ([Cutover](#cutover-and-rollback)). Roadie has no code for them. |

- **Project.** Sites are in `roadie-prod-iab`, the app's own project (`SITES_HOSTING_PROJECT` in `apphosting.yaml`). They are
  still on their own origins (`*.web.app`, the artist's domain), never under `myroadie.online`, so a page can't reach the
  app's cookies.
- **Two Hosting sites per artist**, `<slug>` (live) and `<slug>-staging`. A project holds at most 36 Hosting sites: 18
  artists.
- **Access.** The app calls the Hosting REST API as its own service account. `src/server/integrations/hosting.ts` is the
  client; with `SITES_HOSTING_PROJECT` unset (dev, tests, e2e) an in-memory fake in the same file answers.

## Storage

Schemas are in `src/schema/sites.ts`; `src/server/sites/store.ts` is the only module that reads or writes them. All of it
is under the artist (`artists/{artistId}/sites/{artistId}/…`), server-written, with no client rule.

```
sites/{artistId}        the site: hosting {project, liveSite, stagingSite}, liveVersion?, stagingVersion?, nextN,
                        autoRefresh, refreshPaused {live?, staging?}, lease?, checkedAt?, lastError?,
                        forms {contactEmail?, seen {uid → ms}}
  sitePages/{pageId}    the draft, one doc per file; pageId = sha256(path), so a path can't exist twice
  siteSources/{sha256}  a file's source as published; immutable
  siteAssets/{sha256}   an image's bytes (at most ~950 KB; the import script resizes to 2000 px)
  siteVersions/{n}      one release: site, state pending|done|failed, kind publish|promote|rollback|refresh|reconcile,
                        sources {path → sha256} | null, blockInputs, outputs, hostingVersion, by, at, note?, error?
  siteMessages/{id}     a contact-form message (forms-email.md)
kitConnections/{artistId}   the Kit API key and webhook secret, encrypted (forms-email.md); top level, server only
```

- **One site per artist.** Its id is the artist's id.
- **Creating a site** is `npx tsx scripts/sites.ts create --artist <id>` (also `import`, `publish`, `promote`, `status`).
  It creates the two Hosting sites and the site doc, and turns on `artists.features.sites`.
- **The Writer touches only the draft.** `sitePages` writes autosave, join the assistant's run and can be undone. Everything
  else is written by the release and forms code with the Admin SDK, stamped by `stampSystem`, so undoing an edit run can
  never move a public site.
- **`site.json` is a draft file** (`kind: config`): `title`, `description`, `canonicalHost` (the production host that
  canonical tags, the sitemap and the forms' allowed origins use; missing means the live `web.app` host), `fonts`, the 301
  `redirects`, and the signup settings (`signupForm`, `signupUrl`). It is published and rolled back like any page, and a
  refresh never ships config nobody published.
- **Sources are content-addressed.** Every version lists its `sources`, so any version's pages can be rendered again.
  Blocks always use the data current at render time.
- **Images live in Firestore** (`siteAssets`), not Storage. They come in through the Website page, a chat
  ([mcp-site-editing.md](mcp-site-editing.md)) or `scripts/sites.ts import`.
- **Retention.** Nothing here expires by itself. Versions and sources are kept so any version can be rolled back to.
  **Contact messages (`siteMessages`) are kept until someone deletes them**: there is no TTL, on purpose, so a message is
  never lost. They hold a visitor's name, email and words, so a visitor's request to delete theirs is done by hand
  (delete the doc; no command does it yet). The per-visitor and per-day form counters (`usage`) expire after two days.
- **Backups.** Firestore's managed backups (daily kept 7 days, weekly kept 4 weeks; `docs/BACKUP.md`) include all of it.

## Rendering and releasing

### render()

`renderSite` / `renderPage` in `src/server/sites/render.ts` are behind the preview and every version.

1. **Sanitize the author's source** ([Security](#security)). This is the only HTML a person or the assistant wrote.
2. Expand partials (header, footer) into each page.
3. Insert the **generated, trusted nodes**, after sanitizing so they're never stripped: block output (the forms among it),
   `<link rel="canonical">` on `canonicalHost`, Open Graph and Twitter tags, and JSON-LD with every `<` written as `<`.
4. Add the thank-you pages a form needs, unless the author wrote their own: `message-sent` for a contact form;
   `subscribed` and `check-email` for a signup that posts to Roadie.
5. Write `sitemap.xml` and `robots.txt` (allow all, plus the sitemap link), the same for live and staging. `robots.txt`
   never says `Disallow`, because that would hide staging's `noindex` header from crawlers.
6. Images: a version includes them as files; the preview signs them through `/api/sites/img` (scope `siteImg`) and inlines
   the CSS, so the sandboxed preview needs no sign-in.
7. Build the Hosting config: the 301s and the security headers. Staging adds `X-Robots-Tag: noindex`.

It also returns `blockInputs`: a hash of the data the blocks used (the public shows, the links, the artist's name, how
the forms are set up) and of the renderer's own version, so a renderer change rebuilds every site at the next refresh.

### Building and releasing

Two functions in `src/server/sites/publish.ts`:

- **`buildVersion`** runs before any lease is taken: it renders, creates a Hosting version with its config, uploads the
  gzipped files Hosting lacks, and finalizes. If the release is then refused, a build made by this call is deleted.
- **`releaseVersion`** is the only code that changes what a Hosting site serves.
  1. **Lease and check**, in one transaction: take `sites.lease` for 120 seconds or fail with "Someone is publishing";
     refuse if the site's pointer no longer equals `baseVersion` (every caller passes it, so nothing built from an older
     version can undo a newer Publish); take `n = nextN`; write `siteVersions/{n}` as `pending`.
  2. **Guard**: confirm the lease is still ours with time left.
  3. **Release**: `releases.create` with the message `roadie:{n}:{leaseToken}`, which is how reconcile recognizes Roadie's
     own releases even after a crash right after this call.
  4. **Record**, in one transaction: mark the version `done`, move `liveVersion` or `stagingVersion`, set or clear the
     refresh pause (a rollback sets it; a publish or promote clears it), and clear the lease.

  An error before step 3 marks the version `failed`. An error in step 3 or 4 leaves it `pending`, because the release may
  have landed; reconcile then settles it. Either way `sites.lastError` says what happened, and the Website page shows it.

**Reconcile** (`site.reconcile`, and the first step of every refresh) makes the version docs match what Hosting serves. It
takes the same lease, reads each site's releases, settles `pending` and `failed` versions by their `roadie:` message, and
moves the pointers to the newest release. A release Roadie didn't make (a rollback in the Firebase console) is recorded as
a `kind: reconcile` version and pauses refresh for that site; with no matching version its `sources` is `null`, so it
can't be rebuilt, refreshed or promoted.

### The commands that release

- **`site.publish({site})`** builds from the draft and releases to staging or live.
- **`site.promote()`** builds staging's `sources` with current data and releases to live. The files normally match
  staging's, so nothing uploads.
- **`site.rollback({site, n})`** re-releases a held Hosting version without building (or rebuilds from that version's
  sources once Hosting has dropped it), and **pauses refresh** for that site until the next publish or promote, so a
  refresh never rebuilds over the version someone chose.

All three run through the normal command route. Only a site's first publish uploads much, and that one runs from
`scripts/sites.ts`.

## Blocks

A page may contain only these. An unknown block fails validation when the page is saved.

```html
<roadie-shows limit="10"></roadie-shows>   upcoming public shows, plus MusicEvent JSON-LD
<roadie-links></roadie-links>              the artist's links, plus MusicGroup JSON-LD with sameAs
<roadie-contact></roadie-contact>          the contact form (forms-email.md)
<roadie-signup></roadie-signup>            the mailing-list signup (forms-email.md)
```

Public shows follow the Bandsintown rule (`bandsintownEligible`, `src/lib/bandsintown.ts`): confirmed, today or later in
the artist's time zone, not deleted, at a venue or festival. Output is plain HTML with documented classes that the
site's CSS styles.

## JavaScript

- **`script.js`** is a draft file beside `style.css` (`kind: script`): one plain JavaScript file for the whole site. It is
  written, versioned, published, restored and rolled back like the stylesheet. Every page loads it as
  `<script defer src="/script.js?v=<hash>">`, only when it exists and isn't blank. A write that doesn't parse is refused with
  the line; nothing else about it is checked.
- **Who.** Only a person who is an admin of the band writes, edits, removes, restores or (from chat) undoes it
  (`requireArtistAdmin`), whatever key or chat they use. An AI-only login that may edit pages can't.
- **Pages stay without script.** `<script>` and `on*` attributes are still removed from pages, and the write's answer says to
  use `script.js`.
- **One YouTube video at a time** is built in (`src/server/sites/youtube.ts`). On a page with two or more YouTube embeds,
  render adds `enablejsapi=1` to each and loads `/roadie-youtube.js`, a file of ours served from the site. It greets each player
  and pauses the others when one starts, with the `postMessage` messages YouTube's own `iframe_api` script uses. YouTube
  doesn't document those messages. If it changes them, videos still play but stop pausing each other. The documented way
  would load Google's script into the page (`script-src https://www.youtube.com`), giving it the whole page; we chose not to.
  Checked against real embeds on 2026-12-24, `www.youtube.com` and `www.youtube-nocookie.com`.
- **`RENDER_VERSION` was not raised** for this, so no site is rebuilt just for it. A site gets it at its next publish, or at
  the next refresh its shows or links cause.

## Data refresh

Blocks are filled at render time, so they go stale. The refresh compares what the blocks would show now with what they
showed when each site's current version was built.

- **Schedule.** `.github/workflows/site-refresh.yml` calls `/api/cron/site-refresh` every 10 minutes with GitHub's OIDC
  token (`src/server/cronAuth.ts`).
- **Reconcile first**, for every site, whether or not `autoRefresh` is on.
- **Then**, for each site with `autoRefresh` on and each of its two Hosting sites: skip it if refresh is paused there, if
  the lease is held, or if the current version has `sources: null`. Otherwise compute `blockInputs`; if they differ, build
  from that version's own `sources` (never the draft) and release with `kind: refresh`.
- **What triggers it**: a show created, moved, cancelled, deleted or passing its date; a link or the artist's public name
  edited; Kit connected or disconnected (the signup form changes where it posts); a new renderer version.
- **Failures are loud.** A site that couldn't be reconciled or refreshed gets `sites.lastError` ("The show-list refresh
  failed: …"), shown on the Website page, and the cron route answers 500 for that run, so the workflow goes red. The other
  sites are still done. Someone publishing at the same moment is not a failure: the next run picks it up.
- **Turning it off.** The Website page has "Update shows automatically" (`sites.autoRefresh`). When it's off, the header
  says the shows changed since the last publish.
- **If the app is down,** sites keep their last render.

## The Website page

- **Layout.** The preview on the left, the Roadie panel on the right. Above the preview: a page picker, **Draft / Staging
  / Live** and **Desktop / Phone**.
- **Header.** "N changes not published" (from source hashes), **History**, **Publish to staging**, **Promote**, **Publish**.
  Publish confirms the target, the changed files and an optional note.
- **History.** Each version: number, site, kind, who, when and the note, with **View** and **Roll back**.
- **Viewing Staging, Live and old versions** renders that version from its frozen sources (`site.preview` with `n`), in the
  same sandboxed frame as the draft.
- **Forms.** Where contact mail goes, the Kit connection, a pasted provider form, and every message received
  (forms-email.md).
- **Photos.** Pick, drag, replace or remove the draft's photos.
- **Roles.** Admins edit and publish. The assistant and MCP edit the draft, and for an admin they also add photos, change a
  few settings and the band's links, publish and roll back live, through their own commands
  ([mcp-site-editing.md](mcp-site-editing.md)). Neither gets the app's publish, promote, rollback or settings commands,
  forms or Kit. `site.json` is changed only through `site.settings.set` and `site.restore`, which keep its form action,
  domain and outside redirects: `site.write`, `site.edit` and `site.remove` refuse that path from the assistant or MCP.

## Commands

In `src/server/commands/sites.ts`, and the chat tools in `siteChat.ts` (the table in
[mcp-site-editing.md](mcp-site-editing.md)). The server works out the site from `ctx.artistId`; an artist with no site
gets a 403.

| Command | Roles | Assistant / MCP | Does |
| --- | --- | --- | --- |
| `site.status` | members | yes | draft changes vs live, the two pointers, whether shows changed, `lastError` |
| `site.pages` | members | yes | list draft files |
| `site.read({path})` | members | yes | one draft file |
| `site.write({path, body})` | admins | yes | create or replace a draft file (sanitized and validated) |
| `site.edit({path, find, replace})` | admins | yes | a small change; fails unless `find` appears exactly once |
| `site.remove({path})` | admins | yes | remove a draft file |
| `site.versions({limit})` | members | yes | History |
| `site.preview({path, site?, n?})` | members | **no** | a page of the draft or of a version, prepared for the preview frame |
| `site.publish({site, note?})` | admins | **no** | see above |
| `site.promote({note?})` | admins | **no** | see above |
| `site.rollback({site, n})` | admins | **no** | see above |
| `site.reconcile()` | admins | **no** | see above |
| `site.settings.update({autoRefresh?, contactEmail?})` | admins | **no** | the refresh switch; where contact mail goes |
| `site.forms()` | admins | **no** | Website › Forms: the settings, the Kit connection, the last 50 messages |
| `site.forms.resend({id})` | admins | **no** | email a message that wasn't emailed |
| `site.forms.alert()` / `site.forms.seen()` | admins | **no** | the app's "new website messages" banner, and clearing it |
| `site.kit.connect({apiKey})` / `site.kit.setForm({formId})` / `site.kit.disconnect()` | admins | **no** | the Kit connection |

The "no" rows are in `EXCLUDED` in `policy.ts` and their roles leave out `mcp`. A change to a "yes" row's description or
input means running `npm run check:roadie:claude` and `npm run check:roadie:vertex`.

## Security

- **Separate origin.** Sites are on their own hosts, never under `myroadie.online`.
- **Preview.** An `<iframe srcdoc>` with `sandbox="allow-scripts allow-popups"` and **never `allow-same-origin`**:
  `script.js` runs there with an opaque origin, so it can't reach the app's page, storage or cookies. The page carries its own
  CSP (`PREVIEW_CSP`), which blocks calls to other sites as the published one does. The built-in YouTube script is left out,
  because YouTube doesn't play inside such a frame; the page says so. Images in it are signed
  links, served with `Content-Security-Policy: sandbox` and `nosniff`, so an SVG opened on its own can't run script either.
- **Sanitizer.** An allowlist built on `cheerio` (`src/server/sites/sanitize.ts`), run on the author's source at every
  write and again at render. It keeps known elements and attributes, the blocks, and `<iframe>` only from the embed
  allowlist (Spotify, YouTube, Bandcamp, SoundCloud). It removes `<script>`, `<object>`, `<embed>`, `<base>`,
  `<meta http-equiv>`, `<form>` and form controls, every `on*` attribute, `javascript:` URLs, `data:` URLs other than
  images, and `@import` in CSS. An element it doesn't know is unwrapped, and what was inside it is checked like anything
  else, however deeply such elements are nested.
- **Site headers**, in every version's config:

  ```
  default-src 'none'; script-src <'none', or 'self' when the site serves a script file>; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
  font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; frame-src <embed allowlist>;
  form-action <'none', or 'self' plus where the forms post>; base-uri 'none'; object-src 'none'; frame-ancestors 'none'
  ```

  plus `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin` (YouTube refuses to play an
  embed that doesn't say which site it is on, "Error 153"; for the same reason an iframe's own `referrerpolicy` is kept only when
  it still sends the origin).
- **What a site's script can and can't do.** `script-src 'self'` with no `'unsafe-inline'` or `'unsafe-eval'` means only
  `/script.js` and `/roadie-youtube.js` run: markup that slips past the sanitizer still can't. There is no `connect-src`, so
  `default-src 'none'` blocks `fetch`, beacons and sockets; images, frames and form posts keep their allowlists. The site is
  on its own origin, with no login or cookies to steal. **What remains:** the script can change anything a visitor sees and
  can send the visitor to another address, which a CSP can't stop, so a bad script could show a false form and carry off what
  is typed. Hence admins only, and the same publish steps: a chat's publish lists "the JavaScript that runs on every page" when
  it changed, and any new outside address written in it (one put together from pieces can't be seen).
- **Tenant isolation.** Every command resolves the site from `ctx.artistId`. The public form endpoints take the artist's id
  from the URL the published page was rendered with, and accept posts only from that site's own hosts (forms-email.md).

## When it breaks

| What fails | Public pages | Forms | Editing and publishing | What to do |
| --- | --- | --- | --- | --- |
| The Roadie app is down, or a bad deploy | Unaffected | **Fail** (the browser shows an error; nothing is stored). A pasted provider form still works. | Unavailable | Fix the app. Put an email address on the contact page as the fallback. |
| Firestore outage | Unaffected | Fail | Unavailable | Wait. |
| Firebase Hosting outage | **Down** until it recovers | n/a | Releases fail cleanly; reconcile tidies up | Wait. There is no standby. |
| A bad publish | Wrong until rolled back | | | Website › History › Roll back. With the app down: the Firebase console (Hosting › Release history); reconcile records it later. |
| A refresh fails | A little stale | | The Website page shows the error; the workflow run is red | Read `lastError`; publish again, or fix what it names. |
| Shows change while the app is down | A little stale | | | Refresh runs when the app is back. |
| A Hosting site is deleted | Down | | | `scripts/sites.ts create` (it re-creates missing Hosting sites), then `publish` to staging and `promote`. |
| Gmail or Kit trouble | Unaffected | See the table in forms-email.md | | |

## Cutover and rollback

Moving `ingridavison.com` from Bandzoogle to Roadie. The domain is registered at Squarespace, but **its DNS is at
Bandzoogle** (nameservers `dns1-4.sitezoogle.com`), so records are edited in Bandzoogle's DNS Manager. Mail for the domain
is at `mx1` / `mx2.emailsrvr.com` and must keep working. Jeff makes the DNS changes; nothing in Roadie edits DNS.
`~/workspace/roadie-oneoffs/ingrid-site/domain-check.sh` (read only) prints the state of every step below.

**Before**

1. Write down the whole zone as it is now (every A, AAAA, CNAME, MX, TXT). These are the rollback values.
2. Live serves the version you mean to launch, and its `site.json` has `"canonicalHost": "ingridavison.com"` and the 301s
   from the old site's URLs. The forms accept posts from `ingridavison.com` and `www.` only once a live version with that
   `canonicalHost` is published.
3. The custom domains exist in Firebase Hosting: the apex and `www` on `ingrid-avison`, `staging.` on
   `ingrid-avison-staging` (added 2026-12-03).
4. Kit: the confirming form is chosen in Website › Forms, and Ingrid's Bandzoogle subscribers are imported into Kit with
   Kit's own importer.

**The change** (only these records; leave MX and every other record alone)

5. Apex `A` → `199.36.158.100`. Remove any apex `AAAA`.
6. `www` `CNAME` → `ingrid-avison.web.app`.
7. Add the `TXT` records Hosting asks for, if it still wants any (`domain-check.sh` lists them).
8. Optional: `staging` `CNAME` → `ingrid-avison-staging.web.app`.

**After**

9. Wait for Hosting to show each domain connected with an active certificate (minutes to a few hours). Until then
   visitors may see a certificate warning; do the change when that matters least.
10. Check `https://ingridavison.com/` and `https://www.ingridavison.com/` (which redirects to the apex), and one old URL
    from the 301 map.
11. Send one real contact message and one real signup from the apex, and one of each from `www`. The message must arrive
    by email and show in Website › Forms; the signup must show in Fans and in Kit, and its confirmation email must come.
12. Send yourself an email at the domain: MX still works.
13. Add the sitemap in Search Console.

**Rollback**

- **Of the cutover:** put the apex `A` (and `AAAA`, if there was one) and the `www` record back to the values from step 1.
  Bandzoogle serves again as soon as DNS has spread (the records' TTL). Nothing in Roadie needs undoing.
- **Of a bad version:** Website › History › Roll back. DNS doesn't change.

**Retiring Bandzoogle.** Keep the plan for a month of clean Search Console coverage. Before cancelling it, **move the
domain's nameservers** off `sitezoogle.com` (to Squarespace's own DNS, or another host) and re-create every record there,
MX first: cancelling Bandzoogle while it still hosts the zone takes the site and the mail down together. Never use
"Cancel all" there. The domain registration expires 2027-01-12.

## Testing

- **Fake Hosting** is in process (`src/server/integrations/hosting.ts`): versions, deduped uploads, releases, and a
  failure on demand. Kit is `fakes/fake-kit`; Gmail is `fakes/fake-gmail` (both can be told to fail).
- **Unit** (`tests/unit/sites-render.test.ts`): render, the sanitizer (one case per thing it removes, and nested unknown
  elements), the CSP, `script.js` and the YouTube embeds, the forms' markup.
- **Emulator** (`tests/emulator/sites.test.ts`, `site-forms.test.ts`, `kit.test.ts`): build and release, lease conflicts,
  reconcile, promote, rollback, refresh and its failure; `script.js` written, published, restored and rolled back; the form endpoints end to end; the Kit connection and webhooks.
- **E2E** (`tests/e2e/website.spec.ts`): preview, publish to staging, promote, History, roll back; Forms; the banner for a
  message that wasn't emailed.
- **Browser** (`tests/e2e/site-scripts.spec.ts`): a rendered site under its real CSP in Chromium, with stand-in players that
  speak YouTube's messages: starting one pauses the other, `script.js` runs, injected inline script and `fetch` don't. And
  `script.js` in the app's preview, cut off from the app.

## What it costs

Measured on Ingrid's site: 9 pages, 19 images, about 7 MB per version, of which only changed files upload.

| Part | Free allowance | Ingrid's use | Per month |
| --- | --- | --- | --- |
| Firebase Hosting storage | 10 GB | well under 1 GB, even with 100 retained versions per site | $0 |
| Firebase Hosting transfer | 360 MB a day (~10 GB a month), then $0.15/GB | a visit with the heavy photos is ~2–3 MB, so ~4,000 visits a month fit | $0 (about $0.15 per 1,000 extra visits) |
| Custom domain + certificate | free | | $0 |
| Firestore (drafts, sources, versions, images, messages) | 1 GiB stored, 50k reads/day | ~10 MB stored; the refresh reads ~1,500 docs a day | $0 |
| App Hosting (the refresh every 10 minutes, the forms) | Cloud Run's free tier | 144 short calls a day | $0 |
| GitHub Actions (the refresh schedule) | public repo | | $0 |
| Roadie chat edits (Claude Sonnet 5.5) | | roughly $0.05–0.30 per edit request | a few dollars at most |
| Kit | free up to 10,000 subscribers | | $0 |

So for one artist: about **$0 a month for hosting**, plus whatever chat edits cost, well under $5 a month. The domain
registration is separate, and Ingrid's whatever hosts the site.

## Not built

From the first proposal. None of this exists; nothing above depends on it.

| Proposed | Instead, today |
| --- | --- |
| A separate `roadie-sites` project | Sites are in `roadie-prod-iab`: the service-account key can't create projects or link billing. Moving later is a new pair of Hosting sites plus one publish. |
| A mirror bucket and a standby load balancer for a Hosting outage (`live.json`, `scripts/sites-standby.ts`) | Nothing: a Hosting outage takes the pages down until it recovers. |
| A Domains screen with `site.domains.*`, `siteDomains` claims, Domain Connect and the Cloudflare API | Domains are added in Firebase Hosting by hand, and DNS is changed by a person. |
| `scripts/sites-create.ts`, `scripts/sites-republish.ts` | `scripts/sites.ts create | import | publish | promote | status`. |
| A dedicated `/api/sites/release` route with a 300-second limit | The normal command route. |
| `site.uploadImage`, images in Firebase Storage | `scripts/sites.ts import`, images in `siteAssets`. Plan for uploads: [mcp-site-editing.md](mcp-site-editing.md). |
| `site.viewPage` reading a mirror | `site.preview` with `n`, rendered from the version's sources. |
| An HTTP fake under `fakes/fake-hosting/` | The in-process fake. |
| A `frame-ancestors` CSP on the app | Not added. |
| Reconcile when an admin opens the Website page | Reconcile runs in the 10-minute refresh and after a failed release; `site.reconcile` exists. |
| A `ListProvider` adapter per provider, with OAuth | One provider, Kit, by API key (forms-email.md). |
| `staging.ingridavison.com` as a required host | Optional: `ingrid-avison-staging.web.app` already serves staging. |
| Site creation in Settings, themes, more Hosting projects past 18 artists | Later. |
