# Setting up Facebook, YouTube and TikTok

What a person does once, so Roadie can post to each. Read against the platforms' own docs on 2026-12-26. Instagram is already set up (docs/SETUP.md, "Meta (Instagram & Facebook)"). Never paste a secret into a chat, a doc or the repo.

| | Where | Roadie needs |
|---|---|---|
| Facebook | the Meta app Roadie already has | a second Login for Business configuration: its id in `META_PAGE_CONFIG_ID` |
| YouTube | the Google Cloud project `roadie-prod-iab` | the YouTube Data API (on since 2026-12-26), two scopes on the consent screen |
| TikTok | a new app at developers.tiktok.com | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` (both set in Secret Manager, 2026-12-26) |

Once a platform is set up, an admin connects it in Settings › Integrations › Facebook, YouTube & TikTok.

## Facebook Page

1. developers.facebook.com › My Apps › app 1839984933676596. Add **Facebook Login for Business** if it isn't there.
2. Its Settings › Valid OAuth Redirect URIs: `https://app.myroadie.online/api/meta/callback`.
3. Configurations › Create: token type **User access token** (not System-user), permissions `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`.
4. Put the configuration's id in `apphosting.yaml` as `META_PAGE_CONFIG_ID` (it isn't a secret) and push.
5. Whoever connects needs full control of the Page and, until the app has Advanced Access, a role on the app.
6. **Take the app Live before posting for real.** Posts an app makes in Development mode are seen only by people with a role on it ([App modes](https://developers.facebook.com/docs/development/build-and-test/app-modes/)). Live needs a privacy policy URL (`https://myroadie.online/privacy`) and may need Advanced Access to `public_profile`. Meta's docs don't agree on whether Page permissions then need App Review when only people with a role on the app use them; the app dashboard says what it wants.

Limits: photos up to 10 MB; a vertical 9:16 video of 3 to 90 seconds goes as a Reel (30 a day), any other as an ordinary video.

## YouTube

1. Google Cloud console, project `roadie-prod-iab` › APIs & Services › Library › **YouTube Data API v3** › Enable. (Done.)
2. Google Auth Platform › Data Access: add `https://www.googleapis.com/auth/youtube.upload` and `https://www.googleapis.com/auth/youtube.readonly`. The console marks each as sensitive or not; sensitive ones need Google's verification before other people can use them without a warning.
3. Audience: with the publishing status **Testing**, a sign-in stops working after 7 days. In production but unverified, the person connecting clicks through a warning, and at most 100 people can.
4. No new keys: Roadie uses the Google sign-in client it has, and its redirect `https://app.myroadie.online/api/google/callback`.

Limits: about 100 uploads a day; 15 minutes a video until the channel is verified by phone (youtube.com/verify). A square or vertical video up to 3 minutes is a Short.

## TikTok

1. developers.tiktok.com: a developer account, then Manage apps › Connect an app. Icon 1024 px; terms `https://myroadie.online/terms`; privacy `https://myroadie.online/privacy`; platform Web.
2. Add products **Login Kit** (redirect URI `https://app.myroadie.online/api/tiktok/callback`) and **Content Posting API**, with **Direct Post** turned on.
3. Scopes: `user.info.basic`, `video.upload`, `video.publish`. Roadie asks for all three, so add all three.
4. URL properties: verify the domain `myroadie.online` with the DNS TXT record TikTok gives. TikTok fetches the files from `app.myroadie.online`, and refuses a domain that isn't verified.
5. The two secrets are set. To change one, run its line, then start a rollout (any push to `main`), since a rollout keeps the version it started with:

   ```sh
   npx firebase apphosting:secrets:set TIKTOK_CLIENT_KEY --project roadie-prod-iab
   npx firebase apphosting:secrets:set TIKTOK_CLIENT_SECRET --project roadie-prod-iab
   ```
6. Submit for [review](https://developers.tiktok.com/docs/en/app-review-guidelines), with a demo video of connecting and posting. The guidelines turn down apps for private or personal use, so describe Roadie as an app for bands. TikTok wants that video recorded in a sandbox, on the real site (the domain in the video has to match the website URL). A local run can't do it: TikTok needs an https redirect and fetches the media from the verified domain. The sandbox has its own key and secret: put them in the two secrets as a new version, push, record with a target user's private account, then put the real ones back and push again.
7. **Direct Post has its own audit** ([apply](https://developers.tiktok.com/application/content-posting-api)). Until it passes, TikTok takes a direct post only for an account set to private, seen only by its owner, for at most 5 accounts a day. The [guidelines](https://developers.tiktok.com/docs/en/content-sharing-guidelines) also turn down tools that post to accounts you or your team manage, so it may not pass. Send to inbox doesn't need the audit.

Limits: 5 unfinished posts in the inbox per day; videos up to 10 minutes and 4 GB; photos need TikTok app 31.8 or later.

## How a post goes to Instagram and TikTok

Each has two ways, picked in Post it: **directly**, or **notify** a person who finishes it in the app. Meta documents a song only for Reels ([Audio API](https://developers.facebook.com/documentation/instagram-platform/content-publishing/audio-api)), never for photos or a carousel, so notify is how a carousel gets one: Roadie emails an admin, who saves the photos on their phone, adds the song in Instagram and shares it. TikTok's notify is its own inbox.
