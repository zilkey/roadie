import { z } from "zod";

export const SCHEMA_VERSION = 1;

export const id = z.string().min(1);
/** Calendar date, YYYY-MM-DD */
export const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
/** Clock time, 24h HH:MM */
/** True for an IANA time zone name this runtime knows ("America/Denver"). */
export const isTimeZone = (tz: string) => { try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; } };
/** An IANA time zone name ("America/Denver"). */
export const timeZoneName = z.string().refine(isTimeZone, "Not a time zone");
export const timeStr = z.string().regex(/^\d{1,2}:\d{2}$/, "Use HH:MM (24h)");
/** Integer cents */
export const cents = z.number().int();
export const email = z.string().email().refine((s) => s === s.toLowerCase(), "Email must be lowercase");

/** A Firestore Timestamp (admin or client SDK) or Date. */
export type TimestampLike = { toDate(): Date; toMillis(): number };
export const ts = z.custom<TimestampLike | Date>(
  (v) => v instanceof Date || (!!v && typeof v === "object" && typeof (v as TimestampLike).toMillis === "function"),
  "Expected a timestamp",
);

/** "shortcut": the iOS Shortcut, through a shortcut token (src/server/shortcut.ts). */
export const via = z.enum(["app", "mcp", "import", "assistant", "shortcut"]);
export type Via = z.infer<typeof via>;

export const source = z.strictObject({ url: z.string().url(), checkedAt: z.string(), note: z.string().optional() });

export const region = z.enum(["boulder", "denver", "north", "south", "mountains", "southwest", "out"]);
/** Where money in came from (income.category). */
export const incomeCategory = z.enum(["guarantee", "door", "tips", "merch", "streaming", "digitalSales", "physical", "preorders", "crowdfunding", "sync", "grant", "gearSale", "other"]);
export type IncomeCategory = z.infer<typeof incomeCategory>;
/** What money out was for (expenses.category). */
export const expenseCategory = z.enum([
  "gear", "gas", "travel", "lodging", "food", "recording", "mixing", "mastering", "pressing", "artwork", "photo", "video", "space", "marketing", "fees", "other",
]);
export type ExpenseCategory = z.infer<typeof expenseCategory>;
/** How money moved (income.method, payouts.method): no accounts, just the way it was paid. */
export const paymentMethod = z.enum(["cash", "venmo", "check", "square", "card", "bank", "other"]);
export type PaymentMethod = z.infer<typeof paymentMethod>;
export const sound = z.strictObject({ provider: z.enum(["venueProvided", "bandProvided"]), notes: z.string().optional() });
export const driveRef = z.strictObject({ driveFileId: z.string(), url: z.string() });

/** Fields stamped by db.ts on every document. */
export const commonShape = {
  id,
  schemaVersion: z.number().int(),
  createdAt: ts,
  updatedAt: ts,
  createdBy: z.string(),
  updatedBy: z.string(),
  via,
  runId: z.string(),
  deletedAt: ts.nullable(),
  /**
   * Create, then edit: a record someone started with "New" that isn't finished. A draft has no side effects (no calendar event,
   * Bandsintown item, pitch link or money) and is left out of every list, search and total (db.list / db.query hide it unless asked,
   * and so do the client hooks); only its own page shows it. Written by `drafts.start` and cleared by `drafts.publish` (never auto-promoted);
   * "Discard draft" deletes it. Server-stamped: no command input or patch can set it.
   */
  draft: z.boolean().optional(),
  /** +1 on every write (create = 1). Documents written before this existed have none: treat as 0. */
  rev: z.number().int().optional(),
  /**
   * Shared directory records only (venues, acts, promoters, festivals, editions, venue types): when an approved shared editor first
   * changed a record someone else created. From then on its creator needs approval like everyone else (src/server/platform.ts).
   */
  adoptedAt: ts.optional(),
};
export const commonKeys = Object.keys(commonShape) as (keyof typeof commonShape)[];
/** Mask to `.omit()` the server-stamped fields to get the input schema. */
export const serverMask = {
  id: true, schemaVersion: true, createdAt: true, updatedAt: true, createdBy: true, updatedBy: true,
  via: true, runId: true, deletedAt: true, rev: true, adoptedAt: true, draft: true,
} as const;

/** Booking data keeps where each fact came from. */
export const sourcesShape = { sources: z.array(source).optional() };

export function entity<S extends z.ZodRawShape>(shape: S) {
  return z.strictObject({ ...commonShape, ...shape });
}
export type Entity<T extends z.ZodType> = z.infer<T>;
