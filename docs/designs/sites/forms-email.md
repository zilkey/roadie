# Sites: the contact form and the mailing-list signup

Status: built. Part of [Sites](README.md). The mail provider is Kit; Roadie never sends to the list.

## What an artist gets

| Block in a page | What it renders |
| --- | --- |
| `<roadie-contact></roadie-contact>` | A form with Name, Email and Message. |
| `<roadie-signup></roadie-signup>` | An email field and a Join button. Where it posts depends on the settings below. |

Both are plain HTML forms and need no script on the site. The author can't write a `<form>`: the sanitizer
removes it, and only render() creates one.

**The forms need the Roadie app.** Both post to `app.myroadie.online`. When the app is down the pages still serve, and the
forms fail with the browser's own error. Only a pasted provider form (below) works without the app.

## How data flows

```
contact:  visitor → POST app.myroadie.online/api/site-forms/{artistId}/contact
                    → origin and rate checks → Firestore (siteMessages, spam until confirmed)
                    → Roadie's "Sending…" page, whose script posts back to …/confirm
          → POST app.myroadie.online/api/site-forms/{artistId}/confirm → Gmail → the artist's inbox
                    → 303 back to the site's /message-sent page

signup, Kit connected:    visitor → POST app.myroadie.online/api/site-forms/{artistId}/signup
                                    → origin and rate checks → fans → Kit API (subscriber + form) → 303 to /check-email
          later:          Kit → POST app.myroadie.online/api/kit-webhooks/{artistId} → the fan's Kit state
signup, another provider: visitor → POST straight to the provider → confirmation email → the provider's list
signup, without one:      visitor → POST app.myroadie.online/api/site-forms/{artistId}/signup
                                    → origin and rate checks → Roadie's fan list (fans) → 303 to /subscribed
```

Code: `src/app/api/site-forms/[artistId]/[form]/route.ts`, `src/server/sites/forms.ts`, `src/server/kit/`.

## The contact form

The rule: **a contact message is never lost.** Every valid message is written to Firestore before anything else is tried,
and admins are told in the app about any that wasn't emailed.

- **Stored first.** `artists/{artistId}/sites/{artistId}/siteMessages/{id}` (server only, no client rule), with a `state`:
  `pending` (stored, email not finished), `sent`, `failed` (with the reason) or `spam`.
- **Then emailed**, through the Gmail API. Roadie has no mailbox of its own. The mailboxes are tried in order: the artist's
  booking mailbox, then each admin who connected Gmail. The first that sends wins. `Reply-To` is the visitor, so Reply
  answers them. The email names the site the message came from only when it is one of the site's own hosts.
- **Recipient.** The address in Website › Forms. Unset means the mailbox that sent it.
- **SPF, DKIM, DMARC.** Gmail sends and signs the mail as that account. No DNS records are needed.
- **When the email fails** (no Gmail connected, every mailbox refused, the daily email cap, a send that took over 10
  seconds), the message is `failed` and the visitor still sees "sent", because we have it. A send that timed out is not
  tried on the next mailbox: it may still arrive, and a second try could deliver it twice.
- **Telling the admins.** `SiteMessagesBanner` shows on every app page, for admins: "2 website messages weren't emailed to
  you", or "3 new website messages" for ones that were. It counts what that admin hasn't seen (`sites.forms.seen.{uid}`)
  and clears when they open Website › Forms (`site.forms.alert`, `site.forms.seen`).
- **Resend.** Website › Forms lists the last 50 messages with their state and reason. A `failed` message, or a `pending`
  one more than a minute old (the server stopped mid-send), has a **Resend** button (`site.forms.resend`). The same visitor
  sending the same words again also sends it.
- **Repeat.** The same address and words on the same day are one message: stored once, emailed once.
- **Spam is stored too**, as `spam` with a `why`, and not emailed: a filled honeypot (`honeypot`), more than 3 links or
  any link in the name (`links`), or a message the visitor's browser never confirmed (`unconfirmed`). It's listed in
  Website › Forms with the reason and left out of the banner.
