/**
 * What Roadie may do. The limits live here, in code, not in the prompt: a command that is not eligible is never offered
 * to the model and is refused again at run time. One place to read, one place to change.
 */
import { registry } from "../commands/registry";
import { toolLabel } from "./labels";
import type { Role } from "../ctx";
import { formatCents, INCOME_LABEL, METHOD_LABEL, PROJECT_KIND_LABEL } from "@/lib/money";
import { RELEASE_KIND_LABEL } from "@/lib/releases";
import { refsLabel, STATUS_LABEL, type SongRefs, type SongStatus } from "@/lib/music";
import { postKind } from "@/lib/photos";
import { andList, PLATFORM_LABEL, type Platform } from "@/lib/platforms";

/** Commands Roadie never gets (spec: "What Roadie won't do"). Prefix entries end in a dot. */
export const EXCLUDED: readonly string[] = [
  "users.",           // invites, access, roles
  "invites.",         // pending invites: access, like users.*
  "sharedEditors.",   // who may edit a shared venue: access (2026-11-18: these had slipped into Roadie's core tools)
  "mcpTokens.",       // AI keys (commands removed; guard against future re-addition)
  "google.",          // connecting someone's own Google account is an access change only they make
  "meta.",            // connecting the band's Instagram: the same
  "social.",          // connecting its Facebook Page, YouTube and TikTok: the same
  "artists.create",   // making a band; the rest of band settings (links, lineups, custom fields) is open, but see refusal()
  "assistant.",       // Roadie's own prefs
  "drafts.",          // personal scratch, nothing to hand an assistant
  "history.myRuns",   // Roadie sees only its own thread's runs, through history.undoRun
  "pitches.checkReplies", // reads the band's mail: Roadie never reads email
  "email.signature",  // reads the admin's Gmail settings: Roadie never reads email
  "email.link", "email.sync", "email.thread", "email.search", "email.people", "email.suggest", "email.checkDrafts", // the same: they read threads from Gmail
  "stats.importCsv",  // bulk import of someone's file
  "shows.setChecklists", // replaces every list at once; the granular checklist commands do the same safely
  "files.docText",    // the song and rehearsal pages' inline Google Doc view (#18); Roadie gets doc text in its own story
  "setlists.pdf",     // the setlist's Download PDF button: exports every chart and saves a file in Drive, a minute's work started by a click
  "tours.sheet",      // rewrites the tour's Google Sheet over anyone's edits there: the Sheet tab's button, after its confirm
  // venue calendars (#60): refreshing reads strangers' pages; setup is by hand with its preview. Finding shows and the band's take on them are Roadie's.
  "venueEvents.refresh", "venueEvents.preview", "venueEvents.suggestSelectors",
  "venueEvents.looked", // the Venue calendars tab's own "last looked", for its New chips
  "venues.setCalendar",
  "acts.lookup", "acts.lookupShortlist", "acts.findTeam", // an act's Look up (#78): searches the web and Spotify on a click on the act page or Acts tab, never from chat
  "platform.",        // Roadie's own platform admin page: the artist list and suspending an artist, by a person's click only
  // the website (docs/designs/sites): the app's own release commands and forms screens are a person's. Roadie publishes with
  // site.publishStaging / publishLive / rollbackLive (the last two ask first). The photo box is Claude's.
  "site.photos.drop", "site.photos.upload",
  "site.publish", "site.promote", "site.rollback", "site.reconcile", "site.settings.update", "site.preview", "site.forms",
  "site.forms.",     // resending a visitor's message and the app's own "new messages" banner: a person's screens
  "site.kit.",       // the Kit connection: it takes the band's API key and decides where signups go
  "fans.retryKit",   // sends addresses out to Kit: the Email list page's button
  "emailList.",       // the band's Kit account itself, read and written live: the Email list page's, by a person
  "dayOf.",           // hiding a row of the day-of banner (#66): the banner's own ×, personal to whoever taps it
  "prefs.setListView", // every list page's grid / list, columns and grouping: personal UI state, a person's click only
  "prefs.setCampaignView", // the campaign pages' List / Spreadsheet toggle: personal UI state, a person's click only
];
/** Under an excluded prefix but fine: adding a Band Member (a name on a roster) grants no sign-in or access, unlike the rest of users.*. */
const ALLOWED_DESPITE_PREFIX: readonly string[] = ["users.addToBand"];
export const isExcluded = (name: string) => !ALLOWED_DESPITE_PREFIX.includes(name) && EXCLUDED.some((e) => (e.endsWith(".") ? name.startsWith(e) : name === e));

