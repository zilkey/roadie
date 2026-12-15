/**
 * The campaign sheet's columns (docs/designs/campaign-sheet section 5): for each key, its header, width, what it sorts and filters
 * by, its text (the cell, the cell bar, ⌘C), how it's edited if you can type into it, and where ⌘Enter or a click on its text
 * goes. Name is always first; the rest come from the campaign's `sheetColumns`, or the sheet default.
 */
import { sheetColumn, type SheetColumn } from "@/schema/campaigns";
import { STATUSES, STATUS_LABEL, fmtDate, isActive, sortedDates } from "@/lib/booking";
import { dateInZone } from "@/lib/timezone";
import { gmailDraftLink } from "@/lib/email-compose";
import { siteHref } from "@/lib/campaignTable";
import { SHOW_RESPONSES, SHOW_RESPONSE_LABEL, type ShowResponse } from "@/schema/venueEvents";
import { fmtPhone } from "@/lib/venues";
import type { SortKind, SortValue } from "@/lib/sheet/sort";
import type { SheetRow } from "./rows";

export type SheetKey = "name" | SheetColumn;
export type Edit =
  | { kind: "text"; value(r: SheetRow): string }
  | { kind: "pick"; value(r: SheetRow): string; options: readonly (readonly [string, string])[] }
  | { kind: "date"; value(r: SheetRow): string }
  | { kind: "dates"; value(r: SheetRow): string[] };
/** A cell's link: a page in the app, a site or mail link outside it, or the Write follow-up dialog. */
export type CellLink = { href: string; external?: boolean } | { followUp: { threadId?: string } };

export interface SheetCol {
  key: SheetKey; label: string; width: number;
  kind: SortKind;
  value(r: SheetRow): SortValue;
  text(r: SheetRow): string;
  /** Filterable columns: a row's values (none = blank) and how a value reads in the menu and its chip. */
  filter?: { values(r: SheetRow): string[]; label(v: string): string; order?(v: string): number };
  edit?: Edit;
  link?(r: SheetRow): CellLink | null;
  /** Where a fact you can't type into is changed, for the cell bar. */
  editedOn?(r: SheetRow): { label: string; href: string } | null;
}

export interface ColumnCtx {
  configs: readonly { id: string; name: string }[];
  venueTypes: readonly { id: string; label: string }[];
  zone: string;
}

/** Unset: the sheet shows these after Name. Promoter is offered but not shown: the sheet is grouped by promoter. */
export const DEFAULT_SHEET_COLUMNS: readonly SheetColumn[] = ["status", "lineup", "nextStep", "due", "initial", "subject", "followUp", "reply", "city", "email"];

/** A campaign's sheet columns: its own list, or the default. Unknown keys are dropped, and each key shows once. */
export const sheetColumns = (c?: { sheetColumns?: readonly string[] } | null): SheetColumn[] =>
  [...new Set((c?.sheetColumns ?? DEFAULT_SHEET_COLUMNS).filter((k): k is SheetColumn => (sheetColumn.options as readonly string[]).includes(k)))];

