# Backup and restore

## What a backup is
`npm run backup -- --out backups` (or `tsx scripts/backup.ts`) writes `backups/YYYY-MM-DD/<collection>.json` (today's UTC date; `--date 2026-10-23` names it yourself), one file per top-level collection, with every document including sub-collections (`pitches/{id}/activity`, `comments`) and soft-deleted ones, plus `_manifest.json` with counts. Once artist data is nested (tenancy phase 10, `platform/config.nestedPaths`), every artist record is a sub-collection row of `artists.json` (`artists/{id}/shows/{showId}`); restore validates each as the record it is. A backup from either layout restores as it was: after restoring a top-level one onto a nested setup, run `scripts/migrate-nested.ts --apply` (and a nested one onto a top-level setup, `--reverse --apply`). A backup from before phase 7 carries `users.musicianId`; restore moves it onto the person's membership in memory. Each row is `{path, data}`; Values JSON can't hold are one-key tagged objects: timestamps `{"__ts": {seconds, nanoseconds}}`, bytes (site images) `{"__bytes": "<base64>"}`, geopoints `{"__geo": {latitude, longitude}}` and references `{"__ref": "<path>"}` (`encode` / `decode` in `src/server/backup.ts`; before 2026-11-29 bytes were written as an index map and those backups' `siteAssets` don't restore). Against real Firestore the backup runs as the `roadie-prod-iab` service account, found by `scripts/prod-key.ts` (`GOOGLE_CREDENTIALS_JSON`, else `GOOGLE_APPLICATION_CREDENTIALS`, else `.secrets/roadie-prod-iab-firebase-adminsdk-*.json`), with `GCLOUD_PROJECT` defaulting to `roadie-prod-iab`; so do the other prod scripts (`useProdKey()`), given `GCLOUD_PROJECT=roadie-prod-iab`. Auth accounts are not included (people sign in with Google again and `/api/session` re-sets the role from the `users` document).

## Nightly backups: Firestore's own
Production is backed up by Firestore itself (managed backups), not by a job of ours. Two schedules on the `(default)`
database: **daily, kept 7 days** and **weekly on Tuesday, kept 4 weeks**. They live in the project and expire by
themselves. `npm run deploy:firestore` sets them (`BACKUP_SCHEDULES` in `scripts/deploy-firestore.ts`): it creates or
fixes the schedules and deletes any older backup that would outlive 30 days, once a backup under these rules is ready.
Its service account needs **Cloud Datastore Backup Schedules Admin** and **Cloud Datastore Backups Admin**; it says so if
either is missing.

List them: `gcloud firestore backups list --project=roadie-prod-iab`. A managed backup restores into a **new**
database, never over the live one:
```
gcloud firestore databases restore --project=roadie-prod-iab \
  --source-backup=projects/roadie-prod-iab/locations/nam5/backups/<id> --destination-database=restore-<date>
```
Then compare or copy what you need from `restore-<date>`, and delete that database when done. To load production
into the local emulator use the JSON dump below (`npm run backup`, the `local-backup` skill), which `npm run restore`
reads.

Until 2026-11-23 a GitHub workflow (`backup.yml`) was meant to commit a JSON dump to a private repo every night. It
never ran (the repo had no secrets) and was removed: git history keeps every dump forever, which breaks the promise
below.

## Deleted accounts (the 30-day promise)
The privacy page promises that someone's data is deleted within 30 days of their asking, and gone from every backup
within 30 days after that. So nothing that holds real data may be kept longer than 30 days:

- **Firestore's backups**: no schedule keeps a backup longer than 30 days (above).
- **JSON dumps of production** (`backups/` on a developer's machine): `npm run backup` against real Firestore deletes
  the dated folders in its `--out` folder older than 30 days (`scripts/backup-prune.ts`). That includes the
  folders `wipe` writes. Don't copy a dump anywhere else that keeps it longer (a git repo, a Drive folder).
- Point-in-time recovery is off. If it is turned on, it keeps 7 days, which is inside the window.

## Restore
```
npm run restore -- backups/2026-10-23 --dry-run     # validate only
npm run restore -- backups/2026-10-23               # into an EMPTY database
npm run restore -- backups/2026-10-23 --overwrite   # over existing documents (others are left alone)
```
Every app document is validated with the Zod schemas (common fields, strict collection shape, id equals path); if any fails nothing is written and the problems are listed. Two kinds are restored as they were, unvalidated. What the server keeps outside `db.ts` has no schema: Roadie's threads (`assistantThreads` with their messages and pending actions), `userPrefs`, `googleGrants`, `metaConnections`, `socialConnections`, `stagePlotTokens`, the `routeCache`, `geocodes` and `fuelPrices` caches, the venue calendars' `venueEvents` and `venueEventSources`, and `users/{uid}/private`. That list is `SERVER_KEPT` in `src/server/backup.ts`. And archived collections the app no longer reads or writes (`ledger`) are kept as data: `ARCHIVED_COLLECTIONS`, same file. A collection in none of those lists nor the schemas fails the restore with "no schema for collection", so a new one has to be added on purpose. Restore refuses a non-empty database without `--overwrite`, and refuses real Firestore (no emulator host) without `--yes`. It writes documents exactly as they were (ids, timestamps, history), so it is the one writer that bypasses `db.ts` on purpose.
To try it locally: `npm run emulators`, `npm run seed`, `npm run backup`, wipe the emulator, `npm run restore -- backups/<date>`.
To run the app locally on production data, use the `local-backup` skill (`.claude/skills/local-backup/SKILL.md`): it backs up prod with the service-account key in `.secrets` and loads it into the emulator, Auth accounts included.

## Wipe
```
npm run wipe -- --dry-run                                   # emulator: what would go, deletes nothing
npm run wipe -- --yes                                       # emulator: deletes
GCLOUD_PROJECT=roadie-prod-iab \
  tsx scripts/wipe.ts --yes --project=roadie-prod-iab       # real Firestore
```
`scripts/wipe.ts` empties a project: every Firestore document (sub-collections included) and every Auth user.
`reset()` in `scripts/seed.ts` only talks to the emulator's REST endpoint, which real Firestore does not have, so
this is the only way to empty a real project without doing it by hand in the console.

**It always backs up first**, and a backup error stops the run with nothing deleted. A dry run deletes nothing and
so writes no backup. The guard rails:

- **no flags at all behaves as `--dry-run`**, so a bare `tsx scripts/wipe.ts` can never delete;
- real Firestore needs `--yes` **and** `--project=<id>` matching `GCLOUD_PROJECT` exactly — typing the project id is
  the confirmation, and there is no interactive prompt (it would break non-interactive runs);
- with neither `GCLOUD_PROJECT` nor an emulator host it refuses, rather than guess at a target;
- the target is printed on the first line of every run, dry runs included.

Every guard throws before the first Firestore call, so a refused run contacts nothing.

The backup folder is `backups/2026-10-24T21-07-03/` — **local** date and time to the second, not `npm run backup`'s
plain UTC date. Both halves matter here. A production wipe happens at night, when the UTC date is already tomorrow
and a UTC-named folder would be filed under a day that has not started locally yet. And the time means two wipes in
one sitting (wipe, seed, "wrong data", wipe again) get two folders, where a date alone would have the second backup
overwrite the only copy of what the first one saved. Restore takes the folder either way:
`npm run restore -- backups/2026-10-24T21-07-03`.

It takes **everything**, `owner@example.com` included: a surviving `users/{uid}` doc would carry an `artists[]`
membership pointing at an artist id that no longer exists — a broken sign-in that looks like an app bug rather than
a leftover. The seed step puts back what should be there, with correct claims. `mutations` and `unsubmittedDrafts`
are cleared too although backups leave them out (a draft surviving the wipe would reopen a stale create form); the
report lists them separately so the two sets are not confused.

A wiped project with no artist is not a state to leave things in: back up, wipe, then re-seed in the same sitting.

## Running a script against real Firestore (the `--yes` guard)
Every script that writes (`wipe`, `restore`) takes the same three flags:

- `--dry-run` validates and counts, writes nothing. Always first.
- **no flag at all** is the emulator: the npm scripts set `FIRESTORE_EMULATOR_HOST`, so a bare `npm run <script>`
  can only ever touch `demo-band-tracker`.
- `--yes` is required when there is **no** emulator host set, i.e. real Firestore. Without it restore throws
  *"This would write to REAL Firestore. Re-run with --yes if that is what you want."* (`scripts/restore.ts`); wipe has
  its own, stricter guards (above).

In restore the check comes after validation and after a `--dry-run` has already returned:
`!process.env.FIRESTORE_EMULATOR_HOST && !flag("yes")`.
Where an npm script hardcodes the emulator host (`seed`, `wipe`), **it can never hit production**; a production run
needs `GCLOUD_PROJECT=roadie-prod-iab` (the key is found by `scripts/prod-key.ts`) and `--yes`.

## One-time importers and migrations (done)
The importers (booking, show-income, song-list, setlist-songs, rehearsal-history, setlists, gas, demos), the real-band seed,
the capo fields script and the migrations that moved old data (history under its records, the venue and band notes split,
artist slugs and roles, contacts onto one band each, money onto projects, gas and rehearsal locations, and the rest) have all run in production, and their
scripts and npm scripts were removed, with the survey formatter and the writer's dry-run option they used. They are in git history if you ever need one again.
What they left behind:

- History is a `history` subcollection under each record (`venues/{id}/history/000002`). Backup and restore carry it
  because they walk sub-collections (the entries are in their parent collection's file, not in `history.json`). A
  backup made before the change still has `history.json`; restoring it puts the old top-level collection back, and
  nothing moves it any more.
- A venue is two documents: the shared `venues/{id}` and each band's private `venueNotes/{artistId}__{venueId}`.
  Festivals, festival years, promoters and contacts keep each band's notes in `festivalNotes`, `editionNotes`,
  `promoterNotes` and `contactNotes` (`{artistId}__{id}`, see `src/schema/bandNotes.ts`). The shared schemas no longer
  accept the old fields, so a backup from before those migrations does not restore.
- The code that read the old shapes is gone too (the show's single checklist, gear list, minutes set length and "public"
  flag, a rating's crowd, object pitch dates, the "waiting" pitch status, a festival's region, the user-level AI flag,
  expenses with no project or a ledger category). Two things production still carries stay valid in the schemas and are
  read by nothing: a show deal's `income[]` lines (each has an income doc, matched by `income.sourceKey`) and
  `income.sourceKey` itself. One venue is still typed `other`, which reads as "Other".
