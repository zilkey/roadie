# Campaign sheet: campaign pages as a spreadsheet

Status: built (chunks 1–3 shipped 2026-11-29). Boards: the "Campaign sheet" design canvas (8 artboards). Where this doc and a board disagree, this
doc wins.

Jeff's answers (2026-11-29):

* **Two views.** The sheet doesn't replace today's page. Two icon buttons in the page header's upper right, List and
  Spreadsheet, switch the whole page between today's table and the sheet (section 2, The view toggle).
* **Columns per view.** Each view has its own column list and its own chooser (section 5).
* **Group by Promoter** is the sheet's default (section 6, Grouping).
* Duplicate place rows and paste weren't answered, so they go as drawn: a place can show twice when closed statuses are shown,
  and paste and fill down wait (section 13).

## 1. Problem and goals

Jeff (2026-11-29): redesign the campaign pages to be spreadsheet based. Fairly sophisticated, Enter edits, it looks like a
spreadsheet, sorts on the columns, a highlighted cell, and the world mapped into two dimensions.

Today a campaign page is a table of places in which one cell can hold a date, a link, a chip and a button, venues nest under
their promoter as a tree, and filters and sorting live in a bar of selects above the table. It reads well but works like a web
page: you can't move around it with the keys, you can't sort by clicking a column, and editing is a pencil per value.

Goals:

* One row per pitch, one fact per cell (section 3).
* A highlighted cell you move with the arrow keys and Tab; Enter edits; the edit saves the way the rest of Roadie saves
  (autosave, history, Undo).
* Sort and filter from the column headers.
* It looks like a spreadsheet: gridlines both ways, row numbers, a frozen header and Name column, a cell bar.
* Nothing today's page does is lost without saying so (section 4).

Not goals (this version): paste, fill down, bulk edit beyond today's selection bar, resizable columns, more than one sort key,
editing place or contact facts in the sheet. Section 13 lists them for later.

## 2. Scope

| Page | Route | Today | In the sheet |
| --- | --- | --- | --- |
| All campaigns | `/booking/campaigns` | Two tables (active, closed), status chips in one cell | List: as today. Spreadsheet: one sheet of campaigns (section 9) |
| Ongoing | `/booking/campaigns/ongoing` | The campaign table, scope Ongoing | List: as today. Spreadsheet: the campaign sheet, scope Ongoing |
| One campaign | `/booking/campaigns/[id]` | The campaign table, scope that campaign | List: as today. Spreadsheet: the campaign sheet, scope that campaign |

"Today's campaign table" in this doc is the `seg === "pitches"` branch of `BookingTable` in
`src/components/booking/BookingIndex.tsx`: `campTds` and `emailParts` draw a row's cells, `groupEl` draws a promoter group.

### The view toggle

Two icon buttons at the right end of the page header, before ⋮: a list icon (List) and a grid icon (Spreadsheet), a segmented
pair with `aria-pressed` and a tooltip each (testids `view-list`, `view-sheet`). The choice is the whole page: List renders
today's page unchanged, filter bar, `?by=` and all; Spreadsheet renders the sheet with its header filters. Neither view's
address params carry over to the other.

The choice is per person and shared by all three pages: `userPrefs/{uid}.campaignView[artistId]` (`"list" | "sheet"`), written
the way `setAskChannel` writes (`src/server/prefs.ts`: personal, no history, no undo) through a small `prefs.setCampaignView`
command, read on the server so the page doesn't flash the other view. `?view=sheet` or `?view=list` in the address wins for that
load (so a link opens the same view) and doesn't change the saved choice. Until someone picks, List, so nobody's page changes
under them the day this ships.

### The Next 10 tab

A campaign with a festival pitch also has two tabs over the page (`campaign-tab`): Pitches (the List or Spreadsheet, the default) and
Next 10 (`?tab=next10`), the ten festivals to focus on next. `campaigns.nextFestivals` scores them on the server
(`src/lib/nextFestivals.ts` holds the rules: genre + location + date, 0-1 each); location is measured from the band's
`homeTown`, set on General Settings. The List / Spreadsheet choice doesn't change it.

