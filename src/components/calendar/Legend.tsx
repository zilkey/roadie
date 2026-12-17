import { ADMIN_KEYS, MEMBER_KEYS, type CalendarKey } from "@/lib/calendar";
import s from "./calendar.module.css";

const sw = (cls: string, style?: React.CSSProperties) => <i className={`${s.sw} ${cls}`} style={style} aria-hidden />;

const ROW: Record<CalendarKey, { label: string; swatch: React.ReactNode }> = {
  confirmed: { label: "Confirmed show", swatch: sw(s["k-show"]) },
  hold: { label: "Hold", swatch: sw(s["k-hold"]) },
  rehearsal: { label: "Rehearsal", swatch: sw(s["k-rehearsal"]) },
  pitchDate: { label: "Pitch date", swatch: sw(s["k-pitchDate"]) },
  nextStep: { label: "Next step", swatch: sw(s["k-nextStep"]) },
  deadline: { label: "Deadline / pitch by", swatch: sw(s["k-deadline"]) },
  opens: { label: "Application opens", swatch: sw(s["k-opens"]) },
  seriesStart: { label: "Series starts", swatch: sw(s["k-seriesStart"]) },
  festivalDay: { label: "Festival days", swatch: sw(s["k-festivalDay"], { background: "transparent", borderColor: "var(--status-neutral-dot)" }) },
};

/**
 * The calendar's key, one row per kind with a checkbox that shows or hides it. `counts` are this month's items per key.
 * Tours is the same per-person switch as before (userPrefs.calendarTours), off limits until it has been read. Conflict and Today are a key only.
 */
export function Legend({ admin, on, counts, onToggle, tours, toursReady = true, onTours }: {
  admin: boolean; on: ReadonlySet<CalendarKey>; counts: ReadonlyMap<CalendarKey, number>;
  onToggle(key: CalendarKey, on: boolean): void; tours: boolean; toursReady?: boolean; onTours(on: boolean): void;
}) {
  return (
    <section className={s.card} data-testid="calendar-legend" aria-label="Show on the calendar">
      <ul className={s.legend}>
        {(admin ? ADMIN_KEYS : MEMBER_KEYS).map((k) => (
          <li key={k}>
            <label className={s.lrow}>
              <input type="checkbox" checked={on.has(k)} onChange={(e) => onToggle(k, e.target.checked)} data-testid={`legend-${k}`} />
              {ROW[k].swatch}<span className={s.lname}>{ROW[k].label}</span>
              <span className={s.lcount} aria-label={`${counts.get(k) ?? 0} this month`}>{counts.get(k) || ""}</span>
            </label>
          </li>
        ))}
        <li>
          <label className={s.lrow}>
            <input type="checkbox" checked={tours} disabled={!toursReady} onChange={(e) => onTours(e.target.checked)} data-testid="calendar-tours-toggle" />
            {sw(s["k-tour"])}<span className={s.lname}>Tours</span>
          </label>
        </li>
      </ul>
      <div className={s.lkey}>
        <span>{sw("", { background: "var(--status-maybe-bg)", borderColor: "var(--status-maybe-dot)" })}Conflict</span>
        <span>{sw("", { background: "var(--accent)", borderRadius: 999 })}Today</span>
      </div>
    </section>
  );
}
