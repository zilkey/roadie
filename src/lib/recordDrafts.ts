/**
 * "New" creates the record right away, as a draft (`draft: true`): it lands on its own page, shows a Draft badge, and has no side
 * effects and no place in any list or total until someone presses the page's own finish button ("Add show"...). Which kinds work this
 * way, what each needs before it can be finished, and the words for it. Shared by the server (drafts.publish refuses an unfinished
 * one) and the page (the finish button says what is missing).
 */
export const DRAFT_KINDS = ["shows", "songs", "releases", "tours", "rehearsals"] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];
export const isDraftKind = (k: unknown): k is DraftKind => typeof k === "string" && (DRAFT_KINDS as readonly string[]).includes(k);

/** A draft has no title yet: this is what is stored until someone types one (a title can't be empty). */
export const DRAFT_TITLE: Record<"songs" | "releases" | "tours", string> = { songs: "Untitled song", releases: "Untitled release", tours: "Untitled tour" };

/** The title to put in an edit field: a draft that nobody has named yet shows an empty field (with a placeholder), never the stored "Untitled song". */
export const typedTitle = (kind: "songs" | "releases" | "tours", title: string | undefined) => (title === DRAFT_TITLE[kind] ? "" : title ?? "");

/** The finish button's words and test id (what the old create form's button said). */
export const FINISH: Record<DraftKind, { label: string; testid: string; noun: string; list: string; back: string }> = {
  shows: { label: "Add show", testid: "show-save", noun: "show", list: "/shows", back: "Shows" },
  songs: { label: "Add song", testid: "save-song", noun: "song", list: "/songs", back: "Songs" },
  releases: { label: "Add release", testid: "create-release", noun: "release", list: "/releases", back: "Releases" },
  tours: { label: "Add tour", testid: "create-tour", noun: "tour", list: "/tours", back: "Tours" },
  rehearsals: { label: "Add rehearsal", testid: "reh-save", noun: "rehearsal", list: "/rehearsals", back: "Rehearsals" },
};

type Rec = Record<string, unknown> & { venue?: unknown; place?: unknown; editionId?: unknown; date?: unknown; title?: unknown; name?: unknown };
const blank = (v: unknown) => typeof v !== "string" || !v.trim();

/** What a draft still needs before it can be finished, in words ("Choose a venue"), or null when it has everything. */
export function missingFor(kind: DraftKind, r: Rec): string | null {
  switch (kind) {
    case "shows":
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.date ?? ""))) return "Pick a date";
      if (!r.venue && !r.place && !r.editionId) return "Choose a venue (or a festival, or the city for a house concert)";
      return null;
    case "songs": return blank(r.title) || r.title === DRAFT_TITLE.songs ? "Give the song a title" : null;
    case "releases": return blank(r.title) || r.title === DRAFT_TITLE.releases ? "Give the release a title" : null;
    case "tours": return blank(r.name) || r.name === DRAFT_TITLE.tours ? "Give the tour a name" : null;
    case "rehearsals": return /^\d{4}-\d{2}-\d{2}$/.test(String(r.date ?? "")) ? null : "Pick a date";
  }
}
