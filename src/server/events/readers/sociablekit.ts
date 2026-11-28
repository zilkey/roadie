/**
 * SociableKit's "Facebook page events" widget (Wibby, Mainstage): a page that embeds it loads its events from a public feed,
 * https://data.accentapi.com/feed/<feedId>.json, whose events[] mirror the Facebook page's events. The feed id is in the embed
 * (`<div class="sk-ww-facebook-page-events" data-embed-id="25605810">`). An event on several dates repeats with the same
 * event_id: one row per event and date. Facebook has no bill field, so the title carries it ("title" bill).
 */
import { todayIn } from "../dates";
import type { RawEvent, Reader } from "../types";

interface SkEvent {
  event_id?: string;
  name?: string;
  start_date_raw?: string;
  /** "5:00 pm" in the event's zone. */
  start_time?: string;
  event_start_utc?: string;
  event_status?: string;
  description?: string;
  html_link?: string;
  image?: string;
  ticket_uri?: string;
}

const strip = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();

export const readSociableKit: Reader<"sociablekit"> = async (cal, ctx) => {
  const feed = await ctx.net.json<{ events?: SkEvent[] }>(`https://data.accentapi.com/feed/${cal.feedId}.json`);
  const today = todayIn(ctx.tz, ctx.now);
  const events: RawEvent[] = [];
  const seen = new Set<string>();
  for (const e of Array.isArray(feed?.events) ? feed.events : []) {
    const date = e.start_date_raw;
    if (!e.name || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) continue;
    const key = `${e.event_id ?? e.name}|${date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    events.push({
      sourceId: key, title: strip(e.name), date,
      ...(e.start_time ? { timeText: e.start_time } : {}),
      imageUrl: e.image || undefined, ticketUrl: e.ticket_uri || e.html_link || undefined,
      description: e.description ? strip(e.description).slice(0, 2000) : undefined,
      status: /cancel/i.test(e.event_status ?? "") ? "cancelled" : "onsale",
    });
  }
  return { events, bill: "title" };
};