Out of scope: Venues, Festivals & series, Promoters, Contacts, Venue calendars and search results (they keep `BookingTable`); the
pitch page; the email pages the sheet links to.

## 3. Mapping the world into two dimensions

1. **Every row is one pitch.** Today the page lists places (`listRows`, `src/components/booking/listRows.ts`) and each place picks
   one of its pitches. The sheet lists the pitches in the page's scope and joins each to its place. A place has at most one open
   pitch (pitches.move refuses a second), so under the default Status filter (the four open statuses) each place shows once.
   When closed statuses are shown, a place with an old declined pitch and a new one in the same campaign shows twice; the Status
   cell tells them apart.
2. **Every cell holds one fact.** No second line, no chip beside a link, no button beside a date. What was stacked in one cell
   becomes separate columns.

| Today on the campaign page | In the sheet |
| --- | --- |
| Name plus its sub-line (Type · City · Lineup) | Name · Type · City · Lineup |
| "promoted by …" under a venue | Promoter column: the venue's first promoter; on a promoter's own row, itself |
| Promoter group row | Group ▾ › Promoter (section 6, Grouping) |
| "Same email" on a group's venues | Each venue shows the shared thread's date and subject itself |
| Initial email: date plus subject link | Initial email (date) · Subject (a link to the thread) |
| Initial email when there's none: Write it, Draft in Gmail, Scheduled in Gmail, Not in Roadie | That word is the Initial email cell's value |
| Follow-up: date, chip, "new thread", +n, Write follow-up, the Gmail draft chip | Follow-up: one state (Due, Quiet, Sent, Replied, Draft in Gmail, Scheduled in Gmail, or blank) and its date. "new thread" and "+n more" show in the cell bar |
| Status chip plus New reply chip | Status · Reply |
| Next step text plus "by Dec 2" | Next step · Due |
| Website favicon before the name | The favicon stays in Name; a Website column (the host) |
| Yellow row (gone quiet) | A yellow mark in the row-number gutter; Follow-up reads Quiet |
| "We know someone" chip | We know column (Yes or blank) |

## 4. Kept, changed, removed

| Today | In the sheet |
| --- | --- |
| Status / Category / Places (cities and states) / Venue types / Website / Contact info filters | Status, Type, City, State, Venue type and Website column filters; Contact info stays a chip in the toolbar |
| Sort by select (`?by=`) | Click a header (`?sort=`); an old `?by=` link is read once and rewritten |
| Search box | Kept as today: typing a search swaps the page to search results across Booking (`SearchBuckets`) |
| Checkbox column and selection bar (Move to a campaign, Add to a tour, Make a tour) | Row numbers select rows; the same bar, plus Write one email |
| Flag column (opens the pitch) | Removed: Name opens the pitch |
| Promoter group row: status roll-up, Write one email, select-all checkbox, its name opening or starting the promoter's own pitch (`pitches.flag`) | The group band (section 6, Grouping) keeps all four |
| Click-to-edit Status, Lineup, Next step, due date | Enter on the cell |
| Write it, Write follow-up, thread links, Gmail draft link | The cell's link (⌘Enter or a click on the link text) |
| `email.checkDrafts` on load (refreshes Draft / Scheduled in Gmail) | Kept, same call |
| ⋮ › Columns, Rename, Close / Reopen; Add ▾; Email ▾ | Kept |

## 5. Columns

Name is always first and frozen. The rest come from the campaign's own sheet list, `sheetColumns`, apart from the list view's
`columns`, which stays exactly as it is (same keys, same dialog, same default). The sheet's chooser is the toolbar's Columns
button (a panel of ticks with up and down arrows, like today's dialog, over the sheet's keys) and a header's ▾ › Hide or Move
left / right; both call `campaigns.setColumns` with `view: "sheet"`. ⋮ › Columns opens the chooser of the view you're in.
Ongoing has no campaign record, so it shows the default list and the chooser isn't offered there, as today.

