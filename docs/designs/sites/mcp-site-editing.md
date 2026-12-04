# Website editing from Claude: a plan for the MCP

Status: plan only, nothing built (2026-12-03). Read against `main` at c5f9d5a. Connector facts checked on the web the same
day; re-check them before building, because they change fast. What's built today: [README.md](README.md).

## Goal

An artist's admin, who isn't a developer, manages their website from a Claude chat on a phone or computer, including big
changes. Everything here is for any artist with a site, over MCP. In-app Roadie is out of scope.

## Today

Over MCP an admin can read and change the draft: `site.status`, `pages`, `read`, `write`, `edit`, `remove`, `versions`.
What's missing:

| Gap | Detail |
| --- | --- |
| Photos | No upload anywhere in the app, chat or MCP. Only `scripts/sites.ts import` adds images. The site's CSP blocks images hosted elsewhere. |
| Going back | Nothing puts the draft back to a published version. `site.rollback` changes only what's served. |
| Seeing it | Claude can't render the draft, and can't publish it to staging for the person to look at. |
| Settings | `site.json` (title, description, fonts, social image, redirects) is refused for AI, and no screen edits those fields. |
| Knowing the rules | The MCP server instructions say nothing about the website. Only the tool descriptions do. |
| Band links | `<roadie-links>` shows them, but `artists.update` isn't an MCP tool. |
| Overwrites | `site.write` replaces a whole file without checking whether it changed since Claude read it. |

## Photos

### What Claude can do with an attached photo

A photo attached to a claude.ai chat **can't be handed to our tools**. Claude can see it, but can't pass the file on.

