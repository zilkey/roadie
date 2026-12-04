# Sites: the contact form and the mailing-list signup

Status: built 2026-12-03; the Kit connection (direct signup and webhooks) added the same day. Part of [Sites](README.md); it fills in Decision 6 and adds a contact form.

## What an artist gets

| Block in a page | What it renders |
| --- | --- |
| `<roadie-contact></roadie-contact>` | A form with Name, Email and Message. |
| `<roadie-signup></roadie-signup>` | An email field and a Join button. Where it posts depends on the settings below. |

Both are plain HTML forms. No script runs on a site (`script-src 'none'` stays). The author still can't write a
`<form>`: the sanitizer removes it, and only render() creates one.

## How data flows

```
contact:  visitor → POST app.myroadie.online/api/site-forms/{artistId}/contact
                    → spam checks → Firestore (sites/{a}/siteMessages) → Gmail → the artist's inbox
                    → 303 back to the site's /message-sent page

signup, Kit connected:    visitor → POST app.myroadie.online/api/site-forms/{artistId}/signup
                                    → spam checks → fans → Kit API (subscriber + form) → 303 to /subscribed
          later:          Kit → POST app.myroadie.online/api/kit-webhooks/{artistId} → the fan's Kit state
signup, another provider: visitor → POST straight to the provider → confirmation email → the provider's list
signup, without one:      visitor → POST app.myroadie.online/api/site-forms/{artistId}/signup
                                    → spam checks → Roadie's fan list (fans) → 303 to /subscribed
```

## The contact form: a Roadie endpoint

A form service (Formspree and the like) would need an account and a key per artist, and would hold the messages. Roadie
already holds each artist's settings and can already send mail from their own Gmail, so the endpoint is ours.

- **Stored first, then emailed.** Every message is written to `sites/{artistId}/siteMessages/{id}` (server only, no
  client rule). Website › Forms lists them, so nothing is lost when email fails, and says why it wasn't sent.
- **Sender.** Roadie has no mailbox and gains none. The message goes out through the Gmail API as the artist's booking
  mailbox, or else the first admin who connected Gmail. `Reply-To` is the visitor, so Reply answers them.
- **Recipient.** The address in Website › Forms. Unset means the sending mailbox.
- **SPF, DKIM, DMARC.** Gmail sends and signs the mail as that account. No DNS records are needed and nothing is
  sent "from" the visitor.
- **No Gmail connected:** the message is still stored and the visitor still sees "sent"; Website › Forms shows
  "Not emailed: no admin has connected Gmail".
- **Roadie down:** the form fails. The pages, and a provider signup, keep working. Put an email address on the page as
  the fallback.

## The signup: Kit

