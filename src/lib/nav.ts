import type { SectionId } from "@/schema/sections";
import { ICON_PATHS } from "@/components/ui/icons";

/** The nav and menu icons: path data from the one icon set (components/ui/icons). */
export const I = ICON_PATHS;

export type NavItem = { key: "calendar" | SectionId; href: string; label: string; icon: string; /** A count badge (the Email list item: people not yet with the email provider). Set by the shell, never by navFor. */ badge?: number };

/**
 * Contacts has one home, Booking › Contacts (Places), so it is not a section of the menu (its id stays in SECTION_IDS: stored prefs name it).
 * Every section this role can open, Calendar first, the rest in the person's own order. Fans is there only when the artist has
 * turned `features.fans` on (the Fan Page: signup counts for everyone, its price list, links and look for admins; and for admins the Email list), and Website only for
 * admins of an artist with `features.sites` on (docs/designs/sites).
 */
export function navFor(role: "admin" | "member", order: SectionId[], opts: { fans?: boolean; sites?: boolean } = {}): NavItem[] {
  const all: Record<SectionId, NavItem> = {
    shows: { key: "shows", href: "/shows", label: "Shows", icon: I.shows },
    booking: { key: "booking", href: "/booking", label: "Booking", icon: I.booking },
    emailList: { key: "emailList", href: "/email-list", label: "Email list", icon: I.emailList },
    contacts: { key: "contacts", href: "/contacts", label: "Contacts", icon: I.contacts },
    templates: { key: "templates", href: "/booking/templates", label: "Email templates", icon: I.templates },
    tours: { key: "tours", href: "/tours", label: "Tours", icon: I.tours },
    songs: { key: "songs", href: "/songs", label: "Songs", icon: I.songs },
    releases: { key: "releases", href: "/releases", label: "Releases", icon: I.releases },
    setlists: { key: "setlists", href: "/setlists", label: "Setlist templates", icon: I.setlists },
    rehearsals: { key: "rehearsals", href: "/rehearsals", label: "Rehearsals", icon: I.rehearsals },
    stagePlots: { key: "stagePlots", href: "/stage-plots", label: "Stage plots", icon: I.stagePlots },
    money: { key: "money", href: "/money", label: role === "admin" ? "Money" : "My money", icon: I.money },
    fans: { key: "fans", href: "/fans", label: "Fan page", icon: I.fans },
    posts: { key: "posts", href: "/posts", label: "Social media", icon: I.posts },
    todos: { key: "todos", href: "/todos", label: "To-dos", icon: I.todos },
    website: { key: "website", href: "/website", label: "Website", icon: I.website },
  };
  // Booking, Email list, email templates, Contacts, Releases, Posts, To Dos (for now) and Website are admin-only.
  const adminOnly = new Set<SectionId>(["booking", "emailList", "contacts", "templates", "releases", "posts", "todos", "website"]);
  return [{ key: "calendar", href: "/calendar", label: "Calendar", icon: I.calendar }, ...order.filter((k) => k !== "contacts" && (!adminOnly.has(k) || role === "admin") && ((k !== "fans" && k !== "emailList") || opts.fans) && (k !== "website" || opts.sites)).map((k) => all[k])];
}
