/**
 * Where a "That <thing> isn't here any more" message sends you back to: its own section, by the name each page passes
 * (the record type as the message says it). Hrefs are artist-relative, like every Link in the app.
 */
export const NOT_FOUND_BACK = {
  show: { label: "Shows", href: "/shows" },
  venue: { label: "Venues", href: "/booking/venues" },
  promoter: { label: "Promoters", href: "/booking/promoters" },
  festival: { label: "Festivals", href: "/booking/festivals" },
  year: { label: "Festivals", href: "/booking/festivals" },
  act: { label: "Acts", href: "/booking/acts" },
  pitch: { label: "Booking", href: "/booking" },
  campaign: { label: "Campaigns", href: "/booking/campaigns" },
  thread: { label: "Booking", href: "/booking" },
  contact: { label: "Contacts", href: "/contacts" },
  song: { label: "Songs", href: "/songs" },
  release: { label: "Releases", href: "/releases" },
  tour: { label: "Tours", href: "/tours" },
  rehearsal: { label: "Rehearsals", href: "/rehearsals" },
  setlist: { label: "Setlists", href: "/setlists" },
  "setlist template": { label: "Setlists", href: "/setlists" },
  "stage plot": { label: "Stage plots", href: "/stage-plots" },
  project: { label: "Projects", href: "/money/projects" },
} as const satisfies Record<string, { label: string; href: string }>;

export type NotFoundKind = keyof typeof NOT_FOUND_BACK;

/** The link under a not-found message; an unknown kind falls back to the Shows calendar's neighbour, Booking. */
export const notFoundBack = (what: string): { label: string; href: string } => (NOT_FOUND_BACK as Record<string, { label: string; href: string }>)[what] ?? { label: "Booking", href: "/booking" };