/** Said when Roadie is asked to rename the band or change its URL. Also what the canned script answers. */
export const BAND_SETTINGS = "Sorry, you have to change the band name and URL yourself, on the General settings page. Want me to take you there?";
const DRIVE_SETTINGS = "Sorry, the Drive folder is an integration setting you have to change yourself, on the General settings page. Want me to take you there?";
/** Refused in code, whole call, even mixed with allowed fields: artists.update that touches the name, URL or Drive folder. */
export function refusal(name: string, input: unknown): string | undefined {
  if (name !== "artists.update") return undefined;
  const patch = ((input as { patch?: Record<string, unknown> } | null)?.patch ?? {}) as Record<string, unknown>;
  if ("name" in patch || "slug" in patch) return BAND_SETTINGS;
  // Every folder id: pointing "Socials" somewhere else would let website photos be copied from any folder the band account can read.
  if (Object.keys(patch).some((k) => /FolderId$/.test(k))) return DRIVE_SETTINGS;
  return undefined;
}

/** Commands that always ask first: they send, pay or move money, leave the app, or delete, archive or cancel. */
export const ALWAYS_CONFIRM: readonly string[] = [
  "pitches.sendEmail", "email.send", "availability.ask", "availability.remind",                      // sends
  "expenses.setPaidBack", "expenses.payPerson", "expenses.markPaid",                                         // money
  "income.add", "income.addMany", "income.update", "income.setReceived", "payouts.add", "payouts.update", "payouts.markPaid",   // money in and out (*.remove asks too)
  "projects.create", "projects.update", "projects.close", "projects.reopen",                                 // what the money is for
  "shows.cancel", "shows.drop", "shows.setStatus", "shows.calendar", "rehearsals.calendar", // cancels, leaves the app
  "files.shareWithBand", "files.copyToBand", "drive.fix", "releases.files.copyToFolder",   // changes Drive sharing
  "stagePlots.shareLink", "stagePlots.shareOff",                                          // makes a public link; kills the one the engineer has
  "stats.pull",                                                                          // calls out
  "musicians.archive", "musicians.removeFromBand",                                      // someone leaves the band
  "artists.removeSongField", "artists.removeShowField",                                  // deletes every value
  "fans.markSent",                                                                       // marks addresses as sent for good
  "fans.unsubscribe", "fans.resubscribe",                                                // stops a fan's emails; the other may make Kit email a real fan a confirm link
  "songs.merge",                                                                         // folds duplicate songs into one: their files, setlists, rehearsals and release tracks move
  "festivals.removeShared", "editions.removeShared",                                     // deletes a festival or a year for every band
  "venues.mergeInto",                                                                    // moves every band's shows, pitches and notes, then archives a room
  "tours.book", "tours.removeItem",                                                      // books a show (and can drop other options); takes a show or pitch off a tour (tours.remove asks too: *.remove)
  "campaigns.close",                                                                     // closes a booking campaign: its active pitches go back to Ongoing
  "posts.setup", "posts.publish", "posts.deleteDraft", "posts.removeFromDraft",         // shares Socials with the band; posts to Instagram; moves photos back in Drive
  "posts.schedule", "posts.skipFailed",                                                  // posts later, by itself; gives up on the platforms that refused
  "site.publishLive", "site.rollbackLive", "site.links.update",                           // change what the public sees
];
/**
 * Cards that need a tap even when the person is talking to Roadie: they change who can see things (Drive sharing,
 * public links) or fold records together. The developer, 2026-11-10: money, plain writes, cancels, archives, sends and the
 * calendar may be answered by voice; sharing and merges may not. A card with a dropdown always needs a tap.
 */
