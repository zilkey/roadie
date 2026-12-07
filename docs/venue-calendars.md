# Venue calendars (issue #60)

Each venue can have a `calendar` setting: where its own event calendar is and how to read it. Roadie reads it with plain
code on a refresh (the nightly job, docs/designs/venue-refresh.md, or Refresh on the venue's **Events** tab). Gemini proposes
CSS selectors while setting a plain page up, and reads the posters of a `posters` calendar (the only reader that calls a model).

## Data

| Where | What | Who reads | Who writes |
|---|---|---|---|
| `venues/{id}.calendar` | The setting (`src/schema/venueEvents.ts`, `VenueCalendar`) | every band user | `venues.setCalendar` (History) |
| `venueEvents/{venueId}__{hash}` | One show as the calendar lists it: date, times, title, acts, bill detail, image URL, ticket link, status, first/last seen | every band user | the refresh, directly (a copy of a public page; no History) |
| `venueEventSources/{venueId}` | The last refresh: when, how many, unreadable dates, error | every band user | the refresh, directly |
| `venueEventNotes/{artistId}__{eventId}` | The band's take on one show: Not a fit, a note, the pitch it was added to (`pitchId`), and `response`: what the headliner's team said when we asked to open it (On the list, Considering, Support set, No locals) | that band's admins | `venueEvents.setTake`, `venueEvents.pitch` / `unpitch` (History) |

A show added by hand (`venueEvents.add`, `source: "manual"`, for a room that posts only on Instagram or Facebook) is a
`venueEvents` row like the rest: every band sees it, no refresh marks it gone, and `venueEvents.remove` takes it off (gone).

A show that drops off the calendar is marked `gone`, not deleted; past shows are kept (they show who plays the room).
Images are referenced by the source's own URL, never copied. Backups keep `venueEvents` and `venueEventSources` as they
are, without schema checks (`SERVER_KEPT` in `src/server/backup.ts`).

## Code

- `src/server/events/fetch.ts`: the raw fetch, with web.ts's guards (https, public addresses, checked redirects), whole body.
  A 403 is tried once more with a shorter browser user agent (`ALT_UA`): some Cloudflare setups refuse the full Chrome string.
- `src/server/events/readers/*`: one reader per source (Squarespace, The Events Calendar, iCal, JSON-LD, AEG, Plot,
  venue.network, Wix, Eventbrite, SociableKit's Facebook-events widget feed, and poster images read by Gemini). `selectors.ts` reads a plain page with saved CSS selectors; `presets.ts` holds the shared
  templates (a venue on one adds only its URL and, for a page listing several rooms, `filter.venueName`).
- `src/server/events/refresh.ts`: the shared post-step (dates in the venue's time zone, acts from the title in `bill.ts`,
  music only, the calendar's filter) and the upsert.
- `src/server/events/suggest.ts`: Gemini's selector proposals for setup.
- `src/server/events/acts.ts`: links each bill name to a shared act (`acts`, issue #77), creating new acts as calendars
  refresh; `onTour.ts` then marks headline shows of acts touring nearby (#79). The Acts pages under Booking read these.
- Commands (`src/server/commands/venueEvents.ts`):
  - `venues.setCalendar` (admin): the setting.
  - `venueEvents.refresh` (admin, member): read a venue's calendar now.
  - `venueEvents.preview`, `venueEvents.suggestSelectors` (admin): setup.
  - `venueEvents.setTake` (admin): Not a fit (null clears it), a note, and the response to our ask to open the show (null clears it).
  - `venueEvents.pitch` / `venueEvents.unpitch` (admin): we pitch the venue, not the show. Pitch puts the venue on the
    Pitch List (or uses its open pitch), adds the show's date to the pitch and links them; unpitch undoes the link and date.
  - `venueEvents.looked` (admin, member): remembers when the caller last opened Venue calendars, for the New chips.
  - `venueEvents.add` / `venueEvents.remove` (admin, Roadie, MCP): a show added by hand (the Events tab's "+ New show",
    or Roadie from a pasted post), and taking one back off. Only hand-added shows can be removed.

  Roadie (the assistant) and MCP get find, setTake, pitch, unpitch, setOpenerSlot, add and remove; never refresh or setup.

## Refreshing

The nightly job refreshes stale calendars a few at a time (docs/designs/venue-refresh.md); Refresh on the Events tab reads one now. To fill or refresh every venue at once, run `refreshAll()` (`src/server/events/refresh.ts`) as a one-off
from a checkout against the target Firestore (the prod service-account key for production); Gemini, for new selector
setups, is the same Vertex model Roadie uses. It refreshes four venues at a time and shares a fetch between rooms on one page.

## Tests

`tests/unit/venue-events.test.ts`, `tests/unit/venue-readers-{a,b}.test.ts`, `tests/emulator/venue-events.test.ts`,
`tests/unit/venue-types-festivals.test.ts`, `tests/e2e/venue-events.spec.ts`, `tests/e2e/venue-calendars.spec.ts`. e2e reads calendars from `fixtures/calendars/` (`VENUE_EVENTS_FIXTURES`), never the network.
