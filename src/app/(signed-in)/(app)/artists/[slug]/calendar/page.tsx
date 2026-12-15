"use client";
import { Suspense, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PageTitle } from "@/components/ui";
import { Tabs } from "@/components/booking/common";
import { todayStr } from "@/lib/booking";
import { ADMIN_KEYS, itemsByDay, keyOf, monthGrid, presetKeys, presetOf, type CalendarKey, type CalendarPreset } from "@/lib/calendar";
import { useCalendarItems } from "@/lib/calendarData";
import { useToursPref, useTourLayers } from "@/components/calendar/useToursLayer";
import { TourPanel } from "@/components/calendar/TourPanel";
import { onTour } from "@/lib/calendarTours";
import { useTourDayRedirect } from "@/components/tours/useTourDayRedirect";
import { MonthGrid } from "@/components/calendar/MonthGrid";
import { DayPanel } from "@/components/calendar/DayPanel";
import { ComingUp } from "@/components/calendar/ComingUp";
import { FinishSetupCard } from "@/components/welcome/FinishSetupCard";
import { Legend } from "@/components/calendar/Legend";
import { ReviewBanner } from "@/components/review/ReviewBanner";
import s from "@/components/calendar/calendar.module.css";
import { useZone } from "@/lib/artist";

const PRESETS: [CalendarPreset, string][] = [["all", "All"], ["confirmed", "Confirmed"], ["possible", "Possible"]];
/** This browser's hidden legend keys (the off list, so a kind added later starts on). */
const HIDDEN = "roadie.calendar.hidden";

/** Which legend keys are on, remembered per browser. */
function useCalendarKeys() {
  const [hidden, setHidden] = useState<Set<CalendarKey>>(new Set());
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(HIDDEN) ?? "[]");
      if (Array.isArray(raw)) setHidden(new Set(raw.filter((k): k is CalendarKey => (ADMIN_KEYS as string[]).includes(k))));
    } catch { /* no storage: everything shows */ }
  }, []);
  const save = (next: Set<CalendarKey>) => {
    setHidden(next);
    try { localStorage.setItem(HIDDEN, JSON.stringify([...next])); } catch { /* not remembered */ }
  };
  const on = useMemo(() => new Set(ADMIN_KEYS.filter((k) => !hidden.has(k))), [hidden]);
  return {
    on,
    toggle: (k: CalendarKey, v: boolean) => { const next = new Set(hidden); if (v) next.delete(k); else next.add(k); save(next); },
    /** A quick pick sets the keys this person sees; admin-only keys a member never sees are left as they were. */
    pick: (preset: CalendarPreset, admin: boolean) => {
      const want = new Set(presetKeys(preset, admin));
      const next = new Set(hidden);
      for (const k of presetKeys("all", admin)) { if (want.has(k)) next.delete(k); else next.add(k); }
      save(next);
    },
  };
}

/** Shifts "YYYY-MM" by n months, in UTC. */
function shiftMonth(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}
const monthTitle = (ym: string) => new Date(ym + "-01T00:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

export default function CalendarPage() {
  return <Suspense fallback={null}><Calendar /></Suspense>;
}

function Calendar() {
  const router = useRouter();
  const pathname = usePathname();
  const param = useSearchParams().get("m") ?? "";
  useTourDayRedirect();
  const zone = useZone();
  const today = todayStr(zone);
  const ym = /^\d{4}-(0[1-9]|1[0-2])$/.test(param) ? param : today.slice(0, 7);
  const { items, comingUp, admin } = useCalendarItems();
  const keys = useCalendarKeys();
  // The picked day belongs to the month it was picked in; a different month falls back to the default.
  const [pick, setPick] = useState<{ ym: string; date: string } | null>(null);
  const selected = pick && pick.ym === ym ? pick.date : today.startsWith(ym) ? today : `${ym}-01`;

  const pref = useToursPref();
  const grid = useMemo(() => monthGrid(ym), [ym]);
  const { layers: tourLayers, tours, feeds } = useTourLayers(grid, pref.on, admin);

  const allByDay = useMemo(() => itemsByDay(items), [items]);
  const shown = useMemo(() => items.filter((i) => keys.on.has(keyOf(i))), [items, keys.on]);
  const shownByDay = useMemo(() => itemsByDay(shown), [shown]);
  // This month's count per legend key: festival days count once per festival, everything else once per day.
  const counts = useMemo(() => {
    const seen = new Map<CalendarKey, Set<string>>();
    for (const i of items) {
      if (!i.date.startsWith(ym)) continue;
      const k = keyOf(i);
      if (!seen.has(k)) seen.set(k, new Set());
      seen.get(k)!.add(k === "festivalDay" ? i.sourceId : i.id);
    }
    return new Map([...seen].map(([k, v]) => [k, v.size]));
  }, [items, ym]);
  const go = (m: string) => router.push(`${pathname}?m=${m}`);
  const preset = presetOf(keys.on, admin);

  return (
    <div className="grid gap-5" data-testid="calendar-page">
      {feeds}
      <PageTitle title="Calendar" />
      {admin && <ReviewBanner />}
      {admin && <FinishSetupCard />}
      <div className={s.bar}>
        <Tabs<CalendarPreset | "custom"> testid="calendar-filter" value={preset ?? "custom"} onChange={(p) => p !== "custom" && keys.pick(p, admin)} options={PRESETS} />
        <div className={s.controls}>
          <button type="button" className={s.nav} aria-label="Previous month" onClick={() => go(shiftMonth(ym, -1))}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 6l-6 6 6 6" /></svg></button>
          <span className={s.month} data-testid="calendar-month" aria-live="polite">{monthTitle(ym)}</span>
          <button type="button" className={s.nav} aria-label="Next month" onClick={() => go(shiftMonth(ym, 1))}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg></button>
          <button type="button" className="btn ghost" style={{ minHeight: 44 }} onClick={() => go(today.slice(0, 7))}>Today</button>
        </div>
      </div>
      <div className={s.layout}>
        <div className={s.main}>
          <MonthGrid ym={ym} allByDay={allByDay} shownByDay={shownByDay} today={today} selected={selected} tours={tourLayers}
            onSelect={(d) => setPick({ ym, date: d })} />
          <ComingUp items={comingUp} today={today} />
        </div>
        <aside className={s.side}>
          <Legend admin={admin} on={keys.on} counts={counts} onToggle={keys.toggle} tours={pref.on} toursReady={pref.ready} onTours={pref.set} />
          {tourLayers.filter((l) => onTour(l, selected)).map((l) => <TourPanel key={l.id} layer={l} tour={tours.find((t) => t.id === l.id)!} />)}
          <DayPanel date={selected} allItems={allByDay.get(selected) ?? []} items={shownByDay.get(selected) ?? []} />
        </aside>
      </div>
    </div>
  );
}
