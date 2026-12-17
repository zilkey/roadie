import { z } from "zod";
import { entity, serverMask, id, email, ts } from "./common";

/** A place a fan signed up from. lat/lng come from geocoding (ORS) and are missing when that failed or has not run. */
export const FanCity = z.strictObject({
  city: z.string().min(1).max(80),
  state: z.string().max(40).optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
});

/**
 * One person on an artist's email list: fans/{sha256(artistId:email)}. Private to the artist's admins (rules + commands);
 * members only ever see counts. Written by the public signup (src/server/fans.ts) and the fans.* commands.
 */
export const Fan = entity({
  artistId: id,
  email,
  /** The name they gave. The public page asks for "Name" (older signups gave a first name); the field keeps its old key. */
  firstName: z.string().max(60).optional(),
  /** The US zip code they gave on the public page, the latest one. Their town (cities) is looked up from it. */
  zip: z.string().regex(/^\d{5}$/).optional(),
  /** Every place they signed up from, oldest first; the last one is the most recent */
  cities: z.array(FanCity),
  /** Every show they signed up at. */
  showIds: z.array(id),
  /** "list" = the public page; "paper" = typed in by an admin from a paper sheet. */
  source: z.enum(["list", "paper"]),
  /** What they agreed to, set on their FIRST join through the public page only. Paper signups have none. */
  consent: z.strictObject({ text: z.string(), at: z.string(), page: z.string().max(300) }).optional(),
  lastSeenAt: ts,
  /** Left from when removing a fan purged them 30 days later. Nothing writes it any more and no TTL policy reads it: fans are never deleted. */
  expiresAt: ts.optional(),
  /** Set when a band member unsubscribes the fan in Roadie (fans.unsubscribe): who, when. Cleared when they are resubscribed. Someone who unsubscribed themselves has no mark: Kit's webhook says so in kit.state. */
  unsubscribed: z.strictObject({ at: z.string(), by: z.string(), byName: z.string().max(100).optional() }).nullable().optional(),
  /** Set once the address is in the band's email provider (a website signup Kit took, or fans.markSent): never offered for export again. */
  sentAt: ts.optional(),
  /** What Kit says about them (docs/designs/sites/forms-email.md), from the signup and from Kit's webhooks. */
  kit: z.strictObject({
    state: z.enum(["inactive", "active", "cancelled", "bounced", "complained"]).optional(),
    /** When Kit's state was learned (ISO): an older webhook event never replaces it. */
    at: z.string().optional(),
    id: z.number().int().optional(),
    /** "roadie" when a band member's unsubscribe is what cancelled them in Kit (so it still reads as the band's after an Undo from Activity). */
    by: z.literal("roadie").optional(),
    /** Why the last signup didn't reach Kit; cleared when it does. */
    error: z.string().max(300).optional(),
  }).optional(),
});
export const FanInput = Fan.omit(serverMask);
export type Fan = z.infer<typeof Fan>;
export type FanCity = z.infer<typeof FanCity>;