- **The browser confirms it.** Every other message is first stored as `spam`/`unconfirmed` with a random `check` token,
  and the post is answered with Roadie's own "Sending…" page. Its script (the page's CSP allows it by nonce) posts the
  message's id and token to `…/confirm`, which turns it `pending`, emails it, and 303s to the site's `/message-sent`. The
  token is only in the script, never in a form field, so a bot that posts the form, or reads the page's forms, never
  sends it. A visitor sees "Sending…" for a moment. With JavaScript off they are told to turn it on and send it again;
  their message is still kept, for an admin to read. The token is good for an hour; a second post of it is answered
  like the first; a wrong one is refused (400). The same words again while unconfirmed get the same token.
- **Retention.** Messages are kept until someone deletes them; there is no TTL. Firestore's managed backups include them.
  A visitor's request to delete theirs is done by hand (delete the doc); no command does it yet.

What is not stored: a request refused before it's read as a message. That's a bad origin (403), a body over the size
limit (413), fields that fail validation (400), and a visitor past the per-visitor rate limit (429). Each of these shows
the visitor an error page saying it didn't go through.

## The signup: Kit

**Provider: [Kit](https://kit.com)** (formerly ConvertKit). Its free plan holds up to 10,000 subscribers. It sends the
confirmation email, the newsletters and the unsubscribe links. Roadie sends none of them.

**Connecting Kit (the usual way).** An admin copies a v4 API key from Kit (Settings › Developer) into Website › Forms and
presses Connect Kit. Roadie checks the key, reads the account's forms and registers its webhook. Then the admin chooses
the **Kit form** signups go through; an account with exactly one form has it chosen already.

**Pasting a form (any provider).** Make a form there, copy its HTML embed code, paste it into Website › Forms, and
Publish. The paste is read in the browser; only the action URL, the email field's name and any hidden fields are saved, in
the draft's `site.json`:

```json
"signupForm": { "action": "https://app.kit.com/forms/123/subscriptions", "emailField": "email_address", "hidden": {} }
```

A pasted form posts straight to the provider: it works while Roadie is down, and its signups don't show in Roadie.

**What `<roadie-signup>` renders**, first match wins:

1. Kit connected and the artist's fan list is on → a form posting to Roadie, which passes the address to Kit.
2. `signupForm` set → a form posting to the provider, with the provider's hosted page linked underneath.
3. `signupUrl` set → a button linking to a hosted signup page.
4. The artist's fan list is on (`artists.features.fans`) → a form posting to Roadie. The address goes on the fan list
   (`fans`), which the Email list page shows and exports as a CSV (`email_address`, `first_name`) for a provider to import.
5. Otherwise nothing.

**When connecting Kit takes effect.** If the published site's signup already posts to Roadie (case 4), at once: no publish
is needed. If it has a pasted form or a link (case 2 or 3), the published page changes at the next publish or the next
automatic refresh (within about 10 minutes when "Update shows automatically" is on), because the form's action is in the
page.

## The Kit connection

**The signup** (`src/server/kit/signup.ts`). The fan is saved first; Kit never causes a signup to be lost or refused.

1. `POST /v4/subscribers` with `state: "inactive"`. It's an upsert: an address Kit already has keeps its state.
2. `POST /v4/forms/{formId}/subscribers/{id}`, which sends that form's confirmation email. **Double opt-in is always on
   for website signups**: a stranger typing an address never puts it on the list. Keep the form's confirmation email on in
   Kit and auto-confirm off. Kit documents the email for its bulk endpoint, not this one, so after changing forms send one
   real signup and check the email arrives.
3. Success sets `fans.sentAt` (never offered for export again) and `fans.kit` (`state`, `id`, `at`).
4. **No form chosen:** nothing is sent to Kit. The fan waits with `kit.error` "No Kit form is chosen…", and Website › Forms
   warns. There is no "None" choice.
5. **Kit says the address is unsubscribed, bounced or complained:** it is not added again (Kit won't change that state from
   a signup). The fan gets `kit.state` and a `kit.error` saying why, so Roadie can say why. The visitor sees the same answer
   as anyone else.
6. **Any failure** (Kit down, rate limit, revoked key, deleted form) leaves `sentAt` unset and records `kit.error`. The
   visitor still sees success.
7. **Put them on the list** on the Email list page (`fans.retryKit`, 40 at a time) retries every fan with a `kit.error`, and every
   website signup that never got an answer from Kit (no `sentAt`, no state: the server stopped mid-call, or the day's Kit
   allowance ran out). A repeat signup retries too, and the CSV export includes the ones Kit doesn't have.

**What the visitor sees.** With a Kit form chosen, the redirect goes to the site's `/check-email` page ("Check your email
to confirm"); otherwise to `/subscribed` ("You're on the list"). render() adds both pages unless the author wrote their
own. A version published before `/check-email` existed falls back to `/subscribed` until its next publish or refresh. The
answer never depends on what Kit knows about the address, so the form can't be used to find out who is subscribed.

**Webhooks.** Connect registers one endpoint with Kit's signed-webhooks API (`POST /v4/webhook_endpoints`):

- URL: `https://app.myroadie.online/api/kit-webhooks/{artistId}`.
- Events: `subscriber.activated`, `subscriber.unsubscribed`, `subscriber.bounced`, `subscriber.complained`.
- Kit returns a signing secret once. Roadie verifies `X-Kit-Signature` (HMAC-SHA256 of `"{t}.{raw body}"`, 5-minute
  tolerance). A bad signature is 401, an artist with no webhook is 404, a body over 2 MB is 413.
- Each event sets the matching fan's `kit.state` and `sentAt` if unset. An address that isn't a fan is ignored. An event
  older than the fan's `kit.at` is skipped, so retries are harmless.
- **Connecting again** removes the old endpoint first, and also any endpoint in the account with Roadie's URL, so a
  revoked key can't leave one behind that signs with a secret Roadie no longer has.
- **Is it working?** Website › Forms shows when the last signed delivery came (`kitConnections.lastDeliveryAt`), "none has
  come yet" after connecting, and a warning when the newest delivery was refused for its signature (connect again to fix).
- Disconnect removes the endpoint from Kit and forgets the key. Fans stay.

**Unsubscribing a fan asks first** (a danger ConfirmDialog: "They'll stop getting your emails, and Kit only lets them back in if they confirm by email"; Cancel focused, Escape cancels). Fans are the one deliberate exception to the kit's undo-instead-of-confirm rule, because fans are the band's most valuable data: the Undo toast and the delayed Kit call stay as a second safety net, and Roadie's chat asks too (`fans.unsubscribe` is in `ALWAYS_CONFIRM`). Don't turn it back into undo-only.

**Unsubscribing a fan** (`fans.unsubscribe`; there is no delete, and no 30-day purge: fans are never removed) keeps the fan in Roadie, marked `unsubscribed {at, by, byName}`, and tells Kit about a minute later (Roadie records a pending unsubscribe on the Kit connection; the Cloud Scheduler minute that posts scheduled posts, `/api/cron/posts`, and the Email list load carry it out), so an Undo inside that window never reaches Kit and emails nobody. They drop out of the list, counts, exports and "near"; the Email list's Unsubscribed filter shows them, with who did it ("in Roadie by Jeff", or "by the fan" when Kit's webhook said so) and a Resubscribe. If Kit can't be reached the fan stays unsubscribed in Roadie, the unsubscribe stays queued and is retried every minute, and the Unsubscribed list says "Kit still has them".

