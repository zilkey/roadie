import { z } from "zod";
import { id, ts } from "./common";

/** Where the user was when they spoke. `route` is a named route (src/lib/routes.ts) or the raw pathname when unnamed. */
export const PageContext = z.strictObject({
  route: z.string().min(1).max(200),
  recordKind: z.string().max(60).optional(),
  recordId: z.string().max(200).optional(),
  /** The tab in view when the page has tabs in its URL: the Shows page's #played, a show's ?tab=setlist. */
  tab: z.string().max(40).optional(),
});
export type PageContext = z.infer<typeof PageContext>;

/** One row of a confirm card: a short label and the value Roadie wants to write. `options` makes it a dropdown the person must pick from (a value not on its list). */
export const CardField = z.strictObject({
  label: z.string(),
  value: z.string(),
  /** The input path the pick goes to ("type", "patch.type"). Only with options. */
  path: z.string().optional(),
  options: z.array(z.strictObject({ value: z.string(), label: z.string() })).optional(),
});
export type CardField = z.infer<typeof CardField>;

/** One tool step shown in the chat: a plain action line, or a page Roadie opened. */
export const AssistantAction = z.strictObject({
  /** link: a button the person taps to open a page (nothing opens by itself). reply: an answer to Roadie's question, sent as their message when tapped. */
  kind: z.enum(["action", "navigate", "link", "readback", "confirm", "reply"]),
  label: z.string(),
  route: z.string().optional(),
  params: z.record(z.string(), z.string()).optional(),
  /** readback: the run this line is about (Undo reverses it). */
  runId: z.string().optional(),
  /** readback: set once the run was undone. */
  undone: z.boolean().optional(),
  /** confirm: the stored pending action. The input itself never leaves the server. */
  pendingId: z.string().optional(),
  command: z.string().optional(),
  /** confirm: pending until the person answers. */
  status: z.enum(["pending", "done", "canceled", "expired", "failed"]).optional(),
  /** confirm: what will be written, one short row per field. */
  fields: z.array(CardField).optional(),
  /** action: what a lookup found, kept for Roadie's next message (the booking emails it saw) and never drawn: "add them" then uses these instead of searching again. */
  found: z.string().max(1500).optional(),
  /** confirm: the card may be answered by saying yes or no (see voiceConfirmable in src/server/assistant/policy.ts). */
  voice: z.boolean().optional(),
});
export type AssistantAction = z.infer<typeof AssistantAction>;

/** What Roadie changed in a thread (src/server/assistant/threads.ts ThreadRun): the only runs it may undo. */
export const ThreadRun = z.strictObject({
  runId: z.string(), messageId: z.string(), at: z.number(), label: z.string(), undone: z.boolean().optional(), kind: z.enum(["write", "undo"]).optional(),
});
/**
 * Chat transcripts are not business data: written by src/server/assistant/threads.ts, outside history/undo. Registered in
 * `collections` (tenancy phase 2) so the thread's artist is part of its schema; `artistId` is required (tenancy phase 4).
 */
export const AssistantThread = z.strictObject({
  artistId: id,
  ownerUid: id,
  startedAt: ts,
  lastActiveAt: ts,
  startedOnRoute: z.string(),
  runs: z.array(ThreadRun).optional(),
});
export type AssistantThread = z.infer<typeof AssistantThread>;

/** One tool call the model made for a reply, as saved with it: enough to see what Roadie tried without the model's words. Inputs are cut short. */
export const ToolTrace = z.strictObject({
  name: z.string(),
  input: z.string().max(600),
  ok: z.boolean(),
  /** The error the model was handed back, when the call failed. */
  error: z.string().max(300).optional(),
  ms: z.number().int(),
});
export type ToolTrace = z.infer<typeof ToolTrace>;

export const AssistantMessage = z.strictObject({
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  actions: z.array(AssistantAction),
  pageContext: PageContext,
  at: ts,
  /** A reply whose model call failed partway (the person's message above it is saved all the same). */
  failed: z.literal(true).optional(),
  /** A reply the person stopped partway (Stop); what it did before then stands. */
  stopped: z.literal(true).optional(),
  /** Every tool call made for this reply, in order (replies only). */
  trace: z.array(ToolTrace).optional(),
});
export type AssistantMessage = z.infer<typeof AssistantMessage>;

/** A Firestore auto-id, as the browser makes them for a new conversation or reply. */
const autoId = z.string().regex(/^[A-Za-z0-9]{20}$/);