const pitchHref = (r: SheetRow) => `/booking/pitches/${r.id}`;
const placeHref = (r: SheetRow) => r.kind === "promoter" ? `/booking/promoters/${r.placeId}` : r.kind === "edition" ? `/booking/editions/${r.placeId}` : `/booking/venues/${r.placeId}`;
const placeWord = (r: SheetRow) => (r.kind === "promoter" ? "the promoter page" : r.kind === "edition" ? "the festival year page" : "the venue page");
const onPlace = (r: SheetRow) => ({ label: `Changed on ${placeWord(r)}`, href: placeHref(r) });
const thread = (id?: string) => (id ? { href: `/booking/email/${id}` } : null);
const host = (w?: string) => { const h = siteHref(w); try { return h ? new URL(h).hostname.replace(/^www\./, "") : ""; } catch { return ""; } };
/** A link as a cell shows it: the host and path, no scheme, "www." or trailing slash. */
const linkText = (u?: string) => { const h = siteHref(u); try { if (!h) return ""; const x = new URL(h); return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/\/$/, "")}`; } catch { return ""; } };
/** A date cell: just the date, with " (est.)" only when it's an estimate (our own target dates show plain). */
const sure = (d?: { date: string; sure: string }) => (d ? `${fmtDate(d.date)}${d.sure === "estimated" ? " (est.)" : ""}` : "");

/** The Initial email cell when there's no thread: what it says instead (Write it, Draft / Scheduled in Gmail, Not in Roadie). */
function initialWord(r: SheetRow): string {
  const d = r.pitch.gmailDrafts?.[0], s = r.pitch.status;
  if (d) return d.scheduled ? "Scheduled in Gmail" : "Draft in Gmail";
  if (s === "toPitch" || s === "idea") return "Write it";
  return isActive(s) ? "Not in Roadie" : "";
}

export type FollowUpState = "Due" | "Quiet" | "Draft in Gmail" | "Scheduled in Gmail" | "Sent" | "Replied";
const FOLLOW_RANK: Record<FollowUpState, number> = { Due: 0, Quiet: 1, "Draft in Gmail": 2, "Scheduled in Gmail": 3, Sent: 4, Replied: 5 };

/** The Follow-up cell: one state and its date (Due: the step's date; Quiet: how many days). */
export function followUpOf(r: SheetRow): { state: FollowUpState; date?: string; days?: number; threadId?: string; newThread?: boolean; more?: number } | null {
  const c = r.cells, f = c.followUp, d = r.pitch.gmailDrafts?.[0];
  if (c.initial && d) return { state: d.scheduled ? "Scheduled in Gmail" : "Draft in Gmail" };
  if (!f) return null;
  if (f.kind === "sent") return { state: "Sent", date: f.date, threadId: f.threadId, newThread: f.newThread, more: f.more };
  if (f.kind === "replied") return { state: "Replied", date: f.date, threadId: f.threadId };
  return f.due ? { state: "Due", date: r.pitch.nextStep?.due, threadId: f.threadId } : { state: "Quiet", days: f.days, threadId: f.threadId };
}
export const followUpText = (f: ReturnType<typeof followUpOf>) => !f ? "" : f.date ? `${f.state} ${fmtDate(f.date)}` : f.state === "Quiet" && f.days !== undefined ? `Quiet ${f.days} days` : f.state;

const responseLabel = (r?: string) => (r ? SHOW_RESPONSE_LABEL[r as ShowResponse] ?? r : "No response");
/** The Responses cell: each show on the pitch and what its team said, "Anna Shoemaker: On the list; Rio Romeo: No response". */
export const responsesText = (r: SheetRow) => r.shows.map((s) => `${s.name}: ${responseLabel(s.response)}`).join("; ");
/** Sorts by the best answer any of the pitch's shows got (On the list first), then rows with shows but no answer. */
const responseRank = (r: SheetRow) => {
  const ranks = r.shows.map((s) => (s.response ? SHOW_RESPONSES.indexOf(s.response as ShowResponse) : SHOW_RESPONSES.length));
  return ranks.length ? Math.min(...ranks) : null;
};

/** The registry, one entry per key. */
export function columnDefs(ctx: ColumnCtx): Record<SheetKey, SheetCol> {
  const config = (id?: string | null) => ctx.configs.find((c) => c.id === id)?.name ?? "";
  const vtype = (id?: string) => (id ? ctx.venueTypes.find((t) => t.id === id)?.label ?? id : "");
  const dates = (r: SheetRow) => sortedDates(r.pitch.dates);
  const lastContact = (r: SheetRow) => { const ms = r.pitch.lastContactAt?.toMillis?.(); return ms ? dateInZone(ctx.zone, new Date(ms)) : ""; };
  const edition = (r: SheetRow) => (r.kind === "edition" ? { href: placeHref(r) } : null);
  const editionOnly = (r: SheetRow) => (r.kind === "edition" ? onPlace(r) : { label: "Festival years only", href: placeHref(r) });
  const contactOn = (r: SheetRow) => ({ label: `Contacts are changed on ${placeWord(r)}`, href: placeHref(r) });
  const fromEmail = (r: SheetRow) => ({ label: "Comes from the emails on this pitch", href: pitchHref(r) });
  const plain = (text: (r: SheetRow) => string) => ({ kind: "text" as const, value: (r: SheetRow) => text(r) || null, text });
  const defs: Record<SheetKey, SheetCol> = {
    name: { key: "name", label: "Name", width: 240, ...plain((r) => r.name), link: (r) => ({ href: pitchHref(r) }), editedOn: onPlace },
    type: { key: "type", label: "Type", width: 96, ...plain((r) => r.type), filter: { values: (r) => [r.type], label: (v) => v }, editedOn: onPlace },
    city: { key: "city", label: "City", width: 130, kind: "text", value: (r) => r.cities[0] ?? null, text: (r) => r.cities.join(", "), filter: { values: (r) => r.cities, label: (v) => v }, editedOn: onPlace },
    state: { key: "state", label: "State", width: 70, kind: "text", value: (r) => r.states[0] ?? null, text: (r) => r.states.join(", "), filter: { values: (r) => r.states, label: (v) => v }, editedOn: onPlace },
    venueType: { key: "venueType", label: "Venue type", width: 130, ...plain((r) => vtype(r.venueType)), filter: { values: (r) => (r.venueType ? [vtype(r.venueType)] : []), label: (v) => v }, editedOn: onPlace },
    promoter: { key: "promoter", label: "Promoter", width: 170, ...plain((r) => r.promoter?.name ?? ""), link: (r) => (r.promoter ? { href: `/booking/promoters/${r.promoter.id}` } : null), editedOn: onPlace },
    website: { key: "website", label: "Website", width: 160, ...plain((r) => host(r.website)), filter: { values: (r) => { const h = host(r.website); return h ? [h] : []; }, label: (v) => v },
      link: (r) => { const h = siteHref(r.website); return h ? { href: h, external: true } : null; }, editedOn: onPlace },
    status: { key: "status", label: "Status", width: 124, kind: "value", value: (r) => STATUSES.indexOf(r.pitch.status as never), text: (r) => STATUS_LABEL[r.pitch.status as keyof typeof STATUS_LABEL] ?? r.pitch.status,
      filter: { values: (r) => [r.pitch.status], label: (v) => STATUS_LABEL[v as keyof typeof STATUS_LABEL] ?? v, order: (v) => STATUSES.indexOf(v as never) },
      edit: { kind: "pick", value: (r) => r.pitch.status, options: STATUSES.map((s) => [s, STATUS_LABEL[s]] as const) } },
    lineup: { key: "lineup", label: "Lineup", width: 140, ...plain((r) => config(r.pitch.pitchedAs)),
      edit: { kind: "pick", value: (r) => r.pitch.pitchedAs ?? "", options: [["", "Not sure yet"], ...ctx.configs.map((c) => [c.id, c.name] as const)] } },
    nextStep: { key: "nextStep", label: "Next step", width: 220, ...plain((r) => r.pitch.nextStep?.text ?? ""), edit: { kind: "text", value: (r) => r.pitch.nextStep?.text ?? "" } },
    due: { key: "due", label: "Due", width: 96, kind: "value", value: (r) => r.pitch.nextStep?.due ?? null, text: (r) => fmtDate(r.pitch.nextStep?.due), edit: { kind: "date", value: (r) => r.pitch.nextStep?.due ?? "" } },
    pitchDates: { key: "pitchDates", label: "Possible dates", width: 160, kind: "value", value: (r) => dates(r)[0] ?? null, text: (r) => dates(r).map(fmtDate).join(", "), edit: { kind: "dates", value: dates } },
    notes: { key: "notes", label: "Notes", width: 220, ...plain((r) => r.pitch.notes ?? ""), edit: { kind: "text", value: (r) => r.pitch.notes ?? "" } },
    initial: { key: "initial", label: "Initial email", width: 130, kind: "text",
      value: (r) => (r.cells.initial ? [0, r.cells.initial.date] : initialWord(r) ? [1, initialWord(r)] : null),
      text: (r) => (r.cells.initial ? fmtDate(r.cells.initial.date) : initialWord(r)),
      link: (r) => {
        if (r.cells.initial) return thread(r.cells.initial.threadId);
        const d = r.pitch.gmailDrafts?.[0];
        if (d) return { href: gmailDraftLink(d), external: true };
        return initialWord(r) === "Write it" ? { href: `/booking/email/new?pitch=${r.id}` } : null;
      }, editedOn: fromEmail },
    subject: { key: "subject", label: "Subject", width: 220, ...plain((r) => (r.cells.initial ? r.cells.initial.subject || "(no subject)" : "")), link: (r) => thread(r.cells.initial?.threadId), editedOn: fromEmail },
    followUp: { key: "followUp", label: "Follow-up", width: 140, kind: "value",
      value: (r) => { const f = followUpOf(r); return f ? [FOLLOW_RANK[f.state], f.date ?? (f.days !== undefined ? String(-f.days) : null)] : null; },
      text: (r) => followUpText(followUpOf(r)),
      link: (r) => {
        const f = followUpOf(r);
        if (!f) return null;
        if (f.state === "Due" || f.state === "Quiet") return { followUp: { threadId: f.threadId } };
        const d = r.pitch.gmailDrafts?.[0];
        if (d && (f.state === "Draft in Gmail" || f.state === "Scheduled in Gmail")) return { href: gmailDraftLink(d), external: true };
        return thread(f.threadId);
      }, editedOn: fromEmail },
    reply: { key: "reply", label: "Reply", width: 76, ...plain((r) => (r.cells.newReply ? "New" : "")),
      link: (r) => (r.cells.newReply ? thread(r.cells.followUp?.kind === "replied" ? r.cells.followUp.threadId : r.cells.threads[r.cells.threads.length - 1]) : null), editedOn: fromEmail },
    responses: { key: "responses", label: "Responses", width: 260, kind: "value", value: responseRank, text: responsesText,
      filter: { values: (r) => [...new Set(r.shows.map((s) => s.response ?? "none"))], label: (v) => responseLabel(v === "none" ? undefined : v),
        order: (v) => (v === "none" ? SHOW_RESPONSES.length : SHOW_RESPONSES.indexOf(v as ShowResponse)) },
      link: (r) => (r.kind === "venue" && r.shows.length ? { href: `${placeHref(r)}?tab=events` } : null),
      editedOn: (r) => ({ label: "Set under each show's note on the venue's Events tab", href: `${placeHref(r)}?tab=events` }) },
    lastContact: { key: "lastContact", label: "Last contact", width: 110, kind: "value", value: (r) => lastContact(r) || null, text: (r) => fmtDate(lastContact(r)),
      editedOn: (r) => ({ label: "Set when you log a call or email on the pitch", href: pitchHref(r) }) },
    appOpens: { key: "appOpens", label: "Applications open", width: 130, kind: "value", value: (r) => r.appOpens?.date ?? null, text: (r) => sure(r.appOpens), link: edition, editedOn: editionOnly },
    applyBy: { key: "applyBy", label: "Apply by", width: 110, kind: "value", value: (r) => r.deadline?.date ?? null, text: (r) => sure(r.deadline), link: edition, editedOn: editionOnly },
    dates: { key: "dates", label: "Festival dates", width: 130, kind: "value", value: (r) => r.startDate ?? null,
      text: (r) => (r.startDate ? `${fmtDate(r.startDate)}${r.endDate && r.endDate !== r.startDate ? `–${fmtDate(r.endDate)}` : ""}` : ""), link: edition, editedOn: editionOnly },
    email: { key: "email", label: "Email", width: 200, ...plain((r) => r.email ?? ""), link: (r) => (r.email ? { href: `mailto:${r.email}`, external: true } : null), editedOn: contactOn },
    phone: { key: "phone", label: "Phone", width: 130, kind: "text", value: (r) => r.phone ?? null, text: (r) => (r.phone ? fmtPhone(r.phone) : ""),
      link: (r) => (r.phone ? { href: `tel:${r.phone}`, external: true } : null),
      editedOn: (r) => ({ label: `A contact's phone is changed on the contact${r.kind === "venue" ? "; the room's own line on the venue page" : ""}`, href: placeHref(r) }) },
    form: { key: "form", label: "Submission form", width: 180, ...plain((r) => linkText(r.form)), link: (r) => { const h = siteHref(r.form); return h ? { href: h, external: true } : null; },
      editedOn: (r) => (r.kind === "promoter" ? { label: "Venues and festival years only", href: placeHref(r) } : onPlace(r)) },
    weKnow: { key: "weKnow", label: "We know", width: 90, ...plain((r) => (r.weKnow ? "Yes" : "")), editedOn: onPlace },
  };
  return defs;
}

/** The sheet's columns on screen: Name, then the chosen ones in order. */
export const visibleColumns = (defs: Record<SheetKey, SheetCol>, keys: readonly SheetColumn[]): SheetCol[] => [defs.name, ...keys.map((k) => defs[k])];

/** Move one column left (-1) or right (+1) in the list. */
export function moveSheetColumn(cols: readonly SheetColumn[], k: SheetColumn, by: -1 | 1): SheetColumn[] {
  const i = cols.indexOf(k), j = i + by;
  if (i < 0 || j < 0 || j >= cols.length) return [...cols];
  const out = [...cols];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** The columns a sheet can filter (the menus' value lists), and Status's default: the open statuses. */
export const FILTER_KEYS = ["status", "type", "city", "state", "venueType", "website", "responses"] as const;
export const OPEN_STATUSES = ["idea", "toPitch", "pitched", "talking"];
