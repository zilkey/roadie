# Who plays what: instruments, song parts, setlist overrides, transition boxes

Status: plan, revised after egm review (design, scope, codebase accuracy). Not built.

## Why

"Ingrid Plays" and "Jeff Plays" are song custom fields. They hold who plays what as free text, only for two people,
and a show with another lineup can't say "on this show Jeff plays bass on this song". Musicians already have a list
of instruments (`Musician.instruments: string[]`). This plan makes that list the source, gives every song a
first-class "who plays", lets a setlist override it per song, and redraws transitions as their own light-yellow boxes
with their own time estimate.

## What prod holds today (read-only survey, 2026-11-28)

Artist Ingrid Avison Band (`GCriQfutv2qbgjBrTaNb`), the only artist with song fields.

| What | Values |
|---|---|
| Song field `ingrid-plays` (In setlists) | Acoustic 26, acoustic 1, Electric 4, Keys 3, none 7 |
| Song field `jeff-plays` (In setlists) | Keys 32, Bass 5, Electric 5, ? 1 |
| Songs with either value | 45 of 70 |
| Musicians' instruments | Ingrid: vocals, guitar · Jeff: keys · David: bass · Emma: lead guitar · Eric: drums · Andy (no lineup): Guitar · Mike (archived): acoustic guitar |
| Configurations | Solo, Duo, Full Band, No Lead Guitar, No Bassist |
| Setlists / templates | 65 / 0, 1,109 items, **0** transition notes |
| Shows' `transitionSec` | 130 unset (30s average), 1 set to 30 |

Capo stays a custom field and keeps showing in transitions.

## Data model

### 1. Instruments: the musician's own list (shape unchanged)

`Musician.instruments: string[]` keeps its shape, so the six write paths (musicians.create/update, users.add,
users.addToBand, invites, sign-up) don't move. New rules:

- **Unique, ignoring case**, enforced on the server: a refine on `InstrumentList` (`src/schema/people.ts`) and the
  invite schema (`src/schema/invites.ts`), not just the client's `parseInstruments`.
- **Names are compared ignoring case everywhere**, so "keys" → "Keys" in the People form keeps every part.
- **Rename** is one command, `musicians.renameInstrument {id, from, to}`: rewrites the list and every song part and
  setlist/template override naming it, in chunked batches under the call's `runId` (so `history.undoRun` reverts it).
- **No remove cascade.** Removing an instrument (Settings sublist, `musicians.update`, `users.addToBand` restoring an
  archived musician) just changes the list. A part naming an instrument the musician no longer has reads as "not set";
  the song page shows it as "Keys (removed)" so it can be fixed. Nothing is ever silently deleted.

### 2. Song parts: `Song.parts`

```ts
export const SongPart = z.strictObject({
  musicianId: id,
  /** Some of the musician's instruments, in their list's order; [] = sits this song out ("none" today). */
  instruments: z.array(z.string().min(1)),
});
parts: z.array(SongPart).default([]),  // at most one per musician; no entry = not set
```

- Any number of instruments per person per song (Jeff's answer: "Keys + Vocals" is allowed); [] = Not playing.
- Parts of archived or deleted musicians are kept but never shown or compared.
- `songs.update` takes `patch.parts` (replaces the list). It becomes a transaction that reads the musicians and rejects
  an unknown musician or instrument (`invalid_input` listing the choices).
- `songs.merge` (`songMerge.ts`) merges parts like `fields`: the kept song's part wins, the duplicate fills gaps.

### 3. Setlist item fields: `plays` and `transitionSec`

```ts
// SetlistItem, song items with a songId only
plays: z.array(SongPart).optional(),        // this setlist's overrides; anyone not listed plays the song's part
transitionSec: z.number().int().min(0).max(900).optional(), // the transition INTO this song; missing = show default
```

- Both live on the lower song's item, like `transitionNote`, so they drag with it.
- **The server keeps them clean** (`setItems`, templates, `seed`): drops an override equal to the song's part (so the
  setlist follows later song edits), drops unknown musicians/instruments, drops `plays` on off-library songs, and drops
  `transitionSec` on an item with no transition before it (first item, after a break, a break).
- Overrides for someone later taken out of the show's personnel stay stored and are ignored (harmless; they come back
  if the person is put back).
- After a reorder the seconds and note describe the new pair, exactly as `transitionNote` does today. Not flagged.

### 4. Effective parts and the transition (`src/lib/transitions.ts`, pure, unit tested)

```ts
partsAt(item, song, musicians, lineup?: string[]): Map<musicianId, string[]>
```

Song parts, item overrides on top, limited to the lineup and to each musician's current instruments.
`transitionAt(items, i, songs, songFields, { musicians, lineup })` compares parts first, then In-setlists fields:

- One line per musician whose set of instruments changed (order ignored): "Jeff: Electric → Keys",
  "Ingrid: Acoustic → Acoustic + Vocals"; [] reads "nothing".
- Lineup: a show's setlist uses the show's `personnel`; a template uses every active band member.
- **Skipped when either side is not set**, so half-filled songs don't produce noise.
- Off-library songs: nothing compared (unchanged). After a break: notes only (unchanged).

### 5. Transition time

- Each transition = its item's `transitionSec`, else the show's default (`transitionOf(show)`, 30s).
- `setlistTotal(items, default)` sums per transition, counting only where `transitionCount` counts one. Callers that
  pick it up by passing items: SetlistTab, setlist template page, SetlistsList, ShowTables, yearReview, `music.ts` seed,
  `ai.ts`. The item type at `music.ts:121` gains `transitionSec`.
- Print counts its own gap (`printSheets.ts:101,122`): it switches to the same per-item rule, and `PrintItem` gains the
  field.
