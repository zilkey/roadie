/**
 * "Explain this to me": hard-coded topics about the app, for Roadie's help.explain. Each page (named route plus tab) maps to
 * the topic that explains it; a topic can also be asked for by name ("what's a pitch?").
 */
import type { HelpTopic } from "./types";
import { BOOKING_TOPICS } from "./booking";
import { SHOW_TOPICS } from "./shows";
import { FAN_TOPICS } from "./fans";
import { STAGE_PLOT_TOPICS } from "./stagePlots";
import { RELEASE_TOPICS } from "./releases";
import { TOUR_TOPICS } from "./tours";
import { WEBSITE_TOPICS } from "./website";

export type { HelpTopic } from "./types";
export const HELP_TOPICS: readonly HelpTopic[] = [...SHOW_TOPICS, ...BOOKING_TOPICS, ...FAN_TOPICS, ...STAGE_PLOT_TOPICS, ...RELEASE_TOPICS, ...TOUR_TOPICS, ...WEBSITE_TOPICS];
export const HELP_TOPIC_IDS = HELP_TOPICS.map((t) => t.id) as [string, ...string[]];
export const helpTopic = (id: string) => HELP_TOPICS.find((t) => t.id === id);

/** Route -> topic; a function when the tab decides. Pages with no entry have no explanation yet. */
const BY_ROUTE: Record<string, string | ((tab?: string) => string)> = {
  shows: (tab) => ({ played: "playedShows", canceled: "canceledShows", dropped: "droppedShows" })[tab ?? ""] ?? "upcomingShows",
  showsPlayed: "playedShows", showsCanceled: "canceledShows", showsDropped: "droppedShows",
  show: (tab) => (tab === "setlist" ? "setlists" : tab === "money" || tab === "finances" ? "income" : "showPage"),  // promotion reads showPage too
  showSetlist: "setlists", showFinances: "income", showAfter: "showPage", newShow: "showPage",
  booking: "pitch", bookingVenues: "booking", bookingFestivals: "booking", bookingPromoters: "booking", bookingCalendars: "booking", bookingActs: "booking", contacts: "contacts",
  promoter: "booking", festival: "booking", edition: "booking", contact: "contacts",
  bookingPitches: "campaigns", bookingCampaigns: "campaigns", campaign: "campaigns", pitch: "pitch", venue: "venueSharing",
  releases: "releases", newRelease: "releases", release: (tab) => (tab === "money" ? "releaseMoney" : tab === "files" ? "releaseFiles" : "releasePage"), releaseMoney: "releaseMoney", releaseFiles: "releaseFiles", releaseTrack: "releaseTrack",
  songs: "songs", song: "songs", setlists: "setlistTemplates", setlist: "setlistTemplates",
  tours: "tours", newTour: "tours", tour: "tours",
  rehearsals: "rehearsals", rehearsal: "rehearsals", stagePlots: "stagePlots", stagePlot: "stagePlots", money: "money", fans: "fans", emailList: "fans", expense: "expenses", projects: "projects", project: "projects", fields: "customFields", website: "website",
};
/** The topic that explains this page, if there is one. */
export function topicForPage(route: string, tab?: string): HelpTopic | undefined {
  const t = BY_ROUTE[route];
  return t === undefined ? undefined : helpTopic(typeof t === "function" ? t(tab) : t);
}

/** A topic named in someone's words ("what's a pitch?", "explain the pitch statuses"). Most specific first. */
const WORDS: [RegExp, string][] = [
  [/\bcampaigns?\b/, "campaigns"],
  [/\bpitch(?:es)? status(?:es)?\b|\bstatus(?:es)? (?:of|on) (?:a )?pitch|\b(?:pitched|declined)\b/, "pitchStatuses"],
  [/\bshared\b|\bevery band\b|\bother bands\b/, "venueSharing"],
  [/\bweb ?site\b/, "website"],
  [/\bfans?\b|\bmailing list\b|\bemail list\b/, "fans"],
  [/\bsetlist templates?\b/, "setlistTemplates"],
  [/\bchecklists?\b|\bto-?dos?\b/, "checklists"],
  [/\bcustom fields?\b/, "customFields"],
  [/\bpitch(?:es| list)?\b/, "pitch"],
  [/\bflag\b|\bbooking\b/, "booking"],
  [/\bupcoming\b|\bholds?\b/, "upcomingShows"], [/\bplayed\b/, "playedShows"], [/\bcancel(?:l?ed)?\b/, "canceledShows"], [/\bdropped\b/, "droppedShows"],
  [/\bstage ?plots?\b|\binput list\b/, "stagePlots"],
  [/\bmix(?:es)?\b|\bmaster(?:s|ing)?\b|\bisrc\b|\bstems\b/, "releaseTrack"], [/\brelease money\b/, "releaseMoney"], [/\breleases?\b|\balbums?\b|\btracklist\b|\b(?:an |the )?ep\b|\bvinyl\b/, "releasePage"],
  [/\btours?\b/, "tours"],
  [/\bsetlists?\b|\bset ?list\b/, "setlists"], [/\bsongs?\b/, "songs"], [/\brehearsals?\b/, "rehearsals"],
  [/\bprojects?\b/, "projects"], [/\bpayouts?\b|\bwe owe\b|\bsplit evenly\b/, "payouts"], [/\bincome\b|\bdeal\b|\bguarantee\b|\bowed to us\b/, "income"], [/\bexpenses?\b|\bpay(?:ing)? back\b|\bgas\b|\bfuel\b/, "expenses"], [/\bmoney\b/, "money"],
];
export function topicInWords(text: string): HelpTopic | undefined {
  const t = text.toLowerCase();
  const hit = WORDS.find(([re]) => re.test(t));
  return hit ? helpTopic(hit[1]) : undefined;
}
