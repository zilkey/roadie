# Written by: writer chips (band members or other people)

Status: built and migrated (2026-11-28; migration runId 26b4933a-7584-4bc1-b005-788d90f2b9ee, string branch removed), after a quick egm review (design, scope, codebase accuracy).

## Why

`Song.writers` is one free-text string ("Ingrid Avison and Jeff Dean"). It can't say which band member wrote a song,
doesn't follow a rename, and the 6 covers just say "cover". Written by becomes a list of chips: each chip is a band
member (linked by id) or another person (a typed name, such as "Neil Young").

## What prod holds today (read-only survey, 2026-11-28)

Ingrid Avison Band, 69 live songs:

| `writers` value | Songs | Becomes |
|---|---|---|
| Ingrid Avison | 50 | [Ingrid] |
| Ingrid Avison and Jeff Dean | 11 | [Ingrid, Jeff] |
| Jeff Dean | 1 (Happy We're Still Fighting) | [Jeff] |
| cover | 6 | the real writers, typed |
| lyrics by Ingrid; composed by Ingrid and Jeff | 1 (Carnival Ride) | [Ingrid, Jeff] |

Musicians are never deleted (`musicians.remove` archives: `active: false`, `archivedAt`), so a writer id always has a name.

## Data model

```ts
// src/schema/songs.ts
/** One writer of a song: a band member (by id, so a rename follows) or anyone else, by name. */
export const SongWriter = z.union([
  z.strictObject({ musicianId: id }),
  z.strictObject({ name: z.string().trim().min(1) }),
]);
writers: z.array(SongWriter).default([]),   // in credit order; [] = not set
```

**No preprocess.** Pages read songs raw from Firestore (`useDoc`/`useCollection`), and the server validates the whole
merged doc on every write, so a read-time transform would never run where it matters and would silently turn
"Ingrid Avison and Jeff Dean" into one wrong chip on an unrelated edit. Instead:

- For the deploy → migration window, `SongRecord.writers` is `z.union([z.array(SongWriter), z.string()])`, no
  transform. Unrelated edits keep the old string as it is.
- One helper, `songWriters(song): SongWriter[]` in `src/lib/writers.ts`, reads either shape (a string → `[{ name: s }]`
  for display only). Every reader uses it. With the string branch removed later, it stays as a one-liner.
- `writerNames(writers, musicians)` / `joinNames(...)` ("Ingrid Avison and Jeff Dean", "A, B and C") for text.

### Commands (`src/server/commands/music.ts`)

- The command input takes chips only (`z.array(SongWriter)`, never the old string); `null` clears to `[]`. Plain
  strings were dropped from the input: Gemini can't read a list whose items are "object or string" (`check:roadie:vertex`).
- **Name matching** (for Roadie/MCP and the page's one text box): a `{ name }` that equals an active
  Band Member's full name, or their short name from `shortNames` (`src/lib/parts.ts:61`, first name unless two members
  share it), ignoring case, becomes `{ musicianId }`. Anything else is stored as `{ name }`. The pool is `bandMembers`
  (`parts.ts:71`), the same people the picker offers.
- Duplicates (same id, or same name ignoring case) are dropped quietly, first one kept.
- **Unknown ids**: the `checkParts` rule (`music.ts:284-294`): an id the song already holds is accepted even if that
  musician is archived; only an id new to this patch that isn't a musician is `invalid_input`.
- `songs.create` moves its write into a `run()` unit that loads musicians, so create and update resolve the same way.
- Both return the resolved list with names (`[{ musicianId, name } | { name }]`), so the model sees what it saved
  (e.g. a typo stored as an outside writer).
- `records.get`/`records.list` descriptions (`ai.ts:90-160`) say writers' ids are musicians named in context, as they
  already do for parts.

### Merge (`songMerge.ts`)

`writers` leaves the scalar fill list (line 15; `blank([])` is false, so it has to come out). Writers are **combined**
like parts: the kept song's first, then each duplicate's in order, deduped by id or lowercased name, each side read
through `songWriters`. The three help texts (`songMerge.ts:66`, `songs/page.tsx:164`, `lib/help/shows.ts:90`) say
"writers are combined".

## UI: song page, Written by row

```
Written by   [Ingrid Avison ✕] [Jeff Dean ✕]  [Add a writer…      ]
```

- New `components/music/WriterChips.tsx`, following `InstrumentChips`'s chip markup (`chip w`) and the track page's
  Credits "Who" box (`tracks/[trackId]/page.tsx:281,305`): one text box with a `<datalist>` of the active Band Members
  not already on the song. Picking or typing a member's name adds them; any other name adds an outside writer. Enter
  adds, Escape clears.
- ✕ removes. Each change saves at once through the song's autosave, as Who plays does.
- One chip style; no drag (68 of 69 songs have one or two writers; remove and re-add reorders).
- Members (non-admins) see the text ("Ingrid Avison and Jeff Dean"); empty shows "—".

Other readers switch to `songWriters`/`joinNames`: the songs list search (`songs/page.tsx:58`, matches any writer's
name) and the release track page's Writers row (`tracks/[trackId]/page.tsx:148`). Admin › History shows the list as
JSON, as it does for parts (accepted).

## Migration (one-off in `~/workspace/roadie-oneoffs/writers/`, not checked in)

Straight after the deploy, with the SA key, backup first. It writes **through `run()`/`Writer`** under one runId
(like `scripts/migrate-time-zones.ts`), so History records it and `history.undoRun` can reverse it. `--dry-run`
prints every song before → after and a "won't land cleanly" list (anything not in the table above).

It handles both shapes (a string, or an array already saved by the new page). Then a small follow-up commit removes
the string branch from `SongRecord`. After that, undoing a song edit from before the migration that touched writers
would fail validation; that's accepted (the backup is the way back).

## Code touch points

`schema/songs.ts` · `lib/writers.ts` (`songWriters`, `writerNames`, `joinNames`, `memberNamed`, `resolveWriters`, `combineWriters`) · `server/commands/music.ts` (input override, name
matching, create in `run()`) · `server/commands/ai.ts` (descriptions) · `server/commands/songMerge.ts` + help texts ·
song page + `components/music/WriterChips.tsx` · `songs/page.tsx` search · track page · `scripts/seed.ts:227,229,382`
(chips: Nora as a member; one cover with an outside writer) · `tests/emulator/songs-merge.test.ts:18,21,55,65` ·
`docs/blueprint.html:522`. Nothing changes in `firestore.rules`, `mcp/` (schemas come from the command inputs) or print.

Roadie/MCP: the `writers` shape changes in `songs.create`/`songs.update`, so `npm run check:roadie:claude` and
`check:roadie:vertex` before pushing.

## Tests

- Unit: `songWriters` (both shapes), name matching (full, short, shared first name, unknown → `{name}`, `{name}` equal
  to a member → linked), dedupe, kept-id rule, `joinNames`, merge combine (incl. string + array).
- Emulator: `songs-merge.test.ts` updated to chips.
- e2e: an admin adds a band member and an outside writer, removes one, reloads, sees the chips; a member sees the
  text; the songs list search finds the song by the outside writer's name.

## Build order (one worktree, one squashed commit to main)

Schema + helpers + unit tests → commands + merge → UI → seed/tests → quick Roadie checks → typecheck, `npm test`,
`npm run e2e` → push → migration dry run → migration → follow-up commit removing the string branch → push.

## Jeff's answers (2026-11-28)

1. Covers: the real writers as typed chips (checked one by one), no Cover flag.
2. Carnival Ride: plain chips [Ingrid, Jeff]; the lyrics/music note is dropped (not moved to notes). No roles.
3. Picker: active Band Members only; anyone else is typed.
4. Migration: backup, dry run, then the real run straight after deploy; stop only if the dry run shows something
   outside the mapping.
