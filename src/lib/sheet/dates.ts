/**
 * A date typed into a sheet cell, read in the artist's time zone: the relative forms here (`today`, `tomorrow`, `yesterday`,
 * a weekday like `fri`, `+3d`, `+1w`, `+2m`, `in 2 weeks`), everything else (`Dec 2`, `12/2`, `2026-12-02`) by parseDateText,
 * the venue calendars' parser. Returns YYYY-MM-DD, null for an empty cell (clear), undefined when it can't be read.
 */
import { parseDateText, todayIn } from "@/lib/dates";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** `date` (YYYY-MM-DD) moved by days, weeks or months; a month past its last day lands on the last day (Jan 31 + 1m = Feb 28). */
export function addToDate(date: string, n: number, unit: "d" | "w" | "m"): string {
  const [y, m, d] = date.split("-").map(Number);
  if (unit === "m") {
    const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
    return iso(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))));
  }
  return iso(new Date(Date.UTC(y, m - 1, d + n * (unit === "w" ? 7 : 1))));
}

const UNIT: Record<string, "d" | "w" | "m"> = { d: "d", day: "d", days: "d", w: "w", wk: "w", wks: "w", week: "w", weeks: "w", m: "m", mo: "m", month: "m", months: "m" };

export function parseCellDate(text: string, opts: { zone: string; now?: Date }): string | null | undefined {
  const s = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!s) return null;
  const today = todayIn(opts.zone, opts.now);
  if (s === "today" || s === "tod") return today;
  if (s === "tomorrow" || s === "tmrw" || s === "tom") return addToDate(today, 1, "d");
  if (s === "yesterday") return addToDate(today, -1, "d");
  // "+3d", "-1w", "+2 weeks", "in 2 weeks", "in a week"
  const rel = /^(?:([+-])\s*|in\s+)(\d+|an?)\s*([a-z]+)$/.exec(s);
  if (rel && UNIT[rel[3]]) {
    const n = /^an?$/.test(rel[2]) ? 1 : Number(rel[2]);
    return addToDate(today, rel[1] === "-" ? -n : n, UNIT[rel[3]]);
  }
  // A weekday alone ("fri", "next friday"): the next one after today, so "fri" on a Friday is a week out.
  const wd = /^(?:next\s+)?(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?$/.exec(s);
  if (wd) {
    const [y, m, d] = today.split("-").map(Number);
    const now = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return addToDate(today, ((DAYS.indexOf(wd[1]) - now + 7) % 7) || 7, "d");
  }
  return parseDateText(text, { tz: opts.zone, now: opts.now })?.date;
}
