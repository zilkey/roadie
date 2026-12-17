import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { firestore } from "../admin";
import { AppError } from "../errors";
import type { AssistantAction, CardField, PageContext, ToolTrace } from "@/schema/assistant";

// Chat transcripts are not business data: written with firebase-admin directly, so they never reach history/undo (like touchLastUsed in db.ts).
const threads = () => firestore().collection("assistantThreads");

export interface Turn { role: "user" | "assistant"; text: string }

/** The caller's own thread, or null when it is missing or belongs to someone else. */
export async function loadHistory(uid: string, threadId: string, limit = 20): Promise<Turn[] | null> {
  const ref = threads().doc(threadId);
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.ownerUid !== uid) return null;
  const msgs = await ref.collection("messages").orderBy("at", "desc").limit(limit).get();
  // A reply that only acted (a write, a navigate) is saved with no text; Gemini rejects an empty text part, which
  // broke every later message in the thread. Its action labels stand in for it, and anything still empty is left out.
  return msgs.docs.reverse().flatMap((d): Turn[] => {
    const m = d.data();
    const acts = (m.actions as { kind?: string; label?: string; status?: string; undone?: boolean; params?: { id?: string } }[] | undefined) ?? [];
    const labels = acts.map((a) => a.label).filter(Boolean);
    // What was saved and what is still waiting on a card goes with the words (#69): without it "I missed a ten" or
    // "no that's it" made Roadie enter the same money again, because "Tap Yes" and "Done." name no amount.
    const outcomes = acts.flatMap((a) => (!a.label ? [] : a.kind === "confirm" ? [`[Card: ${a.label}: ${CARD_STATE[a.status ?? "pending"] ?? a.status}]`]
      : a.kind === "readback" ? [`[${a.undone ? "Undone" : "Saved"}: ${a.label}${a.params?.id ? ` (id ${a.params.id})` : ""}]`] : []));
    const said = String(m.text ?? "").trim();
    const text = said ? [said, ...outcomes].join(" ") : outcomes.length ? [...acts.filter((a) => a.kind !== "confirm" && a.kind !== "readback").map((a) => a.label).filter(Boolean), ...outcomes].join(" ") : labels.join(". ");
    // A reply that failed: say so plainly, so the next message picks the request back up instead of thinking it's done.
    if (m.failed) {
      const changed = acts.filter((a) => a.kind === "readback").map((a) => a.label);
      return [{ role: m.role, text: `${text} [This reply failed partway. ${changed.length ? `Only these changes were made: ${changed.join("; ")}.` : "Nothing was changed."} The request before it is not done.]` }];
    }
    // A reply they stopped: what happened before the Stop, and that the request is dropped, not waiting to be picked up.
    if (m.stopped) {
      const changed = acts.filter((a) => a.kind === "readback").map((a) => a.label);
      return [{ role: m.role, text: `${text} [They stopped this reply. ${changed.length ? `Only these changes were made: ${changed.join("; ")}.` : "Nothing was changed."} Don't pick the request back up unless they ask again.]`.trim() }];
    }
    return text ? [{ role: m.role, text }] : [];
  });
}

/** How a confirm card's status reads in the history the model gets. */
const CARD_STATE: Record<string, string> = { pending: "waiting for their Yes, not saved yet", done: "they tapped Yes, saved", canceled: "they tapped Cancel, not saved", expired: "expired, not saved", failed: "failed, not saved" };

export const newThreadId = () => threads().doc().id;

/** A Firestore auto-id: what the browser makes (doc(collection(...)).id) when it names a new conversation itself. */
export const AUTO_ID = /^[A-Za-z0-9]{20}$/;

/**
 * The conversation a message goes to: the one asked for when it is the caller's; a new one under the id the browser
 * picked when nobody has it yet (so a Stop before the first event still knows where the turn was saved); else a fresh one.
 */
export async function threadFor(uid: string, asked: string | undefined, artistId: string): Promise<{ threadId: string; history: Turn[] | null }> {
  if (!asked) return { threadId: newThreadId(), history: null };
  // A conversation stays in the artist it was started in (tenancy plan D3): another artist's is a fresh one.
  const t = await threadOf(asked);
  if (t && t.artistId !== artistId) return { threadId: newThreadId(), history: null };
  const history = await loadHistory(uid, asked);
  if (history) return { threadId: asked, history };
  if (AUTO_ID.test(asked) && !(await threads().doc(asked).get()).exists) return { threadId: asked, history: null };
  return { threadId: newThreadId(), history: null };
}

/** The id the reply is saved under: the one the browser picked, when it is a fresh auto-id not used in this thread. */
export async function replyIdFor(threadId: string, asked?: string): Promise<string> {
  if (asked && AUTO_ID.test(asked) && !(await threads().doc(threadId).collection("messages").doc(asked).get()).exists) return asked;
  return newMessageId();
}

// ---------- Stop (an explicit request, so it counts even when the dropped stream never reaches the server) ----------

