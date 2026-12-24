# Managing a website from chat (Claude over MCP, and Roadie)

Status: built (2026-12-04). It replaces the plan of 2026-12-03 with the owner's answers. What the site system already
does: [README.md](README.md). Connector facts checked on the web on 2026-12-03 and 2026-12-04; re-check them before
building on them, because they change fast.

## Goal

An artist's admin who isn't a developer manages their website entirely from chat, on a phone or a computer, including
big changes and new photos, and publishes it. Two chats do this with the same abilities: Claude (over our MCP server) and
Roadie (the app's own assistant). It works for any artist with a site.

## Decisions

| # | Decision |
| --- | --- |
| D1 | Publishing to staging **and** to live, and rolling live back, work from Claude and from Roadie. Admins only, checked on the server. |
| D2 | Safeguards on publishing from chat: live gets exactly the staging version the call names; the tools are marked destructive; a daily limit; History says who and that it came from chat. Roadie shows a Yes card for live publish and rollback. No off-by-default switch in Settings. |
| D3 | A person can drag (or pick) a photo into Roadie's chat and have it end up on the website. In Claude, the closest thing that works. |
| D4 | Chat may change the band's public links, each limited to its service's own domain. |
| D5 | Domain and canonical host, the signup form, Kit, the contact email, auto-refresh and outside redirects stay out of reach of both chats. |

## What was missing

| Gap | Detail |
| --- | --- |
| Photos | No upload anywhere. Only `scripts/sites.ts import` added images. The site's CSP blocks images hosted elsewhere. |
| Publishing | Person only. |
| Going back | Nothing put the draft back to a published version. |
| Settings | `site.json` (title, description, fonts, social image, redirects) is refused for AI, and no screen edits those fields. |
| Knowing the rules | The MCP instructions and Roadie's prompt said nothing about websites. |
| Band links | `<roadie-links>` shows them, but no chat could set them over MCP. |
| Overwrites | `site.write` replaced a whole file without checking it. `scripts/sites.ts import` overwrote a draft edited since. |
| Roadie and big changes | A tool result is cut at 20,000 characters, so a large `style.css` was read without its end and a whole-file write lost it. 12 steps, 24 tool calls, 8,000 output tokens and a 60-second model timeout stop a redesign. No named route for the Website page. |

## Tools

All are registry commands, so MCP and Roadie get the same ones. "Admin" means the server checks that the person is an
admin of this artist (their membership, not the key's role).

| Tool | Does | Who |
| --- | --- | --- |
| `site.guide` | How this artist's site is built: files, blocks, what gets removed, the classes in use, how to publish. | members, MCP |
| `site.read` (changed) | Returns the file's `hash`. A very large file comes in parts (`offset`, `more`), never silently cut. | members, MCP |
| `site.write` (changed) | Takes `expectedHash`; a chat must send it to replace a file, and it is compared inside the write. Returns the new hash. | draft writers |
| `site.restore({version, paths?, dryRun?})` | Put the draft back to a published version. | draft writers |
| `site.photos.list` | Draft images: path, size, dimensions, which pages and CSS use each. Includes the upload page's link. | members, MCP |
| `site.photos.view({paths})` | Up to 4 small previews the model can see. | members, MCP |
| `site.photos.add({driveFileId, replace?})` | Copy a photo from the band's Socials folder in Drive. | Admin |
| `site.photos.drop` | Claude only: shows a drop box inside the chat (below). | Admin |
| `site.photos.upload` | The drop box's own call, hidden from the model. | Admin |
| `site.settings.set` | Title, description, fonts, social image, signup button label, same-site redirects. | Admin |
| `site.links.update` | The band's public links. | Admin |
| `site.publishStaging({note?})` | Publish the draft to staging; returns the link, the files changed and anything removed. | Admin |
| `site.publishLive({stagingVersion, note?})` | Put exactly that staging version on the live site. | Admin |
| `site.rollbackLive({version, currentVersion})` | Serve an earlier live version again. | Admin |

"Draft writers" is as before: admins in the app and Roadie, and MCP keys (an AI-only login edits the draft but can't
publish, add photos, change settings or change links).

### Publishing from chat

The app's own `site.publish`, `site.promote` and `site.rollback` stay person-only and unchanged. Chat gets three separate
commands, so no input of theirs can publish the draft straight to live:

- **Live is only ever a promote of a staging version that is named in the call and whose files staging still serves**
  (checked again inside the release lease; a show-list refresh of staging doesn't count as a change). To publish, the
  chat publishes staging, shows the link, then publishes that number. Today's shows and links are filled in, and the
  result says when they differ from staging. Publishing resumes a paused show-list refresh, as the app's publish does.
- **Rollback** names the version to serve again and the version live serves now; it refuses if live moved. It also
  refuses a version whose signup form, signup link, domain or outside redirects differ from live's (use the app), and a
  release made outside Roadie. The result says that refresh is paused and the draft still holds the later changes.
- **Daily limit:** 40 staging and 20 live releases per artist per day from chat, counted even for artists exempt from
  Roadie's paid-API limits. Changeable in `platform/limits`. Rollback isn't counted, so it never runs out.
- **History** records the release as made from Claude or from Roadie, with the person's name.
- **Roadie** asks with a Yes / Cancel card for live publish and rollback; it needs a tap, not a spoken yes. The card
  names the pages that change, any new outside sites linked, and the staging link. Staging publishes without a card.
  After Yes, Roadie says the version and the live link, with no Undo (rollback is the way back).
- **Claude** gets `destructiveHint` on live publish and rollback. Claude's own approval prompt is a courtesy: it depends
  on the person's settings.

**Risk accepted by the owner (D1):** the server can't tell whether a person said yes in a Claude chat. Claude reads
text from other places (venue pages, email through other connectors), and an instruction planted there could change a public
site, publishing staging and then live in one turn: removing the signup block, say, and adding a link to someone else's
form. What limits it: admin only; the sanitizer and the CSP (no script but the site's own `script.js`, no forms but ours, no outside images); the
locked settings (D5), so the signup form, contact email and domain themselves can't be changed; the daily limit; History;
and rollback. Since 2026-12-24 the same planted instruction could also change `script.js`, which can alter what a visitor sees
and send them elsewhere; the staging and live results name it as changed. A public show's ticket link also reaches live through the refresh, as it did before.

### Photos

Photos are stored where site images already are (`siteAssets`). One processing function for every way in: check format, pixels
(50 megapixels at most) and one frame before decoding, turn upright, re-encode (which strips EXIF, GPS included), long edge at most 2000 px, JPEG or (with transparency) PNG, quality lowered
until under 900 KB. JPEG, PNG and WebP in; HEIC from Drive only (through Drive's preview); SVG and GIF refused. Names come
from the file name (`img/band-on-porch.jpg`), numbered instead of overwriting. Width and height are recorded. Limits:
25 MB a file, 200 images a site, 50 added a day. `replace: img/…` keeps the path; render adds `?v=<hash>` to image URLs so
browsers don't show the old one. `RENDER_VERSION` stays as it is, so this alone republishes nothing. `site.remove` refuses
an image that a page or the CSS still uses.

Publishing includes **only the images something refers to** (a page, a partial, the CSS, the social image, the favicon),
so a photo added and not used stays private.

Ways in:

| Way | Works for | How |
| --- | --- | --- |
| Drag or pick into Roadie | Roadie, computer and phone | The photo is uploaded to the draft, then the message tells Roadie its path and shows it a small copy. On the Website page a dropped image is a website photo; elsewhere Roadie reads its words as before and offers "Use on the website". |
| Website page, Photos | The app | Pick or drag several; replace; remove. The link Claude gives. |
| Drop box inside Claude | Claude web and desktop; phones unverified | `site.photos.drop` shows a small panel in the chat that takes dragged or picked files. See below. |
| From Drive | Both chats | `posts.photos` lists the Socials folder; `site.photos.add` copies one. Only files under Socials. |

**A photo attached to a Claude message cannot reach our tools** (Claude sees it, but can't pass it on). The chats must
never say it was added.

### The drop box in Claude

Checked 2026-12-04. Claude's file transfer sends an attachment's bytes only to connectors added from the Connectors
Directory ([docs](https://claude.com/docs/connectors/building/files)), and ours is added by URL. No other way to pass an
attachment to a tool is documented. So the closest thing is a panel inside the chat that the person drops the photo on.

It is an [MCP App](https://modelcontextprotocol.io/extensions/apps): a `ui://` HTML resource named by the tool's
`_meta.ui.resourceUri`. The page shrinks each photo in the browser and sends it back through the host with a `tools/call`
to `site.photos.upload` (visible to the app only), so it needs no network access, no CSP exception and no token of ours.
When the uploads finish it offers to tell the chat the new paths (a fixed `ui/message`). The upload is the same server code with
the same admin check and limits, so a model calling it directly gains nothing. The page accepts messages only from the
window that embeds it.

**What is not known until it is tried in real Claude** (the tests use a stand-in host):

| Risk | Source |
| --- | --- |
| Whether dragging a file onto the panel works at all | Not documented anywhere. |
| The panel may render only in the first new chat after connecting | [claude-ai-mcp#61](https://github.com/anthropics/claude-ai-mcp/issues/61) |
| Picking a file fails on Android | [claude-ai-mcp#1309](https://github.com/anthropics/claude-ai-mcp/issues/1309) |
| Picking several files returns none in the mobile app | [claude-ai-mcp#416](https://github.com/anthropics/claude-ai-mcp/issues/416) |
| A tool call's size limit from a panel | Not documented; one photo per call, under 1 MB. |

So `site.photos.drop` always returns the upload page's link too, and Claude gives it if no box appears.

### Restore the draft

Takes any finished version, live or staging, whose sources Roadie kept. A full restore adds, changes and removes draft
files to match; `paths` restores only those. `dryRun` returns the list of changes. All writes share one run, so
`history.undoRun` reverses it. `site.json`: only the fields chat may set come back; the signup form, domain and outside
redirects stay as they are today.

### Settings

Written into the draft's `site.json`, keeping every other key, so they publish and roll back like any change. `redirects`
replaces the same-site ones only (both ends start with one `/`, no backslashes); outside redirects already there are kept.
`image` must be a draft image. `signupForm`, `signupUrl`, `canonicalHost` have no input here, and `site.write` keeps
refusing `site.json`. A chat can't undo a person's own change to `site.json` either: `history.undoRun` over MCP refuses a
run in which a person edited it in the app.

### Pages and links

Add and reorder as before (`site.write`, the header's menu). Renaming is: write the new page, remove the old one, fix the
menu, and add a redirect with `site.settings.set`.

Band links are data, not draft files: **they reach the live site within about 10 minutes** with no publish (not while
refresh is off or paused; the result says so). Each must be `https` on an exact host of its service, with no redirector
paths; the `website` key isn't settable, `null` removes one, and Roadie asks with a card. Roadie's `artists.update`
refuses `links` and `features` for an artist with a site, and Drive folder ids for everyone.

### Telling the model

MCP server instructions (only when the artist has a site) and a line in Roadie's prompt: read `site.guide` first; changes
go to the draft; publish only when the person asks; an attached photo isn't uploaded. The guide's block and embed lists
are generated from `BLOCKS` and `EMBED_HOSTS`.

## Undo

One Claude session is one run, so `history.undoRun` would reverse everything done in it. The guide says to undo website
changes with `site.restore` (to the staging or live version) and a live publish with `site.rollbackLive`. From chat,
`history.undoRun` refuses a run that would change a locked `site.json` key, or that touches links or settings when the
person is no longer an admin.

## Roadie and big changes

- Website tool results are never cut: `site.read` returns up to 60,000 characters of a file at a time and says where to
  continue, and Roadie's cap for it is above that.
- While the website tools are loaded: 30 steps, 60 tool calls, 20,000 output tokens, a 4-minute model timeout. Other
  messages keep today's limits.
- The chat stream sends a heartbeat so a long model step isn't cut off as idle.
- A named route `website`, so Roadie knows the page it's on and can open it.

## Overwrites from the import script

`scripts/sites.ts import` records on the site what it wrote. A later import refuses, naming the files, if it would
overwrite, remove or bring back a file that changed in the draft since (`--overwrite` for an operator who means it).

## Security, for every artist

- Each command takes the site from `ctx.artistId`; no tool takes an artist or site id.
- Draft writes go through the Writer: history and undo.
- Everything a model writes goes through the sanitizer at write and at render, except `script.js`, which can't be made safe by filtering: only a band admin's login writes it, and the CSP limits it
  (README.md, [JavaScript](README.md#javascript) and Security).
- Anything that releases, or reaches the live site without a publish, checks admin membership, limits and input
  allowlists on the server.
- Drive import reads only under Socials. Uploads are re-encoded, never stored as received.
- Tool results never include contact messages, form settings or the Kit connection.
- The upload route authenticates like the app (ID token and artist header), admins only. No anonymous upload links.

## Phases

| Phase | Contents |
| --- | --- |
| 1 Safety net | `site.guide`, instructions, `site.restore`, `expectedHash`, tool annotations, import refusal, Roadie's read limits and route |
| 2 Photos | processing, upload route, Website › Photos, Drive import, list, view, replace, remove |
| 3 Publishing | `site.publishStaging`, `site.publishLive`, `site.rollbackLive`, History |
| 4 The rest | settings, links |
| 5 Drag in | Roadie's chat, the drop box in Claude |

## Tests

Emulator: restore (full, some files, dry run, undo, locked keys kept); stale `expectedHash`; publish from chat (admin
yes; member and AI-only no; stale staging number refused; rollback guarded; daily limit; History says from chat); photos
(Drive import, outside Socials refused, remove-while-used, limits, another artist gets nothing); settings and links
refusals; import refusal; the drop box resource and its hidden tool over MCP; Roadie's card for live publish.
Unit: processing (rotation, EXIF gone, size cap, names, refused types); the guide lists every block and embed host.
E2E: upload on the Website page; drag into Roadie; the drop box page in a stand-in host.

## Out of scope

Server-side screenshots of the draft (staging is the preview), domain setup, visitor statistics, downloadable files,
hosted audio and video, an email to admins on each live publish.