| Route | Verdict |
| --- | --- |
| Claude types the file as base64 into a tool argument | No. [Reported corrupt](https://github.com/anthropics/claude-ai-mcp/issues/1116) even for a tiny image. |
| Claude's connector file transfer | No, for now. [Beta, and only for connectors added from the Connectors Directory](https://claude.com/docs/connectors/building/files); ours is added by URL. |
| URL elicitation (the server asks Claude to open a page) | Don't rely on it: [not a listed feature](https://claude.com/docs/connectors/building). |
| Claude's code sandbox posts the file to us | No. The person would have to [allow our domain](https://support.claude.com/en/articles/12111783-create-and-edit-files-with-claude) in Claude's settings. |
| Claude's Drive connector saves the attachment, we read it from Drive | Unverified. Don't build on it. |
| An upload widget inside the chat (MCP App) | Possible later. [Apps run on web, desktop and iOS](https://claude.com/docs/connectors/building/mcp-apps/troubleshooting), but file pickers are reported [flaky on phones](https://github.com/anthropics/claude-ai-mcp/issues/416) and [broken on Android](https://github.com/anthropics/claude-ai-mcp/issues/1309). |
| **An upload page in Roadie** | **Yes. Works on every device with no Claude features.** |
| **Pick a photo already in the band's Drive** | **Yes. The Drive client already exists.** |

So the person picks the photo in Roadie or Drive, not in the chat. Attaching it to the chat is still useful for "which of
these should go on the page?", but the plan must not suggest that attaching uploads it.

### The two ways in

1. **Upload page: Website › Photos.** Claude gives the link; the person signs in as usual, picks one or more photos, and
   says "done" in the chat. It's also the app's first image upload without Claude. The page shrinks each photo in the
   browser before sending (App Hosting caps a request at 32 MB). It asks for JPEG, PNG or WebP, which should make an
   iPhone convert HEIC; check that on a real phone.
2. **From Drive.** `site.photos.add({driveFileId})` copies a photo from the band's Socials folder, which `posts.photos`
   already lists. HEIC comes through Drive's preview, as posting does (`src/server/postPhoto.ts`). **Only files under
   Socials are accepted**: the band account may see a whole personal Drive, and a model must not be able to put any file
   from it on a public site.

Photos are **stored where site images already are** (`siteAssets` in Firestore). Drive is only a source, so a published
site never depends on it.

### Processing

One function for both routes, and for the import script:

- Turn upright, then re-encode. This always strips EXIF, including GPS. (The import script passes small files through
  untouched today.)
- Long edge at most 2000 px. JPEG, or PNG when there's transparency; lower quality until it's under 900 KB.
- Accept JPEG, PNG, WebP and HEIC (Drive only). Refuse SVG and GIF.
- Name from the file name (`img/band-on-porch.jpg`), with a number added rather than overwriting.
- Record width and height on the asset, so Claude can write sensible `<img>` tags.
- Limits: 25 MB a file, 200 images a site, 50 uploads a day.

### Working with photos

| Task | How |
| --- | --- |
| List | `site.photos.list`: path, size, dimensions, date added, which pages and CSS use it. |
| Look | `site.photos.view({paths})`: up to 6 small previews returned as MCP image content, which [Claude can see](https://claude.com/docs/connectors/building) in typed chat ([not in voice mode](https://github.com/anthropics/claude-ai-mcp/issues/1352)). `callTool` returns only text today and needs this added. |
| Alt text | It lives in the page HTML. Claude looks at the photo and writes it; the guide asks for it on every `<img>`. |
| Replace | `site.photos.add` or the upload page with `replace: img/…`: same path, new bytes, pages unchanged. Old versions keep the old bytes. Render adds `?v=<hash>` to image URLs, because browsers cache images for a day (raise `RENDER_VERSION`). |
| Remove | `site.remove` already works. Make it refuse while a page or CSS still uses the image, naming where. |
| Favicon, social image | A photo saved as `img/favicon.png`; the social image through the settings below. |

Publishing puts **every** draft image on the site, used or not. The upload page says so.

## New and changed tools

`mcp` means the tool is offered over MCP. In-app Roadie gets none of these in this plan: a new command with the `admin`
role also goes in `EXCLUDED` (`policy.ts`).

| Tool | Does | Phase |
| --- | --- | --- |
| `site.guide` | How this site is built (below). Read only. | 1 |
| `site.restore({version, paths?, dryRun?})` | Put the draft back to a published version. | 1 |
| `site.read` / `write` / `edit` (changed) | `read` returns a hash; `write` takes `expectedHash` and refuses if the file changed. | 1 |
| `site.photos.list` / `view` / `add` | Above. | 2 |
| `site.publishStaging({note})` | Publish the draft to staging; returns the link. | 3 |
| `site.settings.set` | Title, description, fonts, social image, signup button label, same-site redirects. | 4 |
| `site.pages.rename({from, to})` | Rename a page and fix what points at it. | 4 |
| `site.links.update` | The band's public links. | 4 |

Every site tool also gets a `title` and `readOnlyHint` or `destructiveHint` in `mcp/tools.ts`. Claude [can use these to
decide when to ask the person](https://claude.com/docs/connectors/building/review-criteria). That prompt is a courtesy,
not a control: it depends on the person's settings, so the server enforces every limit itself.

### Restore the draft (`site.restore`)

- Takes any finished version, live or staging, whose sources Roadie kept (not a release made in the Firebase console).
- Full restore adds, changes and removes draft files to match. With `paths`, only those files.
- `dryRun` returns the list of changes, so Claude can say what will be lost before doing it.
- "Throw away my unpublished changes" is restore to the live version.
- All writes share one run, so `history.undoRun` reverses it. (`undoRun` reverses everything in that session's run, not
  just the restore.)
- `site.json`: restores only the fields AI may set (below) and keeps today's signup form, domain and external
  redirects, so Claude can't bring back an old form address.

### Publish to staging (`site.publishStaging`)

A new command with role `mcp` only, rather than opening `site.publish`, so no input of any tool can reach the live site.

- The key's owner must be an **admin of the band**. A key with the AI-only role keeps draft editing but can't publish.
  `ctx.role` is `mcp` for both, so the command checks the membership.
- Returns the version number, the staging link, the files changed and anything the sanitizer removed.
- At most 20 a day per artist. The existing release lease stops two at once.
- The version records that it came from Claude, and History says so.

**Risk to accept:** staging is unlisted and `noindex`, but anyone with the address can read it. Anything a model writes
into the draft can become readable there without a person's button press, including if text it read elsewhere told it
to. Admin-only, the daily limit and History are the mitigations. A contact message sent from staging is emailed like a real one (a staging signup
saves nothing).

### Looking at the draft

Staging is the preview: publish, open the link on the phone. Claude can't see the rendered page; the person can send a
screenshot into the chat, which Claude can look at. A server-side screenshot tool needs a headless browser and is out of
scope.

### Settings (`site.settings.set`)

Writes into the draft's `site.json`, keeping every other key, so it publishes and rolls back like any change.

| Field | Claude | Why |
| --- | --- | --- |
| `title`, `description`, `fonts`, `image`, `signupLabel` | May set | Cosmetic. Validated by `SiteConfig`; `image` must be a draft image. |
| `redirects` | Same-site only | Both ends start with `/` (not `//`). An outside target could send visitors anywhere. Existing outside redirects are kept untouched. |
| `signupForm`, `signupUrl` | Locked | Decides where visitors' email addresses go. |
| `canonicalHost`, domains | Locked | Also decides where form posts may redirect. |
| Kit, contact email, auto-refresh | Locked | Keys and addresses; set once, by a person. |

`site.write` keeps refusing `site.json`.

### Pages

- **Add:** `site.write` a new page, then add it to the header's menu.
- **Reorder the menu:** edit the header; the menu is plain HTML.
- **Rename:** `site.pages.rename` moves the file, rewrites links to it in pages and partials, and adds a redirect from
  the old address, in one run. It reports CSS that targets the old `page-<name>` body class, and refuses the generated page names (`message-sent`, `subscribed`, `check-email`, `404`).
- **Remove:** `site.remove`, then take it out of the menu.

### Band links (`site.links.update`)

Links are data, not draft files. **They reach the live site within about 10 minutes** through auto-refresh, with no
publish. The same is already true of shows added over MCP. So each link must be `https` on its service's own domain
(Instagram on `instagram.com`, and so on), and the `website` key isn't settable.

## Site design notes for Claude

Two layers:

1. **Server instructions** (only when the artist has a site): a few lines. "Read `site.guide` before changing the
   website. Changes go to the draft. Attached photos can't be uploaded; send the person to Website › Photos."
2. **`site.guide`**, a tool, because it's long and only needed sometimes:
   - Structure: pages, `partials/header.html` and `footer.html` around every page, one `style.css`, `site.json`.
   - Each page's `<body class="page-<file name>">`. Don't reuse those names for other classes.
   - The four blocks (`roadie-shows` with `limit`, `roadie-links`, `roadie-signup`, `roadie-contact`), the class names
     they generate, and that forms are styled through `.roadie-form`.
   - What's removed: scripts, hand-written forms and inputs, `<style>` and `<link>` in pages, `on*` attributes,
     `@import`, `url()` in inline styles, iframes outside the embed list.
   - What the CSP blocks: external images and stylesheets, all scripts, fonts other than Google Fonts.
   - Images are `/img/…` with alt text. Shows and links come from Roadie, so don't type them into pages.
   - Live values: this site's pages, images, fonts and the CSS classes in use.
   - Habits: read before writing, prefer `site.edit`, check `removed` in results, offer staging after a change.

The block and embed lists are generated from `BLOCKS` and `EMBED_HOSTS`, so the guide can't drift. Per-artist taste
notes ("never use red") can come later.

## Everything a band member does to a website

| Task | From Claude |
| --- | --- |
| Change words, colors, layout; redesign | Works today (`site.edit`, `site.write`). |
| Add, replace, remove photos | Phase 2. Picking the file happens in Roadie or Drive. |
| Alt text | Claude writes it (phase 2 lets it see the photo). |
| Add, rename, reorder, remove pages | Add, reorder and remove today; rename in phase 4. |
| Add or change a show, ticket link | Works today (`shows.*`). Confirmed venue and festival shows appear by themselves. |
| Change social and music links | Phase 4. |
| Embed a song or video | Works today (Spotify, YouTube, Bandcamp, SoundCloud). |
| Title, description, fonts, social image, redirects | Phase 4. |
| Preview | Phase 3, on the staging link. |
| See unpublished changes, version history | Works today (`site.status`, `site.versions`). |
| Undo what Claude just did | Works today (`history.undoRun`). |
| Go back to how it was | Phase 1 (`site.restore`), then publish. |
| **Publish live, roll back live** | **Decision 1 below.** Recommended: a button press, one tap from a link. |
| Mailing list, contact form | The blocks work today. Where they send stays in Website › Forms. |
| Read contact messages | Not from Claude: they're strangers' own words. Emailed, and listed in Website › Forms. |
| Fan counts | Works today (`fans.*`). |
| Domain | Not from Claude; set up by an operator. |
| Visitor statistics, downloadable files (PDF press kit), hosted audio or video | Not supported at all. Out of scope. |

## Publishing live: the decision

**Recommended: keep it a person's press, and make it easy.** Claude replies with a link that opens Website with the
publish confirmation already up, listing what changes. One tap. Rollback gets the same kind of link.

Why: it's the only check the server can enforce. A server can't tell whether a person said yes in a chat. Claude also
reads text from other places (venue pages, email through other connectors), and an instruction planted there shouldn't
be able to change a public site by itself. Claude's own approval prompt can be set to always allow.

If the answer is "publish from chat anyway", the safer form is: a switch in Settings, off by default, set by an admin;
a tool that only promotes the exact staging version number it names; admin keys only; marked destructive; a daily limit;
and an email to the admins after each live publish. Live rollback would follow the same rules.

## Security, for every artist

- Each command takes the site from `ctx.artistId`; no tool takes an artist or site id.
- Draft writes stay as today (admins and MCP keys), through the Writer: history and undo.
- Everything a model writes still goes through the sanitizer, at write and again at render. The CSP doesn't loosen.
- Anything that releases, or reaches the live site without a publish, is checked on the server: admin membership,
  limits, input allowlists.
- Photo import reads only under Socials. Uploads are re-encoded, never stored as received.
- Tool results never include contact messages, form settings or the Kit connection.
- The upload route authenticates like the app (ID token and artist header), admins only. No anonymous upload links.
- **Operations:** once an artist edits from Claude, a script that imports an older local copy would overwrite their
  work. Stop using `scripts/sites.ts import` on an existing site, or make it refuse when the draft differs from what it
  last wrote.

## Tests

| Phase | Tests |
| --- | --- |
| 1 | Emulator: restore (full, some files, dry run, undo, locked `site.json` keys kept, refusals); stale `expectedHash` refused. Unit: guide lists every block and embed host. |
| 2 | Unit: processing (rotation, EXIF gone, size cap, names, refused types). Emulator: Drive import from the fake, outside Socials refused, remove-while-used refused, image content in a tool result. E2E: upload page. By hand: an iPhone, from a link tapped in the Claude app (sign-in works, HEIC converts). |
| 3 | Emulator: admin publishes to staging; AI-only and member keys refused; live untouched; daily limit; History names Claude. E2E: the publish link opens the confirmation. |
| 4 | Emulator: each locked setting refused, outside redirects refused and old ones kept, rename rewrites links, link hosts checked. |
| All | The MCP tool list in `tests/emulator/mcp.test.ts`; Roadie never gets the new tools; another artist's key gets nothing. |

Every phase changes what MCP offers the model, so run `check:roadie:claude` before pushing (`AGENTS.md`). After each
phase, try it in claude.ai itself; the connector may need refreshing to show new tools.

## Phases and files

Sizes: S is under half a session, M one session, L two.

| Phase | Size | Contents | Files |
| --- | --- | --- | --- |
| 1 Safety net | M | `site.guide`, server instructions, `site.restore`, `expectedHash`, tool annotations | `src/server/commands/sites.ts`, new `src/server/sites/guide.ts`, new `restore.ts`, `store.ts`, `mcp/tools.ts`, `mcp/web.ts`, `mcp/stdio.ts`, `policy.ts` |
| 2 Photos | L | processing, upload page, Drive import, list, view, replace, remove | new `src/server/sites/photos.ts`, new `src/server/commands/sitePhotos.ts`, new `src/app/api/sites/upload/route.ts`, new `website/Photos.tsx`, `website/page.tsx`, `render.ts`, `src/schema/sites.ts`, `mcp/tools.ts`, `scripts/sites.ts`, `registry.ts` |
| 3 Staging | M | `site.publishStaging`, publish and rollback links | `commands/sites.ts`, `publish.ts`, `website/page.tsx`, `mcp/auth.ts` |
| 4 The rest | M | settings, page rename, links | `commands/sites.ts`, `src/schema/artists.ts`, `guide.ts` |
| 5 Later | M | In-chat upload widget, only after a test on a real iPhone. File transfer if Roadie is ever listed in the Connectors Directory. | `mcp/` |

Phases 1 and 2 are useful alone. Each also updates the Website help and this doc.

### Collisions

The sites-review fixes (c5f9d5a) landed while this was written and touched most of the files above: re-read them
before building. Nothing else is known to be in flight on them; check the open worktrees again at the start of each
phase.

## Out of scope

In-app Roadie (it can't read a whole large `style.css` and stops at 24 tool calls; worth fixing separately), server-side
screenshots, domain setup, new site features (analytics, file downloads, hosted media).

## Questions

| # | Question | Recommended default |
| --- | --- | --- |
| 1 | Publishing live and rolling back: a button press, or from chat? | A button press, one tap from a link Claude gives. |
| 2 | Photos: is "tap a link and pick the photo in Roadie, or choose one from Drive" good enough for now? Attaching in the chat can't work yet. | Yes. Try the in-chat widget later. |
| 3 | Staging from Claude: anyone with the staging address can read what's there. OK, for every artist with a site, admins only? | Yes. |
| 4 | May Claude change the band's links, which go live within 10 minutes without a publish? | Yes, each limited to its service's own domain. |
| 5 | Should domain, signup form, Kit, contact email and outside redirects stay out of Claude's reach? | Yes. |