const stops = () => firestore().collection("assistantStops");
/** How long a stop that no turn picked up is kept (a TTL policy deletes it; firestore.indexes.json). */
const STOP_TTL_MS = 24 * 3600 * 1000;
/** The person tapped Stop on this turn. Keyed by the reply id, which the browser picked, so it can come before the turn starts. */
export async function requestStop(uid: string, threadId: string, replyId: string, now = new Date()) {
  await stops().doc(replyId).set({ uid, threadId, at: Timestamp.fromDate(now), expiresAt: Timestamp.fromMillis(now.getTime() + STOP_TTL_MS) });
}
/** Whether this person asked to stop this turn. */
export async function stopRequested(uid: string, replyId: string): Promise<boolean> {
  const d = (await stops().doc(replyId).get()).data();
  return !!d && d.uid === uid;
}
export async function clearStop(replyId: string) { await stops().doc(replyId).delete().catch(() => undefined); }

/**
 * Make sure the thread doc exists before the flow runs, so runs and pending actions have somewhere to live. A new thread carries
 * the artist it was started in (tenancy phase 2; written here, not through the Writer, so a conversation never shows in Activity or Undo).
 */
export async function ensureThread(a: { uid: string; threadId: string; pageContext: PageContext; at: Date; artistId: string; via?: string }) {
  const ref = threads().doc(a.threadId);
  if ((await ref.get()).exists) return;
  await ref.set({ artistId: a.artistId, ownerUid: a.uid, startedAt: Timestamp.fromDate(a.at), lastActiveAt: Timestamp.now(), startedOnRoute: a.pageContext.route, runs: [] });
}

/** Persist one exchange (user message + Roadie's reply) and bump the thread. */
export async function saveTurn(a: {
  threadId: string; pageContext: PageContext; replyId?: string;
  userText: string; replyText: string; actions: AssistantAction[]; userAt: Date;
  /** The model call failed partway: replyText and actions are what happened before it did. */
  failed?: boolean;
  /** The person tapped Stop: replyText and actions are what happened before they did. */
  stopped?: boolean;
  /** The tool calls made for the reply (saved so a bad reply can be read back from Firestore). */
  trace?: ToolTrace[];
}): Promise<{ assistantMessageId: string }> {
  const ref = threads().doc(a.threadId);
  const batch = firestore().batch();
  const now = Timestamp.now();
  batch.update(ref, { lastActiveAt: now });
  const user = ref.collection("messages").doc();
  const reply = ref.collection("messages").doc(a.replyId ?? threads().doc().id);
  batch.set(user, { role: "user", text: a.userText, actions: [], pageContext: a.pageContext, at: Timestamp.fromDate(a.userAt) });
  // Never earlier than the user's message, so ordering by `at` is stable.
  const replyAt = Timestamp.fromMillis(Math.max(now.toMillis(), a.userAt.getTime() + 1));
  batch.set(reply, { role: "assistant", text: a.replyText, actions: a.actions, pageContext: a.pageContext, at: replyAt, ...(a.failed ? { failed: true } : {}), ...(a.stopped ? { stopped: true } : {}), ...(a.trace?.length ? { trace: a.trace } : {}) });
  await batch.commit();
  return { assistantMessageId: reply.id };
}

export const newMessageId = () => threads().doc().id;

// ---------- runs (what Roadie changed in this thread; the only runs it may undo) ----------

export interface ThreadRun { runId: string; messageId: string; at: number; label: string; undone?: boolean; kind?: "write" | "undo" }

export async function getRuns(threadId: string): Promise<ThreadRun[]> {
  return ((await threads().doc(threadId).get()).data()?.runs as ThreadRun[] | undefined) ?? [];
}

/** Keep a run id on the thread doc. Atomic, so two steps in one message can't lose each other. */
export async function recordRun(threadId: string, run: ThreadRun) {
  await threads().doc(threadId).update({ runs: FieldValue.arrayUnion(run) });
}

export async function markRunUndone(threadId: string, runId: string) {
  const ref = threads().doc(threadId);
  await firestore().runTransaction(async (t) => {
    const runs = ((await t.get(ref)).data()?.runs as ThreadRun[] | undefined) ?? [];
    t.update(ref, { runs: runs.map((r) => (r.runId === runId ? { ...r, undone: true } : r)) });
  });
}

// ---------- pending actions (confirm cards) ----------

/**
 * A confirm card that nobody answered stops working after this long. It was ten minutes, and people who asked for a
 * venue lookup, went off to do something else and came back found "Expired" on the card; a week covers that.
 */
export const PENDING_TTL_MS = 7 * 24 * 3600 * 1000;
export type PendingStatus = "pending" | "done" | "canceled" | "expired" | "failed";
export interface Pending {
  id: string; command: string; input: unknown; summary: string; messageId: string; status: PendingStatus; createdAt: number; expiresAt: number; runId?: string;
  /** The card's rows. */
  fields?: CardField[];
  /** Dropdowns the person must answer before Yes runs: the input path and the values it may take. */
  picks?: { path: string; options: string[] }[];
  /**
   * Steps that act on what this card creates ("add it to the Fall Breweries campaign"), run right after Yes in the same run (one Undo).
   * Their input names the new record as `card:<this pending's id>`; Yes puts the real id in. Cancel drops them with the card.
   */
  then?: { command: string; input: unknown; label: string }[];
}
const pendings = (threadId: string) => threads().doc(threadId).collection("pending");

