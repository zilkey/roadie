/**
 * Gmail. Two implementations of GmailService: the fake's HTTP client (fakes/fake-gmail; dev and tests) and the Gmail API
 * (users.messages.send, users.drafts.create/list/get, users.messages.list/get, users.threads.list/get), chosen by
 * gmailClient(). `account` is the sending mailbox: the admin whose own Google grant sends it (see src/server/google).
 * Replies are found by reading the thread again (pitches.checkReplies).
 */
import { randomBytes } from "node:crypto";
import { IntegrationError, jsonClient } from "./http";
import { googleJson, useRealGoogle } from "./google";
import { limiter } from "./limit";
import { accessTokenForEmail } from "../google/grants";

export interface MailInput { account: string; to: string[]; cc?: string[]; /** Where Reply goes, when not the sender. */ replyTo?: string; subject: string; body: string; /** Sent as multipart/alternative next to `body` (the plain text). Sanitize it first (src/lib/email-html.ts). */ html?: string; threadId?: string }
export interface MailMessage {
  id: string; threadId: string; account: string; direction: "sent" | "received";
  from: string; /** Display name from the From header, "" when none. */ fromName: string; to: string[]; cc: string[]; subject: string; body: string; /** The text/html part as sent (not sanitized), when there is one. */ html?: string; date: string;
  /** Not sent yet: a draft, or waiting on Gmail's Schedule send (then `date` is when it goes). Only search results carry these; threads leave them out. */
  unsent?: "draft" | "scheduled";
}
export interface MailDraft { id: string; account: string; to: string[]; cc: string[]; subject: string; body: string; threadId?: string; date: string; /** The draft's message: Gmail's web link opens the draft by it. */ messageId?: string }
/** A draft Roadie made, as Gmail has it now: still a draft, scheduled with Gmail's Schedule send, sent (the message, from the thread), or gone (deleted, never sent). */
export type DraftStatus = { state: "draft" | "scheduled" | "gone" } | { state: "sent"; message: MailMessage; thread: MailThread };
export interface DraftRef { draftId: string; messageId: string; threadId: string; /** When Roadie made it (ISO): a sent message in a reply thread from before this isn't it. */ at: string }
export interface MailThread { id: string; subject: string; messages: MailMessage[]; lastDate: string }

export interface GmailService {
  send(input: MailInput): Promise<MailMessage>;
  createDraft(input: MailInput): Promise<MailDraft>;
  listDrafts(account?: string): Promise<MailDraft[]>;
  /**
   * `max`: at most this many, newest first (Gmail's default page is 50). `brief`: headers and Gmail's snippet only (the
   * snippet stands in for `body`, and there is no `html`), for lists that show a line per thread.
   */
  listMessages(opts?: { account?: string; threadId?: string; q?: string; max?: number; brief?: boolean }): Promise<MailMessage[]>;
  listThreads(account?: string): Promise<MailThread[]>;
  /** `account` is the mailbox the thread is in (the real API needs it; the fake has one shared view). Sent and received mail only, unless `unsent` asks for its drafts and scheduled mail too (marked `unsent`). */
  getThread(id: string, account?: string, opts?: { unsent?: boolean }): Promise<MailThread>;
  /** The draft whose message this is, when it is still in Drafts (scheduled mail has left Drafts). */
  draftIdOf(account: string, messageId: string): Promise<string | undefined>;
  /** Where a draft Roadie made stands now (see DraftStatus). An empty draftId (mail found already scheduled) skips the Drafts check. */
  draftStatus(account: string, d: DraftRef): Promise<DraftStatus>;
  /** The Gmail signature (HTML, as Gmail stores it) of the account's primary address; "" when none is set. Throws IntegrationError(403) when the grant can't read settings. */
  getSignature(account: string): Promise<string>;
  /** Fake only: pretend the recipient replied. Not part of the real API. */
  simulateReply?(threadId: string, opts?: { from?: string; body?: string }): Promise<MailMessage>;
}

/** The real Gmail API when Google is configured and GMAIL_BASE_URL isn't set; otherwise the fake at GMAIL_BASE_URL. */
export function gmailClient(baseUrl?: string): GmailService {
  if (useRealGoogle(process.env.GMAIL_BASE_URL, baseUrl)) return googleGmail((account, force) => accessTokenForEmail(account, "gmail", force));
  return fakeGmailClient(baseUrl ?? process.env.GMAIL_BASE_URL ?? "http://127.0.0.1:3201");
}

