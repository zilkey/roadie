import type { SVGProps } from "react";

/**
 * Roadie's one icon set: 24px grid, 2px round strokes, currentColor. Use <Icon name="plus" /> everywhere instead of an
 * inline <svg> or a text glyph (✕ ✓ + ← → ▾ ⋮). The first group is the nav and menu icons (lib/nav.ts), the second the actions.
 * Icons are decorative (aria-hidden): the button around one carries the label (IconButton requires it).
 */
export const ICON_PATHS = {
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
  // Actions and arrows (the glyphs ✕ ✓ + ← → ▾ ⋮ used as icons are these).
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  check: "M5 12.5l4.5 4.5L19 7",
  chevronLeft: "M15 6l-6 6 6 6",
  chevronRight: "M9 6l6 6-6 6",
  chevronDown: "M6 9l6 6 6-6",
  chevronUp: "M6 15l6-6 6 6",
  arrowUp: "M12 19V5M5 12l7-7 7 7",
  arrowDown: "M12 5v14M5 12l7 7 7-7",
  arrowLeft: "M19 12H5M12 5l-7 7 7 7",
  arrowRight: "M5 12h14M12 5l7 7-7 7",
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  search: "M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4",
  link: "M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  copy: "M9 9h11v11H9zM5 15V4h11",
  download: "M12 4v12M6 11l6 6 6-6M4 20h16",
  upload: "M12 17V5M6 10l6-6 6 6M4 20h16",
  grip: "M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01",
  info: "M12 21a9 9 0 100-18 9 9 0 000 18zM12 11v5M12 8h.01",
  warning: "M12 4l9 16H3zM12 10v4M12 17h.01",
  mail: "M3 6h18v13H3zM3 7l9 7 9-7",
  phone: "M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A15 15 0 013 6a2 2 0 012-2z",
  pin: "M12 21s-7-6.2-7-11a7 7 0 0114 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z",
  lock: "M5 11h14v10H5zM8 11V7a4 4 0 018 0v4",
  list: "M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01",
  grid: "M3 5h18v14H3zM3 10h18M3 15h18M9 5v14M15 5v14",
  print: "M6 9V3h12v6M6 18H4a1 1 0 01-1-1v-6a2 2 0 012-2h14a2 2 0 012 2v6a1 1 0 01-1 1h-2M6 14h12v7H6z",
  image: "M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M9 10a1.5 1.5 0 100-3 1.5 1.5 0 000 3z",
  mic: "M12 3a3 3 0 00-3 3v5a3 3 0 006 0V6a3 3 0 00-3-3zM5 11a7 7 0 0014 0M12 18v3",
  play: "M7 4l13 8-13 8z",
  pause: "M8 5v14M16 5v14",
  stop: "M6 6h12v12H6z",
  star: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
  bold: "M6 4h7a3.5 3.5 0 010 7H6zM6 11h8a3.5 3.5 0 010 7H6z",
  italic: "M10 4h8M6 20h8M15 4L9 20",
  underline: "M7 4v7a5 5 0 0010 0V4M5 20h14",
  numberedList: "M10 6h10M10 12h10M10 18h10M4 5l1.5-1V9M3.5 14.5c0-1 2.5-1 2.5 0S3.5 16 3.5 17.5H6",
  clearFormat: "M5 5h14M12 5l-3 14M15 19H9M4 20L20 4",
} as const;

export type IconName = keyof typeof ICON_PATHS;

/** An icon from raw path data (the nav passes the path it was given). Prefer <Icon name>. */
export function PathIcon({ d, size = 18, weight = 2, className, ...rest }: { d: string; size?: number; weight?: number } & Omit<SVGProps<SVGSVGElement>, "width" | "height" | "d">) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className} {...rest}>
      <path d={d} />
    </svg>
  );
}

export function Icon({ name, ...rest }: { name: IconName; size?: number; weight?: number } & Omit<SVGProps<SVGSVGElement>, "name" | "width" | "height">) {
  return <PathIcon d={ICON_PATHS[name]} {...rest} />;
}
