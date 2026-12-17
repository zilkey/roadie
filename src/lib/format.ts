/**
 * One place for how Roadie writes dates and money. Everything is en-US and deterministic.
 *
 * A date-only string ("2026-12-30") is a calendar day, not an instant: it is read as noon UTC and written in UTC, so it
 * never shifts a day whatever the machine's timezone. Anything else (an ISO instant, a Date, epoch ms) is an instant and
 * is written in `zone` when one is given, else in the machine's zone.
 */

export interface DateOpts {
  /** "Sat" / "Saturday". */
  weekday?: "short" | "long";
  /** Default "short" (Dec); "long" is December. */
  month?: "short" | "long";
  /** true: always 2026; "2-digit": 26; false: never. Default ("auto"): the year only when it is not this year or next ("Apr 4" now, "Apr 4, 2031" for a far date). */
  year?: boolean | "2-digit" | "auto";
  /** "Today", for the auto year: tests pass one so nothing depends on the clock. Default: now. */
  today?: string | number | Date;
  /** Add the time of day ("7:15 PM"): instants only. */
  time?: boolean;
  /** IANA zone to read an instant in (the artist's). Date-only strings ignore it. */
  zone?: string;
}

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** A "YYYY-MM-DD" string. */
export const isDay = (s: unknown): s is string => typeof s === "string" && DAY_ONLY.test(s);

function toDate(d: string | number | Date): Date {
  return isDay(d) ? new Date(`${d}T12:00:00Z`) : d instanceof Date ? d : new Date(d);
}

const yearIn = (t: Date, zone?: string) => Number(new Intl.DateTimeFormat("en-US", { year: "numeric", ...(zone ? { timeZone: zone } : {}) }).format(t));
/** True when `t` falls in neither the current year nor the next: those are the dates that need their year said. */
export function isFarYear(t: Date, zone?: string, today?: string | number | Date): boolean {
  const now = today === undefined ? new Date() : toDate(today);
  const cy = yearIn(now, isDay(today) ? "UTC" : zone), y = yearIn(t, zone);
  return y < cy || y > cy + 1;
}

/** "Dec 30", "Wed, Dec 30, 2026", "Dec 30, 9:00 AM". Empty for an empty or invalid input. */
export function date(d: string | number | Date | null | undefined, opts: DateOpts = {}): string {
  if (d === null || d === undefined || d === "") return "";
  const t = toDate(d);
  if (Number.isNaN(t.getTime())) return "";
  const o: Intl.DateTimeFormatOptions = { month: opts.month ?? "short", day: "numeric" };
  if (opts.weekday) o.weekday = opts.weekday;
  const showYear = opts.year === undefined || opts.year === "auto" ? isFarYear(t, isDay(d) ? "UTC" : opts.zone, opts.today) : opts.year;
  if (showYear) o.year = showYear === "2-digit" ? "2-digit" : "numeric";
  if (opts.time && !isDay(d)) { o.hour = "numeric"; o.minute = "2-digit"; }
  if (isDay(d)) o.timeZone = "UTC";
  else if (opts.zone) o.timeZone = opts.zone;
  return opts.time && !isDay(d) ? t.toLocaleString("en-US", o) : t.toLocaleDateString("en-US", o);
}

/** "Sat, Dec 5": the short date with its weekday. */
export const longDate = (d: string | number | Date | null | undefined, opts: DateOpts = {}) => date(d, { weekday: "short", ...opts });
/** "Sat, Dec 5, 2026". */
export const longDateYear = (d: string | number | Date | null | undefined, opts: DateOpts = {}) => date(d, { weekday: "short", year: true, ...opts });
/** "Dec 5, 2026". */
export const dateYear = (d: string | number | Date | null | undefined, opts: DateOpts = {}) => date(d, { year: true, ...opts });

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const parts = (d: string) => { const [y, m, day] = d.split("-").map(Number); return { y, m: MONTHS[m - 1], d: day }; };

/**
 * "Mar 9–14, 2027", "Mar 30 – Apr 2, 2027", "Dec 30, 2026 – Jan 2, 2027"; one end only: "From Mar 9, 2027" / "Until Mar 14, 2027";
 * neither: "No dates yet".
 */
export function dateRange(start?: string, end?: string): string {
  if (!start && !end) return "No dates yet";
  const one = (d: string) => { const p = parts(d); return `${p.m} ${p.d}, ${p.y}`; };
  if (!end) return `From ${one(start!)}`;
  if (!start) return `Until ${one(end)}`;
  if (start === end) return one(start);
  const a = parts(start), b = parts(end);
  if (a.y !== b.y) return `${one(start)} – ${one(end)}`;
  if (a.m !== b.m) return `${a.m} ${a.d} – ${b.m} ${b.d}, ${b.y}`;
  return `${a.m} ${a.d}–${b.d}, ${b.y}`;
}

/** "Dec 2026" for "2026-12" (a month key). `long`: "December 2026"; `noYear`: "Dec". */
export function monthLabel(ym: string, o: { long?: boolean; noYear?: boolean } = {}): string {
  return new Date(`${ym.slice(0, 7)}-01T12:00:00Z`).toLocaleDateString("en-US", { month: o.long ? "long" : "short", ...(o.noYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}

export interface MoneyOpts {
  /** "always": $12.00 (default). "auto": $12 when whole, else $12.50. "never": rounded to whole dollars. */
  cents?: "always" | "auto" | "never";
  /** Thousands separators ($1,234). Default true. */
  group?: boolean;
  /** Write nothing for zero. */
  blankZero?: boolean;
  /** "−" style: a real minus sign instead of "-". */
  minus?: string;
}

/** Integer cents as dollars: "$1,234.50", "-$12.00". */
export function money(cents: number, opts: MoneyOpts = {}): string {
  const { cents: mode = "always", group = true, blankZero = false, minus = "-" } = opts;
  if (blankZero && !cents) return "";
  const neg = cents < 0;
  let abs = Math.abs(cents);
  if (mode === "never") abs = Math.round(abs / 100) * 100;
  const whole = Math.floor(abs / 100), c = abs % 100;
  const w = group ? whole.toLocaleString("en-US") : String(whole);
  const tail = mode === "never" || (mode === "auto" && c === 0) ? "" : `.${String(c).padStart(2, "0")}`;
  return `${neg ? minus : ""}$${w}${tail}`;
}

/** A length of time split for display: under 2 hours in whole minutes ("45", "min"); otherwise hours to the nearest half ("3.5", "hours"), whole and grouped from 100 hours. `value` is the number in that unit, for counters that animate it. */
export function durationParts(sec: number): { value: number; text: string; unit: string } {
  const s = Math.max(0, sec || 0);
  if (s < 2 * 3600) {
    const m = Math.round(s / 60);
    return { value: m, text: String(m), unit: "min" };
  }
  const h = s / 3600;
  const v = h >= 100 ? Math.round(h) : Math.round(h * 2) / 2;
  return { value: v, text: hoursText(v), unit: v === 1 ? "hour" : "hours" };
}
/** A number of hours as text in the duration style: "3.5", "312", "1,204". */
export function hoursText(h: number): string {
  return h >= 100 ? Math.round(h).toLocaleString("en-US") : String(Math.round(h * 2) / 2);
}
/** "45 min", "3.5 hours", "312 hours". */
export function duration(sec: number): string {
  const p = durationParts(sec);
  return `${p.text} ${p.unit}`;
}

/** "1 venue", "2 venues": the count with its noun in the right number. `many` for the odd plurals ("person", "people"). */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