- The Setlist tab's "Average transition" select becomes **Default transition**; the total line on the Setlist tab and
  the template page reads "12 transitions · 7:30".

## UI

### Settings › People: instruments sublist

The People page (Settings › Artist settings › People, also in the main nav) shows instruments in a table cell today.
Each Band Member's instruments become chips:

- Click a chip to rename (Enter / Escape) → `renameInstrument`; ✕ removes (just the list); "+" adds one;
  drag to reorder with `useDragReorder`, as in `CustomFieldsEditor`. The order is the song page's select order.
- The comma field in the Add person sheet stays for new people; editing an existing member's instruments moves to the
  chips (the sheet's field goes away for existing members).

### Song page: "Who plays" card

In Details, one row per active band member: toggle chips of their instruments (several allowed), plus "Not
playing" and "Not set". Saves on change. A part naming a removed instrument shows "Keys (removed)".

### Setlist editor

- **Parts override.** A "Parts" button next to Alt (admin) opens a dialog: one row per lineup member: "Song's (Keys)" or their
  own toggle chips (several allowed) / "Not playing". Overridden songs show a one-line summary
  under the title ("Jeff: Bass") marked *Overridden*. Same pattern as the show-field Override dialog.
- **Transition boxes.** With "Show transitions" on, the transition into a song is its own light-yellow box between the
  two songs. It stays inside the lower song's `<li>` (drag and reorder untouched) but the `<li>` loses its border; the
  box and the song row are separate bordered children with a gap.

```
┌ California · C ─────────────────── 94 bpm  ◷  2:46  Alt  ✕ ┐
└────────────────────────────────────────────────────────────┘
   ┌ Transition ────────────────────────────────── 0:45 ┐   ← light yellow
   │ Jeff: Electric → Keys  ·  Capo: 3 → 5               │
   │ [What the band does…]                               │
   └─────────────────────────────────────────────────────┘
┌ Little Rabbit · Am ──────────────── 83 bpm  ◷  2:02  Parts  Alt  ✕ ┐
```

  The seconds are click-to-edit ("0:45"; blank = default, shown muted as "0:30"). "Make default transition" stays.
  Members see it read-only.
- The editor gains `musicians` and `lineup` props (SetlistTab passes the show's personnel; the template page passes
  active members). `itemsPayload` carries `plays` and `transitionSec`.

## Code touch points (from the review)

`schema/songs.ts`, `schema/setlists.ts`, `schema/people.ts` + `schema/invites.ts` (uniqueness) ·
`lib/transitions.ts`, `lib/music.ts`, `lib/printSheets.ts`, `components/print/usePrintSheets.ts` ·
`server/commands/music.ts` (`ItemIn`, `resolveItems`, `songs.update`, seed) · `server/commands/people.ts`
(`renameInstrument`) · `server/commands/songMerge.ts` · `server/commands/ai.ts` (totals, descriptions at :94 and :130),
`server/assistant/context.ts` (song parts with names) · `components/music/SetlistItemsEditor.tsx`,
`shows/page/SetlistTab.tsx`, `setlists/[id]/page.tsx`, `admin/people/page.tsx`, song page, `globals.css`
(`.sl-trans` light yellow + dark-mode token). Rehearsal song lists don't change.

Roadie/MCP: `songs.update` parts, setlist items' `plays` / `transitionSec`, `musicians.renameInstrument`; then
`npm run check:roadie:claude` and `check:roadie:vertex`.

## Migration (one-off in `~/workspace/roadie-oneoffs/instruments/`, not checked in)

Runs after the deploy, with the SA key, writing documents directly (no command cascades). Backup first.

**Pass 1 — instruments and parts** (`--dry-run` prints every song before/after and a "won't land cleanly" list):

- Instruments: Ingrid `Vocals, Acoustic, Electric, Keys` · Jeff `Keys, Bass, Electric` · David `Bass` · Emma
  `Lead guitar` · Eric `Drums` (proposed; see question 1).
- Parts from `ingrid-plays` → Ingrid (`l51rC8qpeqUNvlFn2cAe`), `jeff-plays` → Jeff (`5QotSn3BoGUcxd7NfN72`):
  Acoustic/acoustic → Acoustic, none → Not playing, `?` → not set (listed). Others not set.

**Pass 2 — after you've looked at a few songs and setlists:** remove the two song fields and their values (what
`artists.removeSongField` does).

## Build order (one worktree, one squashed commit to main)

1. Schema + uniqueness. 2. `transitions.ts` / `music.ts` / print with unit tests (lineup, either-side-unset skip,
overrides, off-library, after-break, per-transition totals). 3. Commands (rename cascade + undo test, songs.update
parts, setItems cleaning, merge). 4. UI. 5. Roadie context/descriptions + quick checks. 6. e2e: rename keeps parts;
song parts → transition text; setlist override → transition text; transition seconds → total. Typecheck, `npm test`,
`npm run e2e` green, push, `deploy:firestore` not needed (no rules/index change). 7. Migration pass 1 → pass 2.

## Jeff's answers (2026-11-28)

1. Short names. 2. Several instruments per person per song. 3. Song default + setlist override only.
4–6. Migration: backup, dry run, then both passes without stopping; the `?` song stays unset. The show-level
15/30/60/90 select stays as the default (decided by Claude).

## Questions as asked

1. Instrument names after migration: Ingrid `Vocals, Acoustic, Electric, Keys`, Jeff `Keys, Bass, Electric`?
2. One instrument per person per song (vocals not a part)?
3. Per-configuration defaults on the song ("in Duo Jeff plays Bass"), or just song default + setlist override?
4. The one `?` song for Jeff: leave unset?
5. Show-level default stays the 15/30/60/90 select, per-box seconds override it?
6. Migration: run pass 1 straight after deploy, and pass 2 on your word — or both without stopping?