export const VOICE_TAP_ONLY: readonly string[] = [
  "files.shareWithBand", "files.copyToBand", "drive.fix", "releases.files.copyToFolder",
  "stagePlots.shareLink", "stagePlots.shareOff",
  "songs.merge", "venues.mergeInto", "festivals.removeShared", "editions.removeShared",
  "posts.setup", "posts.publish", "posts.schedule",
  "site.publishLive", "site.rollbackLive", "site.links.update",
];
/** True when a spoken yes may answer this card. The shared-room venue edit reaches every band, like a merge. */
export function voiceConfirmable(name: string, input: unknown, hasPicks: boolean): boolean {
  if (hasPicks || VOICE_TAP_ONLY.includes(name)) return false;
  if (name === "venues.update" && sharedVenueFields(input).length) return false;
  return true;
}
/** venues.update fields that are the SHARED room (every band sees them); the rest (loadInNotes, notes, contactIds, promoterIds) are the band's own. */
const PRIVATE_VENUE_FIELDS = ["loadInNotes", "notes", "contactIds", "promoterIds"];
/** A venues.update that changes the shared room reaches every band that uses Roadie: it asks first. */
export const sharedVenueFields = (input: unknown): string[] =>
  Object.keys(((input as { patch?: Record<string, unknown> } | null)?.patch ?? {})).filter((k) => !PRIVATE_VENUE_FIELDS.includes(k));
/** `*.remove` archives or deletes something. */
const isRemove = (name: string) => name.endsWith(".remove");

/** More than this many records in one ask needs a yes. */
export const BULK_LIMIT = 5;
/** Commands whose array input is the content of one record (a checklist, a setlist), not a list of records. */
const ONE_RECORD_LISTS = new Set(["shows.setChecklists", "shows.setFields", "shows.setExpenses", "rehearsals.setExpenses", "site.settings.set", "site.restore", "site.photos.view", "checklistTemplates.create", "checklistTemplates.update", "checklistTemplates.reorder", "setlistTemplates.update", "setlistTemplates.create", "setlists.setItems", "setlists.seed", "artists.update", "rehearsals.create", "rehearsals.update", "rehearsals.importSetlist", "songs.create", "files.attach", "releases.create", "releases.tracks.add", "releases.tracks.update", "releases.tracks.reorder", "releases.files.attach", "releases.files.copyToFolder", "tours.create", "tours.update", "tours.addPitch", "posts.updateDraft", "shows.posters.attach", "shows.posters.addFromChat", "site.photos.addFromChat", "stagePlots.updateInputs", "stagePlots.reorderInputs", "stagePlots.move", "stagePlots.addItems", "stagePlots.removeItems", "stagePlots.setMonitors"]);

/** Reads never ask, whatever they are given. */
const READ_ONLY = new Set(["checklistTemplates.list", "records.get", "records.list", "shows.list", "search", "availability.check", "stats.movement", "stats.current", "pitches.needingFollowUp", "songs.missingFiles", "receipts.search", "drive.search", "expenses.estimateGas", "geo.autocomplete", "people.list", "help.explain", "setlists.printLink", "setlists.printPrefs", "setlists.showTransitions", "stagePlots.list", "stagePlots.get", "stagePlots.staleShows", "stagePlots.engineerLink", "fans.list", "fans.counts", "fans.near", "fans.newSince", "fans.forExport", "shows.calendarPreview", "rehearsals.calendarPreview", "tours.list", "tours.get", "tours.summary", "posts.photos", "posts.list", "posts.get", "posts.accounts", "posts.tiktokOptions", "venueEvents.find", "campaigns.nextFestivals", "site.status", "site.pages", "site.read", "site.versions", "site.guide", "site.photos.list", "site.photos.view"]);