export const ChatRequest = z.strictObject({
  threadId: id.optional(),
  /** The id the reply is saved under, picked by the browser so a Stop can name the turn before the server answers. */
  replyId: autoId.optional(),
  /** When it was sent, by the device's clock: a new conversation is opened as of then (see AssistantPrefs.threadAt). */
  sentAt: z.number().int().min(0).optional(),
  message: z.string().trim().min(1).max(4000),
  pageContext: PageContext,
  /** Website photos uploaded with this message (draft paths, from POST /api/sites/upload). */
  photos: z.array(z.string().regex(/^img\/[a-z0-9][a-z0-9._-]{0,80}$/)).min(1).max(6).optional(),
  /** Pictures attached to this message (ids from POST /api/assistant/photos): shown to Roadie, and put where the person says. */
  attachments: z.array(autoId).min(1).max(6).optional(),
  /** The message was spoken into the mic (a transcript) and the reply will be read aloud. */
  voice: z.literal(true).optional(),
});
export type ChatRequest = z.infer<typeof ChatRequest>;

/** POST /api/assistant/stop: the person tapped Stop on this turn (it may not have reached the server yet). */
export const StopRequest = z.strictObject({ threadId: id, replyId: autoId });

/** Server-sent events from POST /api/assistant/chat. */
export type AssistantEvent =
  /** First event of every turn: the conversation and the id the reply will be saved under (a Stop still finds it). */
  | { type: "start"; threadId: string; messageId: string }
  | { type: "text"; delta: string }
  | { type: "action"; label: string }
  | { type: "navigate"; route: string; params: Record<string, string>; label: string }
  | { type: "link"; route: string; params: Record<string, string>; label: string }
  | { type: "reply"; label: string }
  | { type: "readback"; label: string; runId: string; route?: string; params?: Record<string, string> }
  | { type: "confirm"; pendingId: string; command: string; summary: string; fields?: CardField[]; voice?: boolean }
  | { type: "done"; threadId: string; messageId?: string }
  /** A passing note while Roadie waits (the model is busy): shown in place of the waiting dots until more arrives; an empty label clears it. */
  | { type: "status"; label: string }
  /** threadId and messageId when the turn was saved anyway, so a retry continues the same conversation. */
  | { type: "error"; message: string; threadId?: string; messageId?: string };

/**
 * POST /api/assistant/confirm: answer a confirm card. The server runs the stored input, never anything sent here, except
 * `picks`: the person's choice for each dropdown on the card (path -> value), checked against the options the server stored.
 */
export const ConfirmRequest = z.strictObject({
  threadId: id, pendingId: id, decision: z.enum(["yes", "cancel"]),
  picks: z.record(z.string().max(100), z.string().max(200)).optional(),
  /** The answer was spoken, not tapped. Refused for cards that are tap-only. */
  by: z.literal("voice").optional(),
});
export type ConfirmRequest = z.infer<typeof ConfirmRequest>;
/**
 * POST /api/assistant/transcribe (multipart: `audio` file, `mode`): a short mic clip as text. Nothing is kept.
 * mode "message": the transcript, to send as a chat message. mode "answer": a yes / no to a confirm card, matched from
 * the transcript by fixed words (src/lib/voice-answer.ts); anything else is "unclear" and the card waits for a tap.
 */
export const TranscribeMode = z.enum(["message", "answer"]);
export type TranscribeMode = z.infer<typeof TranscribeMode>;
export type VoiceAnswer = "yes" | "cancel" | "unclear";
export type TranscribeResponse = { text: string; answer?: VoiceAnswer };
/** The longest clip the server takes (about 30 s of compressed speech). */
export const MAX_AUDIO_BYTES = 1_000_000;

/**
 * POST /api/assistant/read-image (multipart: `image` file): the text in a pasted, dropped or picked image, for the person
 * to edit and send. Nothing is kept. The browser shrinks a big photo before sending (src/components/roadie/useImageText.ts).
 */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/heic", "image/heif"] as const;
export type ReadImageResponse = { text: string };
/** The biggest image the server takes. */
export const MAX_IMAGE_BYTES = 8_000_000;
/** At most this much text comes back: a chat message's own limit. */
export const MAX_IMAGE_TEXT = 4000;

/** POST /api/assistant/photos (multipart: `image` file): a picture to go with a chat message, kept as it was sent. */
export type ChatPhotoResponse = { id: string; name: string };
export const MAX_CHAT_PHOTO_BYTES = 15_000_000;

/** POST /api/assistant/undo: the Undo on a read-back line. Only runs this thread made. */
export const UndoRequest = z.strictObject({ threadId: id, runId: z.string().min(1).max(100) });
export type UndoRequest = z.infer<typeof UndoRequest>;

/** The Roadie panel: the rail, a dragged width in pixels, or `full` (older saves; read as the default size). */
export const AssistantWidth = z.union([z.enum(["full", "narrow"]), z.number().int().min(280).max(4000)]);
export const AssistantPrefs = z.strictObject({
  width: AssistantWidth.optional(), threadId: id.optional(),
  /** When the person opened `threadId` (or New chat), by their device's clock: an older choice that lands late is ignored. */
  threadAt: z.number().int().min(0).optional(),
});
