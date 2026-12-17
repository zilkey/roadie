/**
 * A record's status: one shape (a rounded badge with a dot) and one colour per meaning, the only place status colours
 * appear. Filters you toggle are chips, not badges.
 */
export type StatusTone = "good" | "maybe" | "active" | "bad" | "off" | "owed" | "neutral";

/** Each status word and its colour. Anything not listed is neutral. */
export const STATUS_TONE: Record<string, StatusTone> = {
  confirmed: "good", booked: "good", paid: "good", received: "good", released: "good", done: "good", published: "good",
  played: "neutral", current: "neutral",
  hold: "maybe", possible: "maybe", toPitch: "maybe", draft: "maybe", unfinished: "maybe", longDrive: "maybe", conflict: "maybe", deadline: "maybe",
  pitched: "active", followUp: "active", talking: "active", scheduled: "active", open: "active", nextStep: "active",
  canceled: "bad", cancelled: "bad", declined: "bad",
  dropped: "off", archived: "off", closed: "off",
  owed: "owed", unpaid: "owed", overdue: "owed",
};

/** The three CSS tokens behind each tone (globals.css): soft fill, darker text, dot. Calendar, pills and tables read the same ones. */
export const STATUS_TONES: StatusTone[] = ["good", "maybe", "active", "bad", "off", "owed", "neutral"];
export const statusVars = (tone: StatusTone) => ({ bg: `var(--status-${tone}-bg)`, fg: `var(--status-${tone}-fg)`, dot: `var(--status-${tone}-dot)` });

const LABEL: Record<string, string> = { hold: "Hold", toPitch: "To pitch", followUp: "Follow up" };
export const statusLabel = (status: string) => LABEL[status] ?? (status ? status[0]!.toUpperCase() + status.slice(1) : "");

export function StatusBadge({ status, label, tone, testid, size, children }: { status: string; label?: React.ReactNode; tone?: StatusTone; testid?: string; /** "sm" for a badge sitting in text or a cell (tables, grids and cards get it without asking); the page header keeps the full size. */ size?: "sm"; children?: React.ReactNode }) {
  const t = tone ?? STATUS_TONE[status] ?? "neutral";
  return <span className={`badge ${t}${size === "sm" ? " sm" : ""}`} data-status={status} data-testid={testid}>{label ?? statusLabel(status)}{children}</span>;
}
