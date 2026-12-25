/**
 * What a tool is called in the chat. Never its command name ("pitches.draftEmail"): `did` is the line after it ran ("Drafted
 * an email"), `to` finishes "Couldn't ..." when a whole action failed ("draft an email"). A few are written out; every other
 * command gets both from its own name, so a new command is never shown raw.
 */
export interface ToolLabel { did: string; to: string }

const OVERRIDE: Record<string, ToolLabel> = {
  "pitches.draftEmail": { did: "Drafted an email", to: "draft that email" },
  "pitches.sendEmail": { did: "Sent an email", to: "send that email" },
  "email.send": { did: "Sent an email", to: "send that email" },
  "venues.draft": { did: "Looked up the venue", to: "look that venue up" },
  "web.search": { did: "Searched the web", to: "search the web" },
  "web.read": { did: "Read a web page", to: "open that page" },
  "ui.navigate": { did: "Opened a page", to: "open that page" },
  "ui.ask": { did: "Asked a question", to: "ask that" },
  "tools.load": { did: "Got ready", to: "get ready" },
  "context.now": { did: "Checked today's date", to: "check the date" },
  "search": { did: "Searched the band's records", to: "search the band's records" },
  "records.get": { did: "Looked something up", to: "look that up" },
  "records.list": { did: "Looked something up", to: "look that up" },
  "history.undoRun": { did: "Undid a change", to: "undo that" },
  "pitches.flag": { did: "Added to the Pitch List", to: "add it to the Pitch List" },
  "shows.posters.addFromChat": { did: "Added a poster", to: "add that poster" },
  "site.photos.addFromChat": { did: "Added a photo to the website draft", to: "add that photo to the website" },
  "venueEvents.find": { did: "Checked the venue's calendar", to: "check the venue's calendar" },
};

const PAST: Record<string, string> = {
  add: "Added", create: "Added", update: "Updated", remove: "Removed", set: "Set", draft: "Drafted", find: "Found", get: "Looked up", list: "Listed",
  send: "Sent", make: "Made", move: "Moved", put: "Put", run: "Ran", read: "Read", write: "Wrote", log: "Logged", comment: "Commented on", flag: "Flagged",
  pay: "Paid", mark: "Marked", merge: "Merged", copy: "Copied", share: "Shared", publish: "Published", unpublish: "Unpublished", schedule: "Scheduled",
  unschedule: "Unscheduled", reorder: "Reordered", rename: "Renamed", restore: "Restored", close: "Closed", reopen: "Reopened", cancel: "Canceled",
  drop: "Dropped", book: "Booked", check: "Checked", attach: "Attached", detach: "Detached", ask: "Asked", pull: "Pulled", import: "Imported", seed: "Set up",
  setup: "Set up", fix: "Fixed", look: "Looked up", pitch: "Pitched", unpitch: "Took off the pitch", estimate: "Estimated", tidy: "Tidied", adopt: "Adopted",
  connect: "Connected", approve: "Approved", note: "Noted", view: "Looked at", search: "Searched", remind: "Reminded",
};
const words = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/\s+/).filter(Boolean);
const singular = (w: string) => (/ies$/.test(w) ? `${w.slice(0, -3)}y` : /(ch|sh|ss|x)es$/.test(w) ? w.slice(0, -2) : /ss$/.test(w) ? w : w.replace(/s$/, ""));
const past = (w: string) => PAST[w] ?? `${w.charAt(0).toUpperCase()}${w.slice(1)}${/e$/.test(w) ? "d" : "ed"}`;

/** The chat's words for a tool: written out when it has an entry, else built from "kind.verb" ("venueEvents.setTake" -> "Set take"). */
export function toolLabel(name: string): ToolLabel {
  if (OVERRIDE[name]) return OVERRIDE[name];
  const parts = name.split(".");
  const verb = words(parts[parts.length - 1]);
  const noun = words(parts.slice(0, -1).join(" ")).map(singular);
  const head = verb[0] ?? "ran", rest = verb.slice(1);
  const object = (rest.length ? rest : noun.slice(-2)).join(" ");
  const did = past(head);
  // "Set take" / "Updated venue": the verb, then what it was about.
  return { did: `${did}${object ? ` ${object}` : ""}`, to: `${head}${object ? ` ${object}` : ""}` };
}
export const toolDid = (name: string) => toolLabel(name).did;
export const toolFailed = (name: string) => `Couldn't ${toolLabel(name).to}.`;