export async function createPending(threadId: string, p: Omit<Pending, "id" | "status" | "createdAt" | "expiresAt">, now = new Date()): Promise<Pending> {
  const ref = pendings(threadId).doc();
  const doc: Pending = { ...p, id: ref.id, status: "pending", createdAt: now.getTime(), expiresAt: now.getTime() + PENDING_TTL_MS };
  await ref.set(doc);
  return doc;
}
/**
 * A money line (income.add, payouts.add) this conversation already saved through a card: the same amount, kind, method,
 * show, person and notes. "No that's it" made the model send the night's tips a second time (#69); the date, the
 * project and who it is from don't make it a different line.
 */
export async function findSavedMoney(threadId: string, command: string, input: unknown): Promise<Pending | null> {
  const snap = await pendings(threadId).where("status", "==", "done").get();
  const key = moneyKey(input);
  return snap.docs.map((d) => d.data() as Pending).find((p) => p.command === command && moneyKey(p.input) === key) ?? null;
}
const moneyKey = (input: unknown) => {
  const i = (input ?? {}) as Record<string, unknown>;
  return JSON.stringify([i.amount, i.category, i.kind, i.method, i.showId, !!(i.receivedAt ?? i.paidAt), i.to, i.notes, i.what && i.category ? i.what : null]);
};

export async function getPending(threadId: string, id: string): Promise<Pending | null> {
  const snap = await pendings(threadId).doc(id).get();
  return snap.exists ? (snap.data() as Pending) : null;
}
export async function setPending(threadId: string, id: string, patch: Partial<Pending>) {
  await pendings(threadId).doc(id).update(patch);
}
/** A live pending action for the same command and input in this thread (the model asking twice gets the same card). */
export async function findOpenPending(threadId: string, command: string, input: unknown, now = new Date(), exceptMessageId?: string): Promise<Pending | null> {
  const snap = await pendings(threadId).where("status", "==", "pending").get();
  const key = JSON.stringify(input);
  // A card from an earlier message is the same ask repeated. The same input twice in ONE message is two things
  // ("three Venmos: 25, 25 and 15" lost a $25 line, #69), so cards of the message being written never match.
  return snap.docs.map((d) => d.data() as Pending).find((p) => p.command === command && p.messageId !== exceptMessageId && p.expiresAt > now.getTime() && JSON.stringify(p.input) === key) ?? null;
}

/** Change one entry of a saved message's actions (a confirm card's status, a read-back's undone flag). */
export async function patchMessageAction(threadId: string, messageId: string, match: (a: AssistantAction) => boolean, patch: Partial<AssistantAction>) {
  const ref = threads().doc(threadId).collection("messages").doc(messageId);
  await firestore().runTransaction(async (t) => {
    const snap = await t.get(ref);
    if (!snap.exists) return;
    const actions = (snap.data()!.actions as AssistantAction[]).map((a) => (match(a) ? { ...a, ...patch } : a));
    t.update(ref, { actions });
  });
}

/** Add a Roadie message to the thread (the answer to a confirm card or an Undo tap). */
export async function addAssistantMessage(a: { threadId: string; text: string; actions: AssistantAction[]; pageContext: PageContext; id?: string }): Promise<string> {
  const ref = threads().doc(a.threadId).collection("messages").doc(a.id ?? newMessageId());
  await ref.set({ role: "assistant", text: a.text, actions: a.actions, pageContext: a.pageContext, at: Timestamp.now() });
  await threads().doc(a.threadId).update({ lastActiveAt: Timestamp.now() });
  return ref.id;
}
/** Whose conversation this is, and the artist it is in (null when there is no such thread). */
export async function threadOf(threadId: string): Promise<{ ownerUid: string; artistId: string | null } | null> {
  const snap = await threads().doc(threadId).get();
  if (!snap.exists) return null;
  const d = snap.data()!;
  return { ownerUid: d.ownerUid as string, artistId: typeof d.artistId === "string" ? d.artistId : null };
}

/** Claim a pending action for running: only the first caller gets it, and only while it is live. Throws AppError otherwise. */
export async function claimPending(threadId: string, id: string, now = new Date()): Promise<Pending> {
  const ref = pendings(threadId).doc(id);
  const got = await firestore().runTransaction(async (t) => {
    const snap = await t.get(ref);
    if (!snap.exists) throw new AppError("not_found", "No such ask", 404);
    const p = snap.data() as Pending;
    if (p.status !== "pending") throw new AppError("already_answered", `That ask was already ${p.status}`, 409);
    if (p.expiresAt <= now.getTime()) { t.update(ref, { status: "expired" }); return { p, expired: true }; }
    t.update(ref, { status: "done" });
    return { p, expired: false };
  });
  if (got.expired) throw new AppError("expired", "That ask expired. Ask me again.", 410, undefined, { pendingId: id, messageId: got.p.messageId });
  return got.p;
}