**Provider: [Kit](https://kit.com)** (formerly ConvertKit).

- Its free plan holds up to 10,000 subscribers; MailerLite's and Mailchimp's free plans hold about 250 (checked
  2026-12 through web search; confirm on kit.com before importing).
- Its forms accept a plain HTML `POST` (`https://app.kit.com/forms/{id}/subscriptions`, field `email_address`), so it
  works with no script and while Roadie is down.
- It sends the double opt-in confirmation, the newsletters and the unsubscribe links. Roadie sends none of them.

Roadie isn't tied to Kit. Any provider that takes a plain form `POST` works.

**Connecting Kit (the usual way).** An admin copies a v4 API key from Kit (Settings › Developer) into Website › Forms and
presses Connect Kit. Roadie checks the key, reads the account's forms and registers its webhook. No publish is needed when
the site already posts to Roadie; a site with a pasted form or link switches on its next publish or automatic refresh.

**Pasting a form (any provider).** Make a form there, copy its HTML embed code, paste it into Website › Forms, and
Publish. The paste is read in the browser; only the action URL, the email field's name and any hidden fields are
saved, in the draft's `site.json`:

```json
"signupForm": { "action": "https://app.kit.com/forms/123/subscriptions", "emailField": "email_address", "hidden": {} }
```

**What `<roadie-signup>` renders**, first match wins:

1. Kit connected and the artist's fan list is on → a form posting to Roadie, which passes the address to Kit.
2. `signupForm` set → a form posting to the provider, with the provider's hosted page linked underneath.
3. `signupUrl` set → the older button linking to a hosted signup page.
4. The artist's fan list is on (`artists.features.fans`) → a form posting to Roadie. The address goes on the fan list
   (`fans`), which the Fans page shows and which can be exported and imported into a provider.
5. Otherwise nothing.

Case 4 doesn't change Decision 6: Roadie collects, as the show signup page already does, and never sends to the list.

## The Kit connection

**Why through Roadie.** The signup lands in Fans and in Kit at once, with its consent record. The cost: signups need the
app to be up (a pasted form doesn't).

**The signup.** The fan is saved first. Then, server side (`src/server/kit/signup.ts`):

1. `POST /v4/subscribers` (an upsert; an address Kit already has keeps its state), `state: "inactive"` when a confirming
   form is chosen, else `"active"`.
2. With a form chosen, `POST /v4/forms/{formId}/subscribers/{id}`, which sends that form's confirmation email. One form in
   the account is picked on connect; Website › Forms changes it, including to "None". Leave the form's confirmation email
   on and auto-confirm off. Kit documents the email for its bulk endpoint, not this one, so check it with a real address
   after changing forms.
3. Success sets `fans.sentAt` (never offered for export again) and `fans.kit` (`state`, `id`, `at`).
4. Any failure (down, rate limit, revoked key, deleted form) leaves `sentAt` unset and records `fans.kit.error`. The
   visitor still sees success. The Fans page offers "Send to Kit again" (`fans.retryKit`, 40 at a time), a repeat signup
   retries too, and the CSV export includes them.

**Webhooks.** Connect registers one endpoint with Kit's signed-webhooks API (`POST /v4/webhook_endpoints`):

- URL: `https://app.myroadie.online/api/kit-webhooks/{artistId}`.
- Events: `subscriber.activated`, `subscriber.unsubscribed`, `subscriber.bounced`, `subscriber.complained`.
- Kit returns a signing secret once. Only that artist's endpoint has it, so only their Kit account can post: Roadie
  verifies `X-Kit-Signature` (HMAC-SHA256 of `"{t}.{raw body}"`, 5-minute tolerance). A bad signature is 401, an artist
  with no webhook is 404.
- Each event sets the matching fan's `kit.state` (active, cancelled, bounced, complained) and `sentAt` if unset. An
  address that isn't a fan is ignored. An event older than the fan's `kit.at` is skipped, so retries are harmless.
- Disconnect removes the endpoint from Kit and forgets the key. Fans stay.

The show signup page (`/f/{slug}`) and paper sheets don't go to Kit on their own; the CSV export covers them.

## Consent and double opt-in

- With a provider, double opt-in is the provider's (Kit's confirmation email, on by default; leave it on).
- On Roadie's list there is no confirmation email. The form says what the person is agreeing to, and Roadie stores
  that text, the time and the page with the address (`fans.consent`), set on the first join only. When moving the
  list to Kit, import these as already consented, with their dates.
- The contact form never adds anyone to a list.

## Spam

| Layer | Roadie endpoint | Provider signup |
| --- | --- | --- |
| Honeypot: a hidden `website` field. Filled in → answer "sent", store nothing. | yes | the provider's own |
| Rate limit per IP: 5 an hour, 20 a day (the IP is stored only as a short hash, expiring by TTL). | yes | the provider's own |
| Cap per artist: 100 stored a day, 30 emailed a day. | yes | n/a |
| Links: more than 3 in a message → stored as spam, not emailed. | contact | n/a |
| Repeat: the same address and message again within a day → stored and emailed once. | contact | n/a |
| Validation: email shape, length limits, 20 KB request limit, line breaks stripped from the name. | yes | the provider's own |

- **No time trap.** It needs a value made when the page loads, and these pages are static files with no script. A
  time stamped at publish would be public and weeks old.
- **No Turnstile or reCAPTCHA yet.** Both need a script, which the CSP forbids. If spam gets through the layers above,
  add a "confirm you're human" step on Roadie's own response page (a Roadie page, where a script is allowed), without
  loosening the sites' CSP.
- **No Origin allowlist.** A browser's `Origin` only decides where the visitor is sent afterwards. Refusing unknown
  origins would silently drop real messages from a newly connected domain, and a bot can fake the header anyway.

## Redirects after posting

The endpoint answers `303` to `{origin}/message-sent` or `{origin}/subscribed` when the origin is one of the site's own
hosts (its two web.app hosts, or `canonicalHost` and its `www` and `staging`). render() adds those two pages, with the
site's header and style, unless the author wrote their own. From any other origin, and for every error, the endpoint
answers its own small page with the message and a Back link (Back keeps what was typed).

## CSP

`form-action` was `'none'`. It's now built per version:

- no form on any page → `'none'`;
- a form → `'self'` (the thank-you redirect), plus the Roadie app's origin when a form posts to Roadie, plus the
  provider's origin when `signupForm` is set. Browsers also apply `form-action` to a post's redirects, so Kit's
  `app.kit.com` is listed whenever a Kit form is used.

Nothing else changes: `script-src 'none'`, no inline script.

## Settings

| Setting | Where it lives | Takes effect |
| --- | --- | --- |
| Where contact messages go | `sites/{artistId}.forms.contactEmail`, `site.settings.update` | at once |
| The Kit connection and its confirming form | `kitConnections/{artistId}`, `site.kit.*` | at once |
| The signup form (another provider) | `site.json` `signupForm`, `site.write` | next publish |

Both are in the app under Website › Forms, for admins, person only. Nothing is an env var. `site.messages` (the list of
received messages) is person only too: visitors' text never reaches Roadie's assistant or MCP.

## Secrets

- **`KIT_TOKEN_KEY`** (Secret Manager): 32 bytes, base64. It encrypts (AES-256-GCM) each artist's Kit API key and webhook
  signing secret in `kitConnections/{artistId}`. That collection is server only: no client rule, and no command returns
  either value. The Kit key belongs to the artist's own account; there is no platform Kit key and no env fallback.
- A provider's pasted form URL is public (it's in the page). Gmail uses the existing grants (`GOOGLE_TOKEN_KEY`,
  `GOOGLE_OAUTH_CLIENT_SECRET`).

## Rendering note

The forms post to `APP_URL`. Publishing from a script must set `APP_URL=https://app.myroadie.online`; a publish to
real Hosting without an `https` app address is refused.
