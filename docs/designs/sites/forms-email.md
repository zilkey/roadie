# Sites: the contact form and the mailing-list signup

Status: built 2026-12-03. Part of [Sites](README.md); it fills in Decision 6 and adds a contact form.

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

signup, with a provider:  visitor → POST straight to the provider (Kit) → confirmation email → the provider's list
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

**Setting it up (any artist).** Make a form in Kit, copy its HTML embed code, paste it into Website › Forms, and
Publish. The paste is read in the browser; only the action URL, the email field's name and any hidden fields are
saved, in the draft's `site.json`:

```json
"signupForm": { "action": "https://app.kit.com/forms/123/subscriptions", "emailField": "email_address", "hidden": {} }
```

**What `<roadie-signup>` renders**, first match wins:

1. `signupForm` set → a form posting to the provider, with the provider's hosted page linked underneath.
2. `signupUrl` set → the older button linking to a hosted signup page.
3. Neither, and the artist's fan list is on (`artists.features.fans`) → a form posting to Roadie. The address goes on
   the fan list (`fans`), which the Fans page shows and which can be exported and imported into a provider.
4. Otherwise nothing.

Case 3 doesn't change Decision 6: Roadie collects, as the show signup page already does, and never sends to the list.
It means no signup is lost before the provider account exists.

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
| The signup form (provider) | `site.json` `signupForm`, `site.write` | next publish |

Both are in the app under Website › Forms, for admins, person only. Nothing is an env var. `site.messages` (the list of
received messages) is person only too: visitors' text never reaches Roadie's assistant or MCP.

## Secrets

**None added.** A provider's form URL is public (it's in the page). Gmail uses the existing grants
(`GOOGLE_TOKEN_KEY`, `GOOGLE_OAUTH_CLIENT_SECRET` in Secret Manager). A later `ListProvider` adapter that reads Kit
counts would add an encrypted per-artist API key, as Decision 6 says.

## Rendering note

The forms post to `APP_URL`. Publishing from a script must set `APP_URL=https://app.myroadie.online`; a publish to
real Hosting without an `https` app address is refused.