export function fakeGmailClient(baseUrl: string): GmailService {
  const call = jsonClient("gmail", baseUrl);
  const named = (m: MailMessage): MailMessage => ({ ...m, fromName: m.fromName ?? "" });
  const wire = (i: MailInput) => ({ from: i.account, to: i.to, cc: i.cc ?? [], subject: i.subject, body: i.body, ...(i.replyTo ? { replyTo: i.replyTo } : {}), ...(i.html ? { html: i.html } : {}), threadId: i.threadId });
  return {
    send: (i) => call<MailMessage>("POST", "/messages/send", { body: wire(i) }).then(named),
    createDraft: (i) => call("POST", "/drafts", { body: wire(i) }),
    listDrafts: (account) => call("GET", "/drafts", { query: { account } }),
    listMessages: ({ max, brief: _brief, ...o } = {}) => call<MailMessage[]>("GET", "/messages", { query: o }).then((r) => {
      const all = r.map(named);
      return max ? all.sort((a, b) => b.date.localeCompare(a.date)).slice(0, max) : all;
    }),
    listThreads: (account) => call<MailThread[]>("GET", "/threads", { query: { account } }).then((r) => r.map((t) => ({ ...t, messages: t.messages.map(named) }))),
    getThread: (id, _account, opts) => call<MailThread>("GET", `/threads/${encodeURIComponent(id)}`, { query: opts?.unsent ? { unsent: "1" } : {} }).then((t) => ({ ...t, messages: t.messages.map(named) })),
    draftIdOf: (account, messageId) => call<MailDraft[]>("GET", "/drafts", { query: { account } }).then((r) => r.find((d) => d.messageId === messageId)?.id),
    draftStatus: (account, d) => call<DraftStatus>("GET", `/drafts/${encodeURIComponent(d.draftId || "-")}/status`, { query: { account, messageId: d.messageId, threadId: d.threadId, at: d.at } })
      .then((r) => (r.state === "sent" ? { ...r, message: named(r.message), thread: { ...r.thread, messages: r.thread.messages.map(named) } } : r)),
    async getSignature(account) {
      const r = await call<{ sendAs?: { isPrimary?: boolean; signature?: string }[] }>("GET", "/settings/sendAs", { query: { account } });
      return r.sendAs?.find((a) => a.isPrimary)?.signature ?? "";
    },
    simulateReply: (id, o = {}) => call<MailMessage>("POST", `/threads/${encodeURIComponent(id)}/reply`, { body: o }).then(named),
  };
}

// ---------- the Gmail API ----------

interface GPart { mimeType?: string; headers?: { name: string; value: string }[]; body?: { data?: string }; parts?: GPart[] }
interface GMessage { id: string; threadId: string; labelIds?: string[]; internalDate?: string; snippet?: string; payload?: GPart }