| Key | Label | Value (sort, filter, copy) | You type into it | ⌘Enter / click |
| --- | --- | --- | --- | --- |
| `name` | Name | place name | no | the pitch |
| `type` | Type | Venue, Festival or Promoter | no | |
| `city` | City | the town (a promoter: each of its venues' towns; a filter matches any) | no | |
| `state` | State | the state (as `places`) | no | |
| `venueType` | Venue type | the venue type's label | no | |
| `promoter` | Promoter | first promoter's name | no | the promoter |
| `website` | Website | host | no | the site |
| `status` | Status | status, sorted in `STATUSES` order | pick list | |
| `lineup` | Lineup | configuration name | pick list | |
| `nextStep` | Next step | the step's text | text | |
| `due` | Due | the step's date | date | |
| `pitchDates` | Possible dates | earliest date (all of them in the cell and when copied) | date list | |
| `notes` | Notes | text | text | |
| `initial` | Initial email | date, or the state word | no | the thread, the composer (Write it) or the Gmail draft |
| `subject` | Subject | subject | no | the thread |
| `followUp` | Follow-up | state, then date | no | the follow-up writer when due; else the thread |
| `reply` | Reply | New, or blank | no | the thread |
| `lastContact` | Last contact | date | no | |
| `appOpens` | Applications open | date | no | the edition |
| `applyBy` | Apply by | date | no | the edition |
| `dates` | Festival dates | start date | no | the edition |
| `email` | Email | the first contact's first email (as today) | no | a new mail |
| `phone` | Phone | a venue's booking contact's phone, else the room's own line (`venues.phone`), else the first phone any of the place's contacts has | no | a call |
| `form` | Submission form | where acts ask to play: a venue's `submissionForm`, a festival year's `applyUrl` (host and path) | no | the form |
| `weKnow` | We know | Yes or blank | no | |

You type only into the pitch's own fields. Shared place facts (Type, City, State, Website, edition dates) need an approved editor
and change the record for every band, so they stay on the venue and edition pages. Contacts are edited on the contact. Typing on a
cell you can't type into says where it is edited, in the cell bar, with a link.

**Schema.** A new enum `sheetColumn` (`src/schema/campaigns.ts`) holds every key above but `name`, and the campaign gains
`sheetColumns: sheetColumn[]` (optional). `campaigns.setColumns` takes `view: "list" | "sheet"` (default `"list"`, so Roadie's
existing calls mean what they mean today) and validates `columns` against the matching enum. `campaignColumn`, `columns` and the
list's default are untouched, so nothing saved changes meaning and there is no version marker. Unset, the sheet shows `status,
lineup, nextStep, due, initial, subject, followUp, reply, city, email`; Promoter isn't in the default because the sheet is grouped
by promoter (it's offered in the chooser).

## 6. Behaviour

### The highlighted cell

The highlighted cell is held by pitch id and column key, never by row position. Only it is focusable inside the grid
(`tabIndex=0`; roving tabindex), so focus and screen readers follow it. Arrows move it; Tab and Shift-Tab move right and left and
wrap to the next or previous row, and Tab from the last cell leaves the grid; Home / End go to the row's ends; ⌘↑ / ⌘↓ to the
first and last rows; PageUp / PageDown a screen at a time. A click moves it. Group bands aren't cells: arrows step over them. The
scroll box keeps it in view (`scrollIntoView({block: "nearest", inline: "nearest"})` with `scroll-padding` for the frozen header
and Name column).

**Rows hold still while you work.** Row order and membership are frozen while focus is in the grid. An edit that would move a
row (a new Due under `?sort=due`) or drop it (Declined under the Active filter) leaves it where it is, with a mark in the gutter
("Moves on re-sort" / "Hidden by Status filter") and a "Re-sort" chip in the toolbar. The rows settle on that chip, a header click,
a filter change, or when focus leaves the grid. Teammates' changes update values in place and settle the same way. So Enter's
"save and move down" always lands on the row that was under it.

### Editing

* Enter or F2 on a cell you can type into opens its editor with the value kept; typing a letter or digit opens it with that
  character as the start of a new value (on a pick list it filters).
* While editing: Enter saves and moves down, Tab saves and moves right, Esc cancels, a click elsewhere saves. ⌘Z inside an open
  editor is the text box's own undo.
* Enter on a cell you can't type into moves down and shows in the cell bar where that fact is edited. Nothing leaves the page on
  Enter.
* ⌘Enter, or a click on a cell's link text, follows its link (the table's last column; Name: the pitch). A ⌘-click opens it in
  a new tab. ⌘Enter on a cell with no link opens the row's pitch.
* Delete or Backspace clears a cell you can type into. Clearing Next step clears the step; Status can't be cleared.
* Due on a row with no Next step opens the Next step editor first (a step is `{text, due}` with text required). A new step with no
  date is due a week out, as today (`weekOut`, moved from `BookingIndex.tsx` to `src/lib/booking.ts`).
* Dates are typed: `Dec 2`, `12/2`, `2026-12-02`, `tomorrow`, `fri`, `+1w`, read in the artist's time zone, with quick picks
  (Tomorrow, In a week, In two weeks, Pick a date, Clear). `parseCellDate` (`src/lib/sheet/dates.ts`) reads the relative forms
  itself and hands everything else to `parseDateText`. That function is pure, so it moves to `src/lib/dates.ts` and
  `src/server/events/dates.ts` re-exports it; the venue calendar readers keep calling it unchanged and never see the relative
  forms.

### Saving

Each cell edit is one command:

| Column | Command |
| --- | --- |
| Status | `pitches.move {id, status}` (logs the timeline; Pitched and Talking set last contact) |
| Lineup | `pitches.update {id, patch: {pitchedAs}}` |
| Next step, Due | `pitches.update {id, patch: {nextStep}}`: both halves, the other from the row or its pending save |
| Possible dates | `pitches.update {id, patch: {dates}}` |
| Notes | `pitches.update {id, patch: {notes}}` |

Every `pitches.update` carries `_meta {clientMutationId, baseRev}`, so the server refuses an edit to a field someone changed
since (docs/AUTOSAVE.md). `pitches.move` carries only `clientMutationId`: with a `baseRev` it would also check `lastContactAt`, so a
teammate logging a call would block a Status change nobody disputes; Status stays last-in-wins, as the click-to-edit Status is
today. The sheet doesn't send `autosave: true`: each edit is its own history entry, which keeps ⌘Z simple. Saves to one pitch go
one at a time; the next takes `baseRev` from the previous reply's `revs[pitchId]`, or, when the reply has none (an unchanged
save), from the latest snapshot's `rev`. So two quick edits on one row (Next step then Due) never conflict with each other.

The cell shows the new value at once and keeps it until the snapshot catches up or the save fails. A saved cell flashes a green
corner for 1.5 s and the app's toast says "Saved Next step on Wibby Brewing · Undo" for 10 s (`toast({undoRunId})`, as
`useAutosave` does). A failed cell keeps a red corner, the cell bar says why, and Enter on it tries again. A conflict shows in the
cell bar: "Not saved: Jeff changed this to "Call Tues"" with Keep mine (resend on the new rev) and Use theirs (drop the edit). The
cell bar formats the conflict's value with the column's own `text()`, so a Next step reads as its words and date, not as the
server message's JSON.

**Undo.** ⌘Z with the grid focused (not in an editor) undoes this page's last saved edit through `history.undoRun`, then the one
before. The stack holds run ids in memory for this page. When undo skips a field because someone edited it since, the cell bar
says so. No redo.

**The selection bar** (Move to a campaign, Add to a tour, Make a tour) works as today.

### Sorting

A header click sorts by that column ascending, again descending, a third time back to Name. The header shows ▲ or ▼. Text sorts
with `localeCompare` (`sensitivity: "base"`), dates by date, Status in status order, Follow-up by state then date. Blanks sort last
both ways; ties fall back to Name. The sort is `?sort=due` or `?sort=-due` in the address (`replaceState`).

### Filtering

A header's ▾ opens a menu: Sort ascending, Sort descending, the column's values with counts (ticked = shown, plus "(Blank)"),
Group by this column (Promoter and Status only), Hide column, Move left, Move right. Each active filter is a chip over the sheet;
× clears it. Filters AND together. Status starts on the four open statuses (Future Pitch, To Pitch, Pitched, Talking), today's
"All active"; a closed campaign starts on every status, as today. Contact info (any of the place's contacts has an email or a
phone) isn't one column, so it stays a toolbar chip. Filters are in the address (`?status=idea,toPitch&city=Boulder&contact=has`)
so a link opens the same view.

### Grouping

Group ▾: Promoter (default), Status, None. `?group=none` or `?group=status` in the address; no param is Promoter. Rows keep the sheet's sort inside a group; groups sit where their first row sorts,
and "No promoter" comes last. A Promoter band shows the promoter's name, a checkbox that selects every pitch in the group, the
group's count by status, and Write one email (the same link `groupEl` builds today). The band's name opens the promoter's own
pitch, or starts one in this campaign (`pitches.flag`) when it has none, as today. The promoter's own pitch is a row, first in its
group. ▾ on a band folds it. Venues with no promoter sit together in a last band, "No promoter", which has no checkbox or Write
one email.

### Selecting rows

A click on a row number selects the row, Shift-click a range, ⌘-click adds or removes one, Shift-Space selects the highlighted
cell's row. Picked rows are held by pitch id. The bar shows the count and today's actions, plus Write one email when every picked
row is one promoter's (its venues or its own pitch). ⌘C copies the highlighted cell, or the picked rows with the visible columns,
as tab-separated text, so it pastes into Sheets or an email.

### Layout

Fixed column widths (the boards' values). The grid is one scroll box in both directions whose height is the viewport less the
page header (`max-height: calc(100dvh - <header>)`), so the header row stays visible inside it and the page itself never scrolls
sideways. Rows are 34 px.

### Phone (under 768 px)

Same grid; the row numbers and Name (140 px) stay frozen and the rest swipes sideways. A tap highlights a cell; a second tap, or a
tap on the cell bar, opens the editor in a bottom sheet with a full-width input (or the pick list, or the date picks) and ↑ Row,
Row ↓, Done to walk the column. A long-press on a row number starts selecting rows. No copy.

## 7. Code

New:

| File | What |
| --- | --- |
| `src/lib/sheet/grid.ts` | Pure reducer for the highlighted cell, editing and picked rows, by pitch id and column key; the frozen row order and the settle step. |
| `src/lib/sheet/sort.ts` | The comparator for each value kind, blanks last; `?sort=` read and write; the old `?by=`. |
| `src/lib/sheet/filter.ts` | Value-set filters, counts for the menus, the address params. |
| `src/lib/sheet/tsv.ts` | Tab-separated text for copy. |
| `src/lib/sheet/dates.ts` | `parseCellDate`: the relative forms, then `parseDateText`. |
| `src/lib/dates.ts` | `parseDateText`, moved from `src/server/events/dates.ts`. |
| `src/lib/campaignSheet/rows.ts` | `sheetRows(b, scope, threads, today, zone)`: one row per pitch in scope, joined to its place's `ListRow` fields, with `emailCells` worked out once per pitch. A row object is reused while its pitch's `rev`, its place's and its threads are unchanged, so memoised rows don't re-render. |
| `src/lib/campaignSheet/columns.ts` | The column registry: `{key, label, width, kind, value(row), text(row), display(row), edit?, link?}`, and `sheetColumns(campaign)` (the saved list or the sheet default, unknown keys dropped). |
| `src/components/sheet/Sheet.tsx` | The grid: `role="grid"`, frozen header, gutter and Name, roving focus, the cell bar, header menus, group bands, the selection slot. Knows nothing about pitches. |
| `src/components/sheet/CellEditor.tsx` | Text, pick list, date and date list editors, and the phone's bottom sheet. |
| `src/components/booking/CampaignSheet.tsx` | The campaign page: rows, columns, the save queue, undo stack, groups, the selection bar, `email.checkDrafts`, Write follow-up (`FollowUpDialog`). |
| `src/components/booking/CampaignsSheet.tsx` | All campaigns (section 9). |

Also new: `src/components/booking/CampaignViewToggle.tsx` (the two icon buttons), `src/components/booking/SheetColumns.tsx`
(the sheet's chooser), and `prefs.setCampaignView` with `campaignView()` / `setCampaignView()` in `src/server/prefs.ts`.

Changed: `BookingIndex.tsx` (the campaign branch renders `CampaignSheet` when the view is Spreadsheet, today's table otherwise;
the toggle in its header; other tabs are untouched), `CampaignsIndex.tsx` (the toggle; `CampaignsSheet` in Spreadsheet),
the campaign pages' server components (read the saved view and `?view=`), `src/schema/campaigns.ts` (`sheetColumn`,
`sheetColumns`), `src/server/commands/campaigns.ts` (setColumns' `view`), `src/lib/booking.ts` (`weekOut`),
`src/server/events/dates.ts` (re-exports the parser), `globals.css` (a `.sheet` block on the existing tokens, so dark mode works).

Nothing is deleted: the list view is today's code, untouched.

No grid library. A campaign is tens of pitches and Ongoing about a hundred; the look has to match Roadie's tokens; the editing has
to go through Roadie's commands. What a library adds (virtual rows) isn't needed yet, and fixed 34 px rows leave room to add it
if Ongoing passes about 500 rows.

## 8. Accessibility

`<table role="grid">` with `aria-rowcount`, `aria-colcount` and `aria-rowindex` on each row; group bands are `role="row"` holding
one `role="rowheader"` cell; `aria-sort` on the sorted header; `aria-selected` on picked rows; `aria-readonly` on cells you can't
type into. Each cell is labelled by its row's Name and its column header (`aria-labelledby`); the cell bar is its description
(`aria-describedby`). Pick lists are a combobox and listbox. Saves and failures go to a polite live region. Every action has a
pointer path (header menus, the selection bar, link text in cells). No shortcut takes a browser key: the search box keeps ⌘F
for the browser.

## 9. All campaigns

One sheet, one row per campaign plus Ongoing (first, always). Counting stays as today: an active campaign and Ongoing count each
pitch toward its home (`homeOf`); a closed campaign counts its whole history.

| Column | Value | You type into it |
| --- | --- | --- |
| Campaign | name | text: `campaigns.rename` (not Ongoing) |
| State | Active, Closed (Ongoing: Always) | pick list: Close (today's confirm, `campaigns.close`) or Reopen (`campaigns.reopen`); not Ongoing |
| Pitches | count | |
| Future Pitch, To Pitch, Pitched, Talking, Booked, They Declined, We Declined | count in that status | |
| Follow-ups due | count (`followUpFor`) | |
| Last contact | latest `lastContactAt` | |
| Started | `createdAt` | |

The State filter starts on Active and Always, so closed campaigns are one chip away instead of a second table. ⌘Enter on Campaign
opens it; ⌘Enter on a status count opens it filtered to that status. Sorting, the highlighted cell and the keys are the campaign
sheet's.

## 10. Roadie and MCP

`campaigns.setColumns` is in Roadie's campaigns tools and gains `view`, so `npm run check:roadie:claude` and
`npm run check:roadie:vertex` run before chunk 2 is pushed. Its description says `view` defaults to the list and names the
sheet's keys. `prefs.setCampaignView` is personal UI state and isn't offered to Roadie or MCP.

## 11. Tests

Unit (`tests/unit`):

* `grid.ts`: every key, wrap, Tab out, group bands; the highlighted cell stays on its pitch when the row would sort elsewhere or
  drop out, and the settle step.
* `sort.ts`, `filter.ts`: each value kind, blanks last both ways, the address round trip, the old `?by=`.
* `sheetColumns()`: unset gives the sheet default, saved lists are read as they are, unknown keys dropped; one registry entry
  per `sheetColumn` key. `campaigns.setColumns` with and without `view`; the list's `columns` untouched by a sheet save.
* The view: saved choice, `?view=` winning without saving, List when unset.
* The date parser: each form, the artist's zone near midnight.
* `sheetRows`: scope, two pitches on one place, edition rows, Ongoing, row object reuse.
* The save queue: two edits on one pitch chain `baseRev`; a conflict surfaces Keep mine / Use theirs.
* A Testing Library component test of the keyboard loop: arrow to a cell, Enter, type, Enter saves and moves down, Esc cancels.

e2e: #82's rule (Jeff, 2026-11-12) is no new e2e for campaign UI until he says, and AGENTS.md's is that no failing test is left
behind. List is the default view, so today's specs keep running against today's page unchanged and must stay green; nothing
moves. These are the specs that would break if the default ever changed:
`flag-*`, `group-*`, `group-write-*`, `group-name-*` (`promoter-pitch.spec.ts`); `pitch-category-filter`, `pitch-place-filter`,
`pitch-sort`, `pitch-contact-filter`, `pitch-website-filter`, `site-icon-*` (`booking-filters.spec.ts`); `pitch-status-filter`,
`data-quiet`, `follow-up-due-*`, `write-initial-*` (`booking.spec.ts`); `campaign-columns`, `column-*`
(`campaign-columns.spec.ts`). `flag-*` clicks on the Venues and Festivals tabs are untouched.

The sheet's testids: `sheet`, `cell-<pitchId>-<col>`, `cell-bar`, `col-<key>` (header, sorts on click), `col-menu-<key>`,
`col-value-<key>-<value>` (a filter tick), `filter-chip-<key>`, `contact-filter`, `resort`, `row-<pitchId>` (the row number,
selects), `selection-bar` (today's id, kept), `band-<promoterId>`, `band-select-<promoterId>`, `band-name-<promoterId>`,
`band-write-<promoterId>`, `group-by`, `campaign-columns` (kept).

## 12. Shipping

Per #82 (memory "campaigns rollout ship modes"), campaign UI waits for Jeff's local review on a fresh prod backup before it is
pushed. The toggle makes each push safe for everyone else: until a person picks Spreadsheet, their page is today's.

1. The pure libraries (`grid`, `sort`, `filter`, `tsv`, `sheet/dates`, `campaignSheet/rows`), the parser move, unit tests.
   Nothing imports them yet; the schema, `campaigns.setColumns`, the Columns dialog and `campaignTable.ts` are untouched, so
   nothing on screen or in Roadie changes. Pushed on green.
2. The view toggle and the saved view, the campaign sheet on Ongoing and each campaign, `sheetColumn` / `sheetColumns`,
   `setColumns`' `view`, the registry, the sheet's chooser. The two Roadie checks. Local review, then pushed. Rollback: revert
   the commit; `sheetColumns` and `campaignView` are left unread.
3. All campaigns: the toggle and `CampaignsSheet` on `/booking/campaigns`. Local review, then pushed.

## 13. Later

Paste and fill down (a batch command with a `baseRev` per pitch, one run); bulk Status and Lineup from the selection bar (the
existing commands under one `runId`, which `_meta.runId` already allows); resizable columns (per person, in `userPrefs`); sort by
more than one column; group by City, Type or Lineup; editing City, Website and contacts in the sheet for approved editors.

## 14. Alternatives considered

* **One row per place** (today's model). Keeps a place on one line but makes a row's cells depend on which pitch was picked, and
  hides the second pitch. Rejected: a spreadsheet's row has to be one thing.
* **A grid library (TanStack Table, AG Grid).** Gives sorting state and virtual rows; the keyboard model, editing, saving and the
  look would still be ours. Rejected for now (section 7).
* **Keep the promoter tree.** Rejected: a tree isn't two-dimensional. Grouping gives the same view on demand.

## 15. Risks

* Muscle memory: today's pencils and the filter bar move into the grid and its headers. The cell bar and the header pencils carry
  the hint.
* Two people editing one campaign: rows hold still while you work, and `baseRev` refuses stale writes.
* Focus bugs make or break a grid. The reducer is pure and tested on its own; the component test covers the loop.

## 16. Decisions

1. Default grouping: Promoter (Jeff, 2026-11-29).
2. Today's page stays as the List view; a per-person toggle picks List or Spreadsheet (Jeff, 2026-11-29).
3. Each view has its own column chooser (Jeff, 2026-11-29).
4. A place can show twice when closed statuses are shown; paste and fill down wait (not answered; taken as drawn).

## Words

* **Highlighted cell**: the one cell with the blue frame; the keys act on it.
* **Cell bar**: the line over the grid that names the highlighted cell and shows its whole value (a spreadsheet's formula bar).
* **Selection bar**: the dark bar that appears when rows are picked.
* **Frozen**: stays in place while the rest scrolls.
* **Open pitch**: a pitch in Future Pitch, To Pitch, Pitched or Talking (`ACTIVE_STATUSES`).
* **Edition**: one year of a festival.
* **Artist**: the band whose Roadie this is.
