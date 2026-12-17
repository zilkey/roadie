import { z } from "zod";

/**
 * The main sections someone can tuck away into the nav's "More" group. Calendar is always first and is not part of it.
 * Per-user prefs, not business data: top-level `userPrefs/{uid}` = { hiddenSections: SectionId[], order: SectionId[] }, written with firebase-admin
 * directly (no history, not undoable), owner-only read by rules. A hidden section's routes still work when visited directly.
 */
export const SECTION_IDS = ["shows", "booking", "emailList", "contacts", "templates", "tours", "songs", "releases", "setlists", "rehearsals", "stagePlots", "money", "fans", "posts", "todos", "website"] as const;
export type SectionId = (typeof SECTION_IDS)[number];
export const SectionIdSchema = z.enum(SECTION_IDS);
export const isSectionId = (s: unknown): s is SectionId => (SECTION_IDS as readonly unknown[]).includes(s);
/** A stored section id, with the old name of a renamed section mapped to its new one ("albums" became "releases"; Merch folded into the Fan Page, "fans"). */
export const legacySectionId = (s: unknown): unknown => (s === "albums" ? "releases" : s === "merch" ? "fans" : s);

export const SECTION_LABEL: Record<SectionId, string> = { booking: "Booking", emailList: "Email list", contacts: "Contacts", templates: "Email templates", tours: "Tours", shows: "Shows", songs: "Songs", releases: "Releases", setlists: "Setlist templates", rehearsals: "Rehearsals", stagePlots: "Stage plots", money: "Money", fans: "Fan page", posts: "Social media", todos: "To-dos", website: "Website" };
export const SectionSetInput = z.strictObject({ section: SectionIdSchema, hidden: z.boolean() });

/**
 * Sections that start life in "More": what a person gets until they first change their menu. Once `hiddenSections` is stored (even as an empty list)
 * it is theirs as saved, so switching one of these on stores an explicit pref.
 */
export const DEFAULT_HIDDEN: readonly SectionId[] = ["templates", "contacts", "releases", "setlists", "rehearsals", "stagePlots", "posts", "todos", "website"];
/** A member's defaults: Rehearsals stays in the main nav and My money starts in More. */
export const MEMBER_DEFAULT_HIDDEN: readonly SectionId[] = ["templates", "setlists", "stagePlots", "money"];
export const defaultHidden = (role: string): SectionId[] => [...(role === "member" ? MEMBER_DEFAULT_HIDDEN : DEFAULT_HIDDEN)];

/**
 * Sections added after people could save their menu. A stored `hiddenSections` is taken as saved, so a section it never knew
 * about would land in the main bar; instead one of these starts hidden (when its role's defaults hide it) until the stored
 * `seenSections` lists it. Every save stores `seenSections` (all of SECTION_IDS), so switching it on in Customize menu sticks.
 */
export const LATE_SECTIONS: readonly SectionId[] = ["contacts", "posts", "todos", "website"];

/** The hidden sections from a userPrefs doc: the role's defaults when nothing is stored, else the stored list plus late sections not yet seen. */
export function hiddenFromPrefs(prefs: { hiddenSections?: unknown; seenSections?: unknown } | undefined, role: string): SectionId[] {
  const v = prefs?.hiddenSections;
  if (!Array.isArray(v)) return defaultHidden(role);
  const seen = Array.isArray(prefs?.seenSections) ? prefs.seenSections : [];
  const stored = v.map(legacySectionId).filter(isSectionId);
  const late = LATE_SECTIONS.filter((s) => !seen.includes(s) && !stored.includes(s) && defaultHidden(role).includes(s));
  return [...stored, ...late];
}

/** The default left-to-right order of the sections (also the order of SECTION_IDS). */
export const DEFAULT_SECTION_ORDER: readonly SectionId[] = SECTION_IDS;
/**
 * A stored order made whole: unknown and repeated ids dropped, sections it doesn't mention appended in the default order. Email list
 * goes right after Booking instead (its default place): at the end it would land in More for everyone who saved an order before it.
 */
export function normalizeOrder(v: unknown): SectionId[] {
  const seen = (Array.isArray(v) ? v : []).map(legacySectionId).filter(isSectionId).filter((s, i, a) => a.indexOf(s) === i);
  if (!seen.includes("emailList") && seen.includes("booking")) seen.splice(seen.indexOf("booking") + 1, 0, "emailList");
  return [...seen, ...DEFAULT_SECTION_ORDER.filter((s) => !seen.includes(s))];
}
export const SectionOrderInput = z.strictObject({ order: z.array(SectionIdSchema).max(SECTION_IDS.length).refine((a) => new Set(a).size === a.length, "Each section once") });