const header = (p: GPart | undefined, name: string) => p?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? "";
const addresses = (v: string) => (v.match(/[^\s<>,"';:]+@[^\s<>,"';:]+/g) ?? []).map((a) => a.toLowerCase());
/** The display name in a From header: `Rosa Jackson <h@x.com>` and `"Jackson, Rosa" <h@x.com>` give the name, a bare address gives "". */
export const displayName = (v: string) => (v.includes("<") ? v.slice(0, v.indexOf("<")).trim().replace(/^"(.*)"$/, "$1").trim() : "");
const decode = (data?: string) => (data ? Buffer.from(data, "base64url").toString("utf8") : "");
/** Header text: plain ASCII as is, anything else as an RFC 2047 encoded word. Line breaks are dropped (no header injection). */
const headerText = (v: string) => { const s = v.replace(/[\r\n]+/g, " "); return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`; };

const findPart = (part: GPart, type: string): GPart | undefined =>
  part.mimeType === type && part.body?.data ? part : part.parts?.map((x) => findPart(x, type)).find(Boolean);
const htmlOf = (p: GPart | undefined) => { const h = p && findPart(p, "text/html"); return h ? decode(h.body?.data) : undefined; };

function textOf(p: GPart | undefined): string {
  if (!p) return "";
  const find = findPart;
  const plain = find(p, "text/plain");
  if (plain) return decode(plain.body?.data);
  const html = find(p, "text/html");
  return html ? decode(html.body?.data).replace(/<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim() : "";
}

/**
 * Not sent yet. A draft has DRAFT. Mail waiting on Schedule send has no SENT and no DRAFT, often no labels at all (the API
 * shows no SCHEDULED label: Ingrid's mailbox, 2026-11-22), and its internalDate is when it will go, so it is in the future;
 * nothing received is dated ahead.
 */
export function unsentOf(m: { labelIds?: string[]; internalDate?: string }, now = Date.now()): "draft" | "scheduled" | undefined {
  const l = m.labelIds ?? [];
  if (l.includes("DRAFT")) return "draft";
  if (l.includes("SCHEDULED")) return "scheduled";
  return !l.includes("SENT") && Number(m.internalDate ?? 0) > now ? "scheduled" : undefined;
}

/** Gmail's snippet is HTML-escaped text. */
const unescapeSnippet = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** format=metadata has no parts, so Gmail's snippet stands in for the body. */
function toMessage(m: GMessage, account: string): MailMessage {
  const p = m.payload;
  const unsent = unsentOf(m);
  return {
    id: m.id, threadId: m.threadId, account, direction: unsent || m.labelIds?.includes("SENT") ? "sent" : "received", ...(unsent ? { unsent } : {}),
    from: addresses(header(p, "from"))[0] ?? "", fromName: displayName(header(p, "from")), to: addresses(header(p, "to")), cc: addresses(header(p, "cc")),
    subject: header(p, "subject"), body: textOf(p) || unescapeSnippet(m.snippet ?? ""), ...(htmlOf(p) ? { html: htmlOf(p) } : {}), date: new Date(Number(m.internalDate ?? Date.now())).toISOString(),
  };
}

const b64Lines = (s: string) => Buffer.from(s, "utf8").toString("base64").match(/.{1,76}/g) ?? [];

/** An RFC 2822 message, base64url as Gmail's `raw` wants it: text/plain, or multipart/alternative (plain text, then HTML) when `html` is given. */
export function rawMessage(i: MailInput, reply?: { messageId: string; references: string }): string {
  const head = [
    `To: ${i.to.join(", ")}`, ...(i.cc?.length ? [`Cc: ${i.cc.join(", ")}`] : []), ...(i.replyTo ? [`Reply-To: ${i.replyTo.replace(/[\r\n,<>]+/g, "")}`] : []), `Subject: ${headerText(i.subject)}`,
    ...(reply?.messageId ? [`In-Reply-To: ${reply.messageId}`, `References: ${[reply.references, reply.messageId].filter(Boolean).join(" ")}`] : []),
    "MIME-Version: 1.0",
  ];
  const part = (type: string, text: string) => [`Content-Type: ${type}; charset="UTF-8"`, "Content-Transfer-Encoding: base64", "", ...b64Lines(text)];
  const lines = !i.html
    ? [...head, ...part("text/plain", i.body)]
    : (() => {
        const boundary = `roadie_${randomBytes(12).toString("hex")}`;
        return [...head, `Content-Type: multipart/alternative; boundary="${boundary}"`, "",
          `--${boundary}`, ...part("text/plain", i.body), `--${boundary}`, ...part("text/html", i.html), `--${boundary}--`, ""];
      })();
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}

/**
 * Gmail API calls in flight at once, per mailbox, across every client in this server. Gmail allows each mailbox only so
 * many quota units a minute (a message read costs 5, a thread 10) and a search reads up to 50 messages: firing them all at
 * once is what tripped "Units per minute per user" (2026-12-10).
 */
export const GMAIL_PARALLEL = 4;
const slots = limiter(GMAIL_PARALLEL);

export function googleGmail(tokenFor: (account: string, force?: boolean) => Promise<string>, baseUrl = "https://gmail.googleapis.com/gmail/v1/users/me"): GmailService {
  const callAs = (account: string | undefined) => {
    if (!account) throw new IntegrationError("gmail", 400, "Which mailbox? Gmail needs the account");
    const call = googleJson("gmail", baseUrl, (force) => tokenFor(account, force));
    return <T>(...a: Parameters<typeof call>) => slots(account, () => call<T>(...a));
  };
  const getMessage = (account: string, id: string, brief?: boolean) => callAs(account)<GMessage>("GET", `/messages/${encodeURIComponent(id)}`, {
    query: { format: brief ? "metadata" : "full" },
  });

  async function getThread(id: string, account?: string, opts?: { unsent?: boolean }): Promise<MailThread> {
    const t = await callAs(account)<{ id: string; messages?: GMessage[] }>("GET", `/threads/${encodeURIComponent(id)}`, { query: { format: "full" } });
    // Not yet sent: a draft, or a message waiting on Gmail's Schedule send.
    const messages = (t.messages ?? []).filter((m) => opts?.unsent || !unsentOf(m)).map((m) => toMessage(m, account!));
    return { id: t.id, subject: messages[0]?.subject ?? "", messages, lastDate: messages[messages.length - 1]?.date ?? "" };
  }

  /** In-Reply-To / References for answering in a thread, from its last message. */
  async function replyHeaders(account: string, threadId: string) {
    const t = await callAs(account)<{ messages?: GMessage[] }>("GET", `/threads/${encodeURIComponent(threadId)}`, { query: { format: "metadata" } });
    const last = t.messages?.[t.messages.length - 1]?.payload;
    return { messageId: header(last, "message-id"), references: header(last, "references") };
  }

  async function encode(i: MailInput) {
    return { raw: rawMessage(i, i.threadId ? await replyHeaders(i.account, i.threadId) : undefined), ...(i.threadId ? { threadId: i.threadId } : {}) };
  }

  const toDraft = (d: { id: string; message: GMessage }, account: string): MailDraft => {
    const m = toMessage(d.message, account);
    return { id: d.id, account, to: m.to, cc: m.cc, subject: m.subject, body: m.body, threadId: d.message.threadId, date: m.date };
  };

  return {
    async send(i) {
      const sent = await callAs(i.account)<{ id: string; threadId: string }>("POST", "/messages/send", { body: await encode(i) });
      return { id: sent.id, threadId: sent.threadId, account: i.account, direction: "sent", from: i.account, fromName: "", to: i.to, cc: i.cc ?? [], subject: i.subject, body: i.body, date: new Date().toISOString() };
    },
    async createDraft(i) {
      const d = await callAs(i.account)<{ id: string; message: { id: string; threadId: string } }>("POST", "/drafts", { body: { message: await encode(i) } });
      return { id: d.id, account: i.account, to: i.to, cc: i.cc ?? [], subject: i.subject, body: i.body, threadId: d.message.threadId, messageId: d.message.id, date: new Date().toISOString() };
    },
    async listDrafts(account) {
      const r = await callAs(account)<{ drafts?: { id: string }[] }>("GET", "/drafts", { query: { maxResults: "25" } });
      return Promise.all((r.drafts ?? []).map(async (d) =>
        toDraft(await callAs(account)<{ id: string; message: GMessage }>("GET", `/drafts/${encodeURIComponent(d.id)}`, { query: { format: "full" } }), account!)));
    },
    async listMessages(o = {}) {
      if (o.threadId) return (await getThread(o.threadId, o.account)).messages;
      const r = await callAs(o.account)<{ messages?: { id: string }[] }>("GET", "/messages", { query: { q: o.q, maxResults: String(o.max ?? 50) } });
      return Promise.all((r.messages ?? []).map(async (m) => toMessage(await getMessage(o.account!, m.id, o.brief), o.account!)));
    },
    async listThreads(account) {
      const r = await callAs(account)<{ threads?: { id: string }[] }>("GET", "/threads", { query: { maxResults: "20" } });
      return Promise.all((r.threads ?? []).map((t) => getThread(t.id, account)));
    },
    getThread,
    async draftIdOf(account, messageId) {
      let pageToken: string | undefined;
      for (let page = 0; page < 5; page++) {
        const r = await callAs(account)<{ drafts?: { id: string; message: { id: string } }[]; nextPageToken?: string }>("GET", "/drafts", { query: { maxResults: "500", ...(pageToken ? { pageToken } : {}) } });
        const hit = r.drafts?.find((d) => d.message.id === messageId);
        if (hit || !r.nextPageToken) return hit?.id;
        pageToken = r.nextPageToken;
      }
      return undefined;
    },
    async draftStatus(account, d) {
      const missing = (e: unknown) => e instanceof IntegrationError && e.status === 404;
      // Still in Drafts: not sent, not scheduled (Schedule send takes it out of Drafts).
      const still = d.draftId && await callAs(account)("GET", `/drafts/${encodeURIComponent(d.draftId)}`, { query: { format: "minimal" } }).then(() => true, (e) => { if (missing(e)) return false; throw e; });
      if (still) return { state: "draft" };
      const t = await callAs(account)<{ id: string; messages?: GMessage[] }>("GET", `/threads/${encodeURIComponent(d.threadId)}`, { query: { format: "minimal" } })
        .catch((e) => { if (missing(e)) return null; throw e; });
      if (!t) return { state: "gone" };
      const msgs = t.messages ?? [];
      const sent = msgs.filter((m) => m.labelIds?.includes("SENT") && !unsentOf(m));
      // Sending a draft keeps its message id; failing that, the first sent message since the draft was made.
      const since = Date.parse(d.at) - 60_000;
      const hit = sent.find((m) => m.id === d.messageId) ?? sent.filter((m) => Number(m.internalDate ?? 0) >= since).sort((a, b) => Number(a.internalDate) - Number(b.internalDate))[0];
      if (hit) {
        const thread = await getThread(d.threadId, account);
        const message = thread.messages.find((m) => m.id === hit.id) ?? toMessage(await getMessage(account, hit.id), account);
        return { state: "sent", message, thread };
      }
      // Cancel send in Gmail puts a scheduled message back in Drafts, under a new draft id.
      const left = msgs.map((m) => unsentOf(m)).filter(Boolean);
      return { state: left.includes("scheduled") ? "scheduled" : left.includes("draft") ? "draft" : "gone" };
    },
    async getSignature(account) {
      const r = await callAs(account)<{ sendAs?: { sendAsEmail?: string; isPrimary?: boolean; signature?: string }[] }>("GET", "/settings/sendAs");
      return r.sendAs?.find((a) => a.isPrimary)?.signature ?? "";
    },
  };
}