/** Commands that only read. Everything else may write (the taint rule in tools.ts asks first for all of them). */
export const isReadOnly = (name: string) => READ_ONLY.has(name);

/** True when `name` with this input must not run without the person's yes. TODO: count touched records after a dry run instead of guessing from the input. */
/** The dates a command puts a show, rehearsal, pitch option or tour entry on (new or moved to). */
function datesSet(name: string, o: Record<string, any>): string[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (name === "shows.create" || name === "rehearsals.create" || name === "tours.entries.add") return [o.date];
  if (name === "shows.update" || name === "rehearsals.update") return [o.patch?.date];
  if (name === "tours.addPitch") return o.dates ?? [];
  return [];
}

/** The first date before `today` (YYYY-MM-DD) a show, rehearsal, pitch option or tour entry would be put on. Roadie asks first (#48: a date without a year landed last year). */
export function pastDate(name: string, input: unknown, today: string): string | undefined {
  return datesSet(name, (input ?? {}) as Record<string, unknown>).find((d) => typeof d === "string" && d < today);
}

export function needsConfirm(name: string, input: unknown): boolean {
  if (ALWAYS_CONFIRM.includes(name) || isRemove(name)) return true;
  if (name === "venues.update" && sharedVenueFields(input).length) return true;
  const o = (input ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (name === "shows.update" && (o.patch?.status !== undefined)) return true; // cancels
  if (READ_ONLY.has(name) || ONE_RECORD_LISTS.has(name)) return false;
  const walk = (v: unknown, depth: number): boolean => {
    if (Array.isArray(v)) return v.length > BULK_LIMIT || (depth < 2 && v.some((x) => walk(x, depth + 1)));
    if (v && typeof v === "object" && depth < 2) return Object.values(v).some((x) => walk(x, depth + 1));
    return false;
  };
  return walk(input, 0);
}

/** Commands Roadie is offered for this role: in the registry, allowed for the role, not excluded. */
export function eligibleCommands(role: Role) {
  return Object.values(registry).filter((c) => !isExcluded(c.name) && c.roles.includes(role));
}
export const isEligible = (name: string, role: Role) => !!registry[name] && !isExcluded(name) && registry[name].roles.includes(role);

// ---------- one-line summaries ----------

type Before = Record<string, any> | undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
/** A venue field as readable text for old → new. */
export function fmtField(k: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "none";
  const o = v as Record<string, unknown>;
  if (k === "address" && typeof v === "object") return [o.street, o.city, o.state, o.zip].filter(Boolean).join(", ");
  if (k === "sound" && typeof v === "object") return `${o.provider === "venueProvided" ? "venue provides sound" : o.provider === "bandProvided" ? "band brings sound" : o.provider}${o.notes ? ` (${o.notes})` : ""}`;
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}
/** Where a post goes, on its card: the call's own targets (the tool fills them in, so what's approved is what runs), else Instagram. */
const postTo = (i: Record<string, unknown>, b: Before) => andList(((i.targets ?? b?.targets ?? ["instagram"]) as Platform[]).map((p) =>
  p === "instagram" && b?.modes?.instagram === "notify" ? "Instagram (a person is emailed to finish it)" : p === "tiktok" ? `TikTok (${b?.modes?.tiktok === "direct" ? "straight to the profile" : "its inbox, to finish there"})` : PLATFORM_LABEL[p] ?? p));
const SUMMARY: Record<string, (i: Record<string, any>, before?: Before) => string> = { // eslint-disable-line @typescript-eslint/no-explicit-any
  "shows.update": (i) => {
    const p = (i.patch ?? {}) as Record<string, unknown>, l = i.label ? ` ${i.label}` : " the show";
    const out: string[] = [];
    if (p.status !== undefined) out.push(`Change the show${i.label ? ` ${i.label}` : ""} to ${p.status}${p.reason ? ` (${p.reason})` : ""}`);
    return out.join("; ");
  },
  "shows.calendar": (i) => (i.on ? `${i.restore ? "Put back the deleted event for" : "Put"} the show${i.label ? ` ${i.label}` : ""} on the band calendar and invite the band` : `Take the show${i.label ? ` ${i.label}` : ""} off the band calendar`),
  "rehearsals.calendar": (i) => (i.on ? `${i.restore ? "Put back the deleted event for" : "Put"} the rehearsal on the band calendar and invite everyone coming` : "Take the rehearsal off the band calendar"),
  "musicians.archive": (i) => `Archive ${i.label ?? "this person"}: they leave the band and lose their sign-in for this band`,
  "musicians.removeFromBand": (i) => `Take ${i.label ?? "this person"} out of the band (they keep their sign-in)`,
  "artists.removeSongField": () => "Delete the song field: every song loses its value",
  "artists.removeShowField": () => "Delete the show field: every show loses its value",
  "campaigns.close": (i) => `Close the campaign${i.label ? ` ${i.label}` : ""}: its active pitches go back to Ongoing (Reopen undoes it)`,
  "campaigns.setColumns": (i) => `Change the columns on the campaign${i.label ? ` ${i.label}` : ""}`,
  "campaigns.rename": (i) => `Rename the campaign${i.label ? ` ${i.label}` : ""} to ${i.name}`,
  "pitches.setCampaign": (i) => i.campaignId ? `Move ${Array.isArray(i.ids) && i.ids.length > 1 ? `${i.ids.length} pitches` : "the pitch"} to another campaign` : `Move ${Array.isArray(i.ids) && i.ids.length > 1 ? `${i.ids.length} pitches` : "the pitch"} back to Ongoing`,
  "shows.cancel": (i) => `Cancel the show${i.label ? ` ${i.label}` : ""}${i.reason ? ` (${i.reason})` : ""}`,
  "shows.drop": (i) => `Drop the show${i.label ? ` ${i.label}` : ""}${i.reason ? ` (${i.reason})` : ""}`,
  "shows.setStatus": (i) => `Change the show${i.label ? ` ${i.label}` : ""} to ${i.status}${i.reason ? ` (${i.reason})` : ""}`,
  "expenses.setPaidBack": (i) => (i.paid === false ? "Mark an expense as not paid back" : "Mark an expense as paid back"),
  "expenses.payPerson": (i, before) => `Pay ${before?.person ?? "them"}${before?.total ? ` ${formatCents(before.total)}` : " back"}${i.method ? ` (${METHOD_LABEL[i.method] ?? i.method})` : ""}`,
  "expenses.markPaid": (i, b) => `Mark the ${b?.what ?? "bill"}${b?.amount ? ` ${formatCents(Number(b.amount))}` : ""} paid${b?.person ? ` by ${b.person}` : ""}${i.paidAt ? ` on ${i.paidAt}` : ""}`,
  // Money: the card reads like the sentence the person said. `before` carries the names the tool looked up (person, project, show) and, for a record named by id, its fields.
  "expenses.add": (i, b) => {
    const proj = b?.project ?? "the project", amt = formatCents(Number(i.amount) || 0);
    return i.userId && i.payBack !== false && b?.person ? `We owe ${b.person} ${amt} for ${i.what} (pay back, ${proj})` : `Put ${amt} ${i.what} on ${proj}`;
  },
  "income.add": (i, b) => {
    const amt = formatCents(Number(i.amount) || 0), cat = INCOME_LABEL[i.category]?.toLowerCase() ?? i.category;
    return i.receivedAt ? `${i.from} paid us ${amt} (${cat}${i.method ? `, ${METHOD_LABEL[i.method] ?? i.method}` : ""}, ${b?.project ?? "the project"})` : `${i.from} owes us ${amt} (${cat}, owed)`;
  },
  "income.addMany": (i, b) => {
    const lines = (Array.isArray(i.lines) ? i.lines : []) as { amount?: number; category?: string; method?: string }[];
    const total = lines.reduce((n, l) => n + (Number(l.amount) || 0), 0);
    const each = lines.map((l) => `${INCOME_LABEL[l.category ?? ""] ?? l.category} ${METHOD_LABEL[l.method ?? ""] ?? l.method ?? ""} ${formatCents(Number(l.amount) || 0)}`.replace(/\s+/g, " ")).join(", ");
    return `Add ${lines.length} line${lines.length === 1 ? "" : "s"}${b?.show ? ` to ${b.show}` : ""}, ${formatCents(total)} in all (${each}; ${b?.project ?? "the show's project"})`;
  },
  "income.update": (i, b) => `Change the ${b?.from ? `${b.from} ` : ""}income${b?.amount ? ` of ${formatCents(b.amount)}` : ""}: ${Object.keys(i.patch ?? {}).join(", ")}`,
  "income.setReceived": (i, b) => `Mark ${b?.from ?? "the"} income${b?.amount ? ` of ${formatCents(b.amount)}` : ""} as received${i.receivedAt ? ` on ${i.receivedAt}` : ""}${i.method ? ` (${METHOD_LABEL[i.method] ?? i.method})` : ""}`,
  "income.remove": (_i, b) => `Remove the ${b?.from ? `${b.from} ` : ""}income${b?.amount ? ` of ${formatCents(b.amount)}` : ""}`,
  "payouts.add": (i, b) => {
    const amt = formatCents(Number(i.amount) || 0), who = b?.person ?? "them", why = b?.show ? `the ${b.show} show` : i.what ?? "the band";
    return i.paidAt ? `We paid ${who} ${amt} for ${why}${i.method ? ` (${METHOD_LABEL[i.method] ?? i.method})` : ""}` : `We owe ${who} ${amt} for ${why}`;
  },
  "payouts.update": (i, b) => `Change what we ${b?.paidAt ? "paid" : "owe"} ${b?.person ?? "them"}${b?.amount ? ` (${formatCents(b.amount)})` : ""}: ${Object.keys(i.patch ?? {}).join(", ")}`,
  "payouts.markPaid": (i, b) => `We paid ${b?.person ?? "them"}${b?.amount ? ` ${formatCents(b.amount)}` : ""}${b?.what ? ` for ${b.what}` : ""} (${METHOD_LABEL[i.method] ?? i.method})${i.paidAt ? ` on ${i.paidAt}` : ""}`,
  "payouts.remove": (_i, b) => `Remove what we ${b?.paidAt ? "paid" : "owe"} ${b?.person ?? "them"}${b?.amount ? ` (${formatCents(b.amount)})` : ""}`,
  "projects.create": (i) => `Start the ${PROJECT_KIND_LABEL[i.kind]?.toLowerCase() ?? i.kind} project ${i.name}${i.isDefault ? ", as the default" : ""}`,
  "projects.update": (i, b) => `Change ${b?.name ? `the project ${b.name}` : "the project"}: ${Object.keys(i.patch ?? {}).join(", ")}`,
  "projects.close": (_i, b) => `Close ${b?.name ? `the project ${b.name}` : "the project"}: nothing new can be put on it`,
  "projects.remove": (_i, b) => `Remove ${b?.name ? `the project ${b.name}` : "the project"} (it has nothing on it)`,
  "projects.reopen": (_i, b) => `Reopen ${b?.name ? `the project ${b.name}` : "the project"}`,
  "releases.create": (i) => `Start the ${RELEASE_KIND_LABEL[i.kind as keyof typeof RELEASE_KIND_LABEL]?.toLowerCase() ?? "release"} ${i.title}, with its own money project${i.setlistId || i.songIds?.length ? " and a tracklist" : ""}`,
  "tours.book": (i) => `Book the option${i.label ? ` ${i.label}` : ""} on ${i.date} and put the show on the tour${i.others === "drop" ? "; drop the other options that day" : i.others === "tellBooked" ? "; drop the other options that day and note to tell them we're booked" : ""}${i.addStay ? "; add a stay that night" : ""}`,
  "tours.removeItem": (i) => `Take the ${i.showId ? "show" : "pitch"} off the tour${i.showId ? " (its money keeps its project)" : ""}`,
  "tours.remove": (i) => `Archive the tour${i.label ? ` ${i.label}` : ""}: its shows, pitches and money lose the tour tag and its plan goes`,
  "releases.remove": (i) => `Archive the release${i.label ? ` ${i.label}` : ""} with its tracks and files; its project is closed`,
  "releases.tracks.add": (i, b) => `Put ${i.setlistId ? "a setlist's songs" : `${Array.isArray(i.songIds) ? i.songIds.length : "some"} song${Array.isArray(i.songIds) && i.songIds.length === 1 ? "" : "s"}`} on the release${b?.title ? ` ${b.title}` : ""}`,
  "releases.files.approve": (i, b) => (i.approved ? `Sign off ${b?.title ?? "the mix"}: the track moves on` : `Take back the sign-off on ${b?.title ?? "the mix"}`),
  "pitches.sendEmail": () => "Send an email from Gmail",
  "pitches.flag": (i) => `Add ${i.label ?? "it"} to the Pitch List`,
  "email.send": () => "Send an email from Gmail",
  "availability.ask": () => "Ask musicians if they can play (sends an email)",
  "fans.markSent": (i) => `Mark ${Array.isArray(i.ids) ? i.ids.length : "these"} fan${Array.isArray(i.ids) && i.ids.length === 1 ? "" : "s"} as sent to the email provider: they won't be offered for export again`,
  "fans.unsubscribe": () => "Unsubscribe this fan (and in Kit): they stay in Roadie, marked unsubscribed, and can be resubscribed",
  "fans.resubscribe": () => "Resubscribe this fan: Kit may email them a link to confirm",
  "availability.remind": () => "Email a reminder to musicians who haven't answered",
  "stagePlots.shareLink": (i) => `${i.rotate ? "Make a new" : "Turn on the"} public engineer link${i.label ? ` for the stage plot ${i.label}` : ""}: anyone with it can see the plot, no login${i.rotate ? " (the old link stops working)" : ""}`,
  "stagePlots.remove": (i) => `Archive the stage plot${i.label ? ` ${i.label}` : ""}: its engineer link stops working and shows that picked it are cleared`,
  "stagePlots.shareOff": (i) => `Turn off the engineer link${i.label ? ` for the stage plot ${i.label}` : ""}: the link already sent stops working`,
  // The card names the songs and lists what moves (counts the tool looked up), so one Yes covers it: "Merge The Bliss (learning) into The Bliss (playing). Moving: 3 files · 2 setlists."
  "songs.merge": (_i, b) => {
    const song = (x?: { title: string; status: SongStatus }) => (x ? `${x.title} (${(STATUS_LABEL[x.status] ?? x.status).toLowerCase()})` : "the song");
    const others = (b?.others ?? []) as { title: string; status: SongStatus; refs: SongRefs }[];
    const moving = others.map((o) => `${others.length > 1 ? `${song(o)}: ` : ""}${refsLabel(o.refs)}`).join("; ");
    return `Merge ${others.length ? others.map(song).join(" and ") : "the duplicate songs"} into ${song(b?.keep)}. Moving: ${moving || "everything attached"}. Blanks on the kept song are filled in, and the other${others.length === 1 ? " song is" : "s are"} archived; you can undo it`;
  },
  "posts.publish": (i, b) => `Post ${i.label ?? b?.title ?? "the post"}${typeof b?.count === "number" ? ` (${postKind(b.count, typeof b.videos === "number" ? b.videos : 0)})` : ""} to ${postTo(i, b)} now`,
  "posts.schedule": (i, b) => {
    const [date, time] = typeof i.at === "string" ? i.at.split(/[ T]/) : [];
    return `Schedule ${i.label ?? b?.title ?? "the post"}${typeof b?.count === "number" ? ` (${postKind(b.count, typeof b.videos === "number" ? b.videos : 0)})` : ""} to post to ${postTo(i, b)} by itself${date && time ? ` on ${date} at ${time}` : ""}`;
  },
  "posts.deleteDraft": (i, b) => `Delete the draft ${i.label ?? b?.title ?? ""}`.trimEnd() + " and put its photos back in Socials",
  "posts.removeFromDraft": (i, b) => `Take ${b?.photo ?? "the photo"} out of ${i.label ?? b?.title ?? "the draft"}`,
  "posts.skipFailed": (i, b) => `Mark ${i.label ?? b?.title ?? "the post"} as posted, leaving out the platforms it didn't go to`,
  "posts.setup": () => "Set up the Socials folder and let the band add to it",
  // `before` is what the tool looked up (siteCard in tools.ts): the pages that change, new outside links, the addresses.
  "site.publishLive": (i, b) => `Publish staging version ${i.stagingVersion} to the LIVE website${b?.url ? ` (${b.url})` : ""}. ${b?.changes ?? ""}${b?.links ? ` New links to other sites: ${b.links}.` : ""}${b?.staging ? ` Check it first: ${b.staging}` : ""}`.trim(),
  "site.rollbackLive": (i, b) => `Put version ${i.version} back on the LIVE website${b?.url ? ` (${b.url})` : ""}, in place of version ${i.currentVersion}. ${b?.changes ?? ""}`.trim(),
  "site.publishStaging": () => "Publish the website draft to staging",
  "site.links.update": (i) => `Change the band's public links: ${Object.entries((i.links ?? {}) as Record<string, string | null>).map(([k, v]) => `${k} → ${v ?? "removed"}`).join("; ")}. The website shows them within about 10 minutes`,
  "festivals.remove": (i) => `Archive ${i.label ?? "the festival"} and its years for this band: it leaves your lists and calendar, other bands keep it`,
  "editions.remove": (i) => `Archive ${i.label ?? "the festival year"} for this band: it leaves your lists and calendar, other bands keep it`,
  "festivals.removeShared": (i) => `Delete ${i.label ?? "the festival"} and its years for EVERY band on Roadie`,
  "editions.removeShared": (i) => `Delete ${i.label ?? "the festival year"} for EVERY band on Roadie`,
  "venues.mergeInto": () => "Merge a duplicate venue into another one for EVERY band: shows, pitches and notes move, and the duplicate is archived",
};
/** True when the command has its own card headline (cancel, pay, send...): those cards need no field rows. */
export const hasSummary = (name: string) => name in SUMMARY;
/** What the confirm card says. `label` is a human name for the record (Roadie adds it from what it looked up). */
export function summarize(name: string, input: unknown, label?: string, before?: Before): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const base = SUMMARY[name]?.({ ...i, ...(label ? { label } : {}) }, before);
  if (base) return base;
  const [kind, verb] = name.split(".");
  const what = label ? `${kind} ${label}` : kind;
  if (verb === "remove") return `Archive ${what}`;
  // The card lists the fields underneath, so the headline only says what kind of change it is.
  const one = kind.replace(/(ch|sh|ss|x)es$/, "$1").replace(/s$/, "");
  if (verb === "create" || verb === "add") return `Add ${typeof i.name === "string" ? `the ${one} ${i.name}` : `a ${one}`}`;
  if (verb === "update") return `Update ${label ?? `the ${one}`}`;
  // Whatever else: the tool's own words, never its command name ("Draft that email", not "Run pitches.draftEmail").
  const to = toolLabel(name).to;
  return `${to.charAt(0).toUpperCase()}${to.slice(1)}${label ? ` (${label})` : ""}`;
}