**Resubscribing** (`fans.resubscribe`, `emailList.resubscribe`). Kit's v4 API has no way to set a subscriber's state (update ignores `state`; create never changes an existing subscriber; its docs say to resubscribe "only with their explicit permission"). The one route is adding the subscriber to a form, as a person signing up would (`POST /v4/forms/{id}/subscribers/{id}`): Kit's docs don't say what that does to a cancelled subscriber, so Roadie asks Kit afterwards and only counts them as back when Kit says `active`, or `inactive` (the form's confirmation email went out: they are on the list when they click it). If Kit leaves them cancelled the answer says "resubscribe them in Kit". Consent: inside the window resubscribing just cancels the queued unsubscribe (Kit is never touched). Once Kit has them cancelled, anyone (the band's unsubscribe, an Undo from Settings › Activity, or the fan's own) needs `confirmEmail`: the admin agreed that Kit emails them a link to confirm; bounced and marked-as-spam addresses are never resubscribed.

**The fan page** (`/f/{slug}`) sends its signups to Kit the same way (the confirming form, the day's allowance, the retry), and
then says "Check your email". A fan an admin adds (`fans.add`, from Roadie's chat or MCP) goes on the Kit list as `active`, with
no confirmation email. Fans who signed up before Kit was connected wait for **Put them on the list**. The zip a fan typed is sent
too when the account has a custom field with the key `zip`.

## The Email list page

`/email-list` (admins; in the menu after Booking) is the Kit account itself, as a spreadsheet: everyone in any state, the address,
the first name and every custom field. `src/server/kit/list.ts` reads and writes Kit live and Roadie keeps no copy.

- **Read** (`emailList.get`): `GET /v4/subscribers?status=all` (1,000 a page) and `GET /v4/custom_fields`, on opening the page and
  on coming back to the tab. Search and sort happen in the browser and are never in the address.
- **Add** (`emailList.add`): looks the address up first. Someone Kit has in any state is left exactly as they are. Anyone else is
  created `active`: an admin typing someone in is the consent, so no confirmation email goes out.
- **Edit** (`emailList.update`): `PUT /v4/subscribers/{id}` with the one thing changed. Checked against the real Kit on
  2026-12-14, since its docs don't say: a name or field left out is kept, and `null` clears a field (`""` stores an empty string).
- **Undo** writes the old value back. Kit edits aren't in Roadie's history.
- **Unsubscribe** (`emailList.unsubscribe`): can't be undone from Roadie. Kit has no delete.
- **+ New column** (`emailList.addColumn`) makes a custom field. Renaming one breaks the emails that use it and deleting one
  deletes its values, so both stay in Kit.
- A column with a few values used again and again (Yes / No / Maybe) offers them as choices; anything else can still be typed.
- These commands are person only: never Roadie's chat or MCP.
- Without Kit, the page shows the fans Roadie keeps, with + New fan and the CSV export.

## Consent

- Through Kit, the confirmation email is the consent. Roadie also stores the form's wording, the time and the page with
  the address (`fans.consent`), set on the first join only.
- On Roadie's own list (no provider) there is no confirmation email; `fans.consent` is the record. When moving that list
  to Kit, import those fans as already consented, with their dates.
- The contact form never adds anyone to a list.

## Who may post, and limits

| Layer | What it does |
| --- | --- |
| **Origin** | A browser's `Origin` header must be one of the site's own hosts: its two `web.app` (and `firebaseapp.com`) hosts, or the published `canonicalHost` with its `www` and `staging`. Anything else is 403. A request with no `Origin` (some privacy tools strip it) is accepted and answered with Roadie's own small page instead of a redirect. `canonicalHost` is read from the **published** `site.json` (live's, else staging's), never the draft. |
| **Size** | The body is counted while it's read and cut off at 60,000 bytes (413). A 5,000-character message fits. |
| **Validation** | Email shape, length limits (name 100, message 5,000), line breaks stripped from the name. |
| **Honeypot** | A hidden `website` field. Filled in: a contact message is stored as `spam`; a signup is answered "ok" and dropped. |
| **Links** | More than 3 in a contact message, or any in the name → stored as `spam`, not emailed. |
| **Confirm** | A contact message is sent only when Roadie's "Sending…" page has the visitor's browser post its token back (above). A confirm counts against the signup form's per-visitor limit. |
| **Per visitor** | By a hash of the IP (never the IP itself; the counters expire after two days), per artist and per form. Contact: 5 an hour, 20 a day. Signup: 30 an hour, 100 a day, because a merch-table tablet or a venue's wifi is one address for many people. Past it: 429, "try again later". |
| **Emails a day** | 30 contact emails per artist. Past it, messages are stored as `failed` ("Over 30 messages today") and the banner shows them. Resend isn't capped. |
| **Kit a day** | 200 signups per artist are passed to Kit. Past it, the fan is still saved and waits for "Put them on the list". |
| **Flood guard** | 2,000 a day per artist and form. Past it the visitor gets 429. A contact message past it is still stored (as `failed`, or `spam`). |

- **No time trap, no CAPTCHA on the site.** Both need a script, and the forms must work without one of the site's, so the script runs on Roadie's
  own "Sending…" page instead. If spam from real browsers (headless bots) still gets through, the next step is an
  invisible challenge such as Cloudflare Turnstile on that same page.
- The Origin check stops other websites from posting in a visitor's browser. It doesn't stop a bot, which can send any
  header; the limits above are for those.

## Staging

The staging site's forms are live code, told apart by their origin.

- A **signup** from staging is a try-out: it is answered like a real one, and nothing is saved or sent to Kit.
- A **contact message** from staging is real: it is stored and emailed. (A message is never dropped; staging is not
  indexed, so only the people testing it send any.)

## Redirects after posting

A contact message first gets the "Sending…" page (above); its confirm is what redirects. Its CSP's `form-action` names
`'self'` and the visitor's site origin, since browsers apply `form-action` to the post's redirect. The endpoint answers
`303` to `{origin}/message-sent`, `/subscribed` or `/check-email` on the site the visitor came from.
With no `Origin`, and for every error, it answers its own small page; an error says "Use your browser's Back button to
try again" (Back keeps what was typed).

## CSP

`form-action` is built per version:

- no form on any page → `'none'`;
- a form → `'self'` (the thank-you redirect), plus the Roadie app's origin when a form posts to Roadie, plus the
  provider's origin when `signupForm` is set. Browsers apply `form-action` to a post's redirects too, so Kit's
  `app.kit.com` is listed whenever a pasted Kit form is used.

## Settings and commands

| Setting | Where it lives | Takes effect |
| --- | --- | --- |
| Where contact messages go | `sites.forms.contactEmail`, `site.settings.update` | at once |
| The Kit connection and its form | `kitConnections/{artistId}`, `site.kit.connect` / `setForm` / `disconnect` | see "When connecting Kit takes effect" |
| A pasted provider form | `site.json` `signupForm` | next publish |

All of it is under Website › Forms, for admins. Nothing is an env var. `site.forms` (the settings and the messages),
`site.forms.resend`, `site.forms.alert`, `site.forms.seen` and `site.kit.*` are person only: visitors' words and the Kit
key never reach Roadie's assistant or MCP.

## When it breaks

| What happens | The visitor sees | What Roadie does | What to do |
| --- | --- | --- | --- |
| The Roadie app is down | The browser's error; a pasted provider form still works | Nothing is stored | Fix the app. Keep an email address on the contact page. |
| Gmail refuses for the booking mailbox | "Message sent" | Tries each admin's Gmail; the message is `sent` if one works | Reconnect the booking mailbox in Settings. |
| No Gmail works, or none is connected | "Message sent" | Stores it as `failed` with the reason; banner for every admin | Connect Gmail, then Resend in Website › Forms. |
| Gmail is slow (over 10 seconds) | "Message sent" | `failed`, "Gmail took too long"; the next mailbox isn't tried | Check the inbox, then Resend if it didn't arrive. |
| The server stops mid-send | Maybe an error | The message stays `pending`; after a minute it has Resend, and the banner counts it | Resend. |
| More than 30 messages in a day | "Message sent" | Stored as `failed`, not emailed | Read them in Website › Forms; Resend the real ones. |
| A real message marked spam | "Message sent" | Stored as `spam`, no email, no banner | Read it in Website › Forms and answer by hand. |
| A visitor with JavaScript off | "Sending…", then told to turn JavaScript on | Stored as `spam` (`unconfirmed`) | Read it in Website › Forms and answer by hand. |
| A message from a domain the site doesn't know | "That didn't go through" (403) | Nothing stored | Publish live with the right `canonicalHost` in `site.json`. |
| Kit is down, or the key was revoked | "Check your email" | The fan is saved with `kit.error` | Fix the key (Connect again), then Email list › Put them on the list. |
| No Kit form chosen | "You're on the list" | Fans wait with `kit.error`; Website › Forms warns | Choose a form, then Email list › Put them on the list. |
| The Kit form's confirmation email is off | "Check your email", and no email comes | Kit holds them unconfirmed | Turn it on in Kit; Kit can resend confirmations. |
| A returning subscriber who unsubscribed | The usual answer | The fan shows "Kit has this address as unsubscribed" | Resubscribe them in Kit if they ask. |
| Kit's updates stop (bad signature) | | Website › Forms warns that updates are being refused | Connect Kit again. |
| Removing a fan while Kit is down | | Removed in Roadie; the answer says Kit still has the address | Unsubscribe them in Kit. |

## Secrets

- **`KIT_TOKEN_KEY`** (Secret Manager): 32 bytes, base64. It encrypts (AES-256-GCM) each artist's Kit API key and webhook
  signing secret in `kitConnections/{artistId}`. That collection is server only, and no command returns either value. The
  Kit key belongs to the artist's own account; there is no platform Kit key.
- A provider's pasted form URL is public (it's in the page). Gmail uses the existing grants.

## Rendering note

The forms post to `APP_URL`. Publishing from a script must set `APP_URL=https://app.myroadie.online`; a publish to real
Hosting without an `https` app address is refused.
