import type { SectionId } from "@/schema/sections";

/** SVG path data for the nav and menu icons. */
export const I = {
  shows: "M4 7h16v13H4zM4 11h16M8 3v4M16 3v4",
  calendar: "M3 5h18v16H3zM3 9h18M8 2v4M16 2v4M3 13h18M3 17h18M9 9v12M15 9v12",
  booking: "M6 3v18M6 4h12l-3 4 3 4H6",
  contacts: "M5 3h13a1 1 0 011 1v16a1 1 0 01-1 1H5zM9 11a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM5 18v-1a3 3 0 013-3h2a3 3 0 013 3v1M3 7h2M3 11h2M3 15h2",
  templates: "M4 5h16v14H4zM4 9h16M8 13h8M8 16h5",
  tours: "M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15",
  songs: "M9 18V6l10-2v12M9 18a3 3 0 11-3-3 3 3 0 013 3zm10-2a3 3 0 11-3-3 3 3 0 013 3z",
  releases: "M12 21a9 9 0 100-18 9 9 0 000 18zM12 14.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z",
  setlists: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  rehearsals: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M10 17v-4l4-1v4M10 17a1.5 1.5 0 11-1.5-1.5M14 16a1.5 1.5 0 11-1.5-1.5",
  stagePlots: "M3 6h18v12H3zM3 14h18M8 10h.01M12 10h.01M16 10h.01",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  money: "M12 3v18M16 7.5c0-1.7-1.8-3-4-3s-4 1.1-4 3 1.8 2.6 4 3 4 1.3 4 3.2-1.8 3.3-4 3.3-4-1.3-4-3",
  posts: "M4 7h3l2-3h6l2 3h3v13H4zM12 17a4 4 0 100-8 4 4 0 000 8z",
  fans: "M16 19v-1.5a3.5 3.5 0 00-3.5-3.5h-5A3.5 3.5 0 004 17.5V19M10 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM20 19v-1.5a3.5 3.5 0 00-2.5-3.35M15.5 4.2a3.5 3.5 0 010 6.6",
  todos: "M3 4h4v4H3zM3 14h4v4H3zM11 6h10M11 16h10",
  website: "M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18",
  emailList: "M3 6h18v13H3zM3 7l9 7 9-7",
  chevron: "M6 9l6 6 6-6",
  back: "M15 5l-7 7 7 7",
  up: "M6 15l6-6 6 6",
};

export type NavItem = { key: "calendar" | SectionId; href: string; label: string; icon: string; /** A count badge (the Email list item: people not yet with the email provider). Set by the shell, never by navFor. */ badge?: number };

/**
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
    setlists: { key: "setlists", href: "/setlists", label: "Setlist Templates", icon: I.setlists },
    rehearsals: { key: "rehearsals", href: "/rehearsals", label: "Rehearsals", icon: I.rehearsals },
    stagePlots: { key: "stagePlots", href: "/stage-plots", label: "Stage plots", icon: I.stagePlots },
    money: { key: "money", href: "/money", label: role === "admin" ? "Money" : "My money", icon: I.money },
    fans: { key: "fans", href: "/fans", label: "Fan Page", icon: I.fans },
    posts: { key: "posts", href: "/posts", label: "Social Media", icon: I.posts },
    todos: { key: "todos", href: "/todos", label: "To Dos", icon: I.todos },
    website: { key: "website", href: "/website", label: "Website", icon: I.website },
  };
  // Booking, Email list, email templates, Contacts, Releases, Posts, To Dos (for now) and Website are admin-only.
  const adminOnly = new Set<SectionId>(["booking", "emailList", "contacts", "templates", "releases", "posts", "todos", "website"]);
  return [{ key: "calendar", href: "/calendar", label: "Calendar", icon: I.calendar }, ...order.filter((k) => (!adminOnly.has(k) || role === "admin") && ((k !== "fans" && k !== "emailList") || opts.fans) && (k !== "website" || opts.sites)).map((k) => all[k])];
}
