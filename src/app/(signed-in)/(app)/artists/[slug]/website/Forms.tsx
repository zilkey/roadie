"use client";
import { useCallback, useEffect, useState } from "react";
import { ConfirmDialog, ErrorBox, useCommand, NativeSelect, TextArea, TextInput } from "@/components/ui";
import { runCommand } from "@/lib/commands";
import { parseSignupPaste } from "@/lib/signupForm";
import { SITE_MESSAGES_SEEN } from "@/components/SiteMessagesBanner";
import { date } from "@/lib/format";

/** What site.forms returns (src/server/commands/sites.ts). */
const SPAM_WHY: Record<string, string> = {
  honeypot: " (it filled in a hidden field)", links: " (too many links)", unconfirmed: " (the sender’s browser never confirmed it: a bot, or a browser with JavaScript off)",
};
interface Message { id: string; name: string; email: string; message: string; at: string; state: "pending" | "sent" | "failed" | "spam"; to: string | null; error: string | null; why: "honeypot" | "links" | "unconfirmed" | null; resend: boolean }
interface Forms {
  contactEmail: string | null; sendsFrom: string | null; hasContact: boolean; hasSignup: boolean;
  signup: "kit" | "provider" | "link" | "roadie" | "off"; signupHost: string | null; messages: Message[];
  kit: { account: string; forms: { id: number; name: string }[]; formId: number | null; webhooks: boolean; webhookError: string | null; lastDeliveryAt: string | null; refusing: boolean } | null;
}

const when = (iso: string) => date(iso, { time: true });
const signupText = (f: Forms) =>
  f.signup === "kit" ? (f.kit?.formId ? "Signups go on your email list in Kit right away. Kit emails each one a link to confirm."
    : "Signups are saved in Roadie, but none go to Kit until you choose a Kit form below.")
    : f.signup === "provider" ? `Signups go straight to ${f.signupHost}.`
    : f.signup === "link" ? `The signup button opens ${f.signupHost}.`
      : f.signup === "roadie" ? "Signups are saved to your Email list in Roadie, which you can export. Connect an email provider to send newsletters."
        : "No signup yet: turn on the fan list, or connect an email provider.";

/**
 * Website › Forms (docs/designs/sites/forms-email.md): where contact messages are emailed (saved as you leave the box), the Kit
 * connection (at once), another list provider's form (written to the draft's site.json, so it goes live with the next publish),
 * and the messages received.
 */
export function SiteForms({ onDraftChange }: { onDraftChange: () => void }) {
  const [forms, setForms] = useState<Forms | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [to, setTo] = useState("");
  const [paste, setPaste] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [pasteErr, setPasteErr] = useState<string | null>(null);
  const cmd = useCommand();

  const load = useCallback(async () => {
    try {
      const f = await runCommand<Forms>("site.forms", {});
      setForms(f); setTo(f.contactEmail ?? ""); setLoadErr(null);
      // They are on screen now: clear the app's "new website messages" banner for this admin.
      void runCommand("site.forms.seen", {}).then(() => window.dispatchEvent(new Event(SITE_MESSAGES_SEEN))).catch(() => undefined);
    } catch (e) { setLoadErr((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function saveTo() {
    if (!forms || to.trim().toLowerCase() === (forms.contactEmail ?? "")) return;
    setNote(null);
    if (await cmd.call("site.settings.update", { contactEmail: to.trim() })) { setNote("Saved."); await load(); }
  }

  async function resend(id: string) {
    setNote(null);
    const r = await cmd.call<{ state: "sent" | "failed"; to?: string }>("site.forms.resend", { id });
    if (r) { setNote(r.state === "sent" ? `Emailed to ${r.to}.` : null); await load(); }
  }

  // Deleting messages is for good (nothing to Undo), so it asks first.
  const [asking, setAsking] = useState<null | { input: { ids: string[] } | { spam: true }; ask: string }>(null);
  const remove = (input: { ids: string[] } | { spam: true }, ask: string) => setAsking({ input, ask });
  async function doRemove(input: { ids: string[] } | { spam: true }) {
    setAsking(null);
    setNote(null);
    const r = await cmd.call<{ deleted: number }>("site.forms.delete", input);
    if (r) { setNote(r.deleted === 1 ? "Deleted 1 message." : `Deleted ${r.deleted} messages.`); await load(); }
  }

  async function kit(name: string, input: object, done: string) {
    setNote(null);
    if (await cmd.call(name, input)) { setNote(done); setApiKey(""); await load(); onDraftChange(); }
  }

  /** Change one key of the draft's site.json, keeping the rest. */
  async function saveConfig(change: (c: Record<string, unknown>) => void, done: string) {
    setNote(null);
    let config: Record<string, unknown> = {};
    try { config = JSON.parse((await runCommand<{ body: string }>("site.read", { path: "site.json" })).body); } catch { /* no site.json yet */ }
    change(config);
    if (await cmd.call("site.write", { path: "site.json", body: JSON.stringify(config) })) { setNote(done); setPaste(""); await load(); onDraftChange(); }
  }
  function connect() {
    const r = parseSignupPaste(paste);
    if ("error" in r) { setPasteErr(r.error); return; }
    setPasteErr(null);
    void saveConfig((c) => { c.signupForm = r; delete c.signupUrl; }, "Connected. Publish to put it on the site.");
  }

  if (loadErr) return <div className="err" role="alert">{loadErr}</div>;
  if (!forms) return null;
  return (
    <section className="card grid gap-4" data-testid="site-forms">
      
      <div className="grid gap-1">
        <label className="grid gap-1 text-sm">Email contact messages to
          <TextInput type="email" value={to} placeholder={forms.sendsFrom ?? "you@example.com"} data-testid="site-contact-email"
            onChange={(e) => setTo(e.target.value)} onBlur={() => void saveTo()} onKeyDown={(e) => { if (e.key === "Enter") void saveTo(); }} />
        </label>
        <p className="s">
          {forms.sendsFrom ? `Sent from ${forms.sendsFrom}; Reply answers the visitor.` : "No admin has connected Gmail (Settings › Google), so messages are only listed here."}
          {!forms.hasContact && " No page has a contact form yet: ask Roadie to add one."}
        </p>
      </div>

      <div className="grid gap-1 text-sm">
        <b>Mailing list</b>
        <span data-testid="site-signup-state">{signupText(forms)}</span>
        {forms.kit ? (
          <div className="grid gap-2" data-testid="site-kit">
            <span>Connected to Kit: <b>{forms.kit.account}</b></span>
            <label className="grid gap-1">Kit form new signups go through (it sends the confirmation email)
              <NativeSelect value={forms.kit.formId ?? ""} disabled={cmd.busy} data-testid="site-kit-form"
                onChange={(e) => { if (e.target.value) void kit("site.kit.setForm", { formId: Number(e.target.value) }, "Saved."); }}>
                {forms.kit.formId === null && <option value="">Choose a form</option>}
                {forms.kit.forms.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </NativeSelect>
            </label>
            {forms.kit.formId === null && (
              <div className="err" role="alert" data-testid="site-kit-noform">
                {forms.kit.forms.length
                  ? "No Kit form is chosen, so signups are waiting in Roadie and none reach Kit. Choose one above, then press Put them on the list on the Email list page."
                  : "Your Kit account has no forms, so signups are waiting in Roadie and none reach Kit. Make a form in Kit (Grow › Landing Pages & Forms), then disconnect and connect again."}
              </div>
            )}
            {!forms.kit.webhooks
              ? <div className="err" role="alert">Updates from Kit are off: {forms.kit.webhookError} Disconnect and connect again.</div>
              : forms.kit.refusing
                ? <div className="err" role="alert" data-testid="site-kit-webhooks">Kit is sending updates Roadie can’t verify, so unsubscribes and bounces aren’t reaching Roadie. Disconnect and connect again.</div>
                : <span className="s" data-testid="site-kit-webhooks">{forms.kit.lastDeliveryAt
                  ? `Updates from Kit are working: the last one came ${when(forms.kit.lastDeliveryAt)}. Confirmations, unsubscribes, bounces and complaints show on your Email list.`
                  : "Updates from Kit are set up; none has come yet. Confirmations, unsubscribes, bounces and complaints will show on your Email list."}</span>}
            <div><button type="button" className="btn quiet" data-testid="site-kit-disconnect" disabled={cmd.busy} onClick={() => void kit("site.kit.disconnect", {}, "Kit disconnected.")}>Disconnect Kit</button></div>
          </div>
        ) : (
          <>
            <label className="grid gap-1">Kit API key (Kit: Settings › Developer › v4 keys)
              <TextInput type="password" autoComplete="off" value={apiKey} data-testid="site-kit-key" onChange={(e) => setApiKey(e.target.value)} />
            </label>
            <div><button type="button" className="btn ghost" data-testid="site-kit-connect" disabled={cmd.busy || !apiKey.trim()} onClick={() => void kit("site.kit.connect", { apiKey: apiKey.trim() }, "Kit connected.")}>Connect Kit</button></div>
          </>
        )}
        {!forms.kit && <><label className="grid gap-1">Or another provider&apos;s form code
          <TextArea rows={3} value={paste} data-testid="site-signup-paste" onChange={(e) => setPaste(e.target.value)} />
        </label>
        {pasteErr && <div className="err" role="alert">{pasteErr}</div>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn ghost" data-testid="site-signup-connect" disabled={cmd.busy || !paste.trim()} onClick={connect}>Connect</button>
          {forms.signup === "provider" && <button type="button" className="btn quiet" data-testid="site-signup-disconnect" disabled={cmd.busy} onClick={() => void saveConfig((c) => { delete c.signupForm; }, "Disconnected. Publish to change the site.")}>Disconnect</button>}
        </div></>}
      </div>

      <ConfirmDialog open={!!asking} danger title={asking?.ask ?? ""} confirmLabel="Delete" busy={cmd.busy} body={<p>This can&apos;t be undone.</p>}
        onConfirm={() => asking && void doRemove(asking.input)} onCancel={() => setAsking(null)} testid="site-delete-confirm" />
      {note && <div className="ok" role="status" data-testid="site-forms-done">{note}</div>}
      <ErrorBox error={cmd.error} />

      <div className="grid gap-2 text-sm" id="messages">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <b>Messages</b>
          {forms.messages.some((m) => m.state === "spam") && (
            <button type="button" className="btn quiet" data-testid="site-messages-delete-spam" disabled={cmd.busy}
              onClick={() => void remove({ spam: true }, "Delete every message marked as spam?")}>Delete all spam</button>
          )}
        </div>
        <p className="s">Every message sent through your website is kept here, whether or not its email went out, until you delete it.</p>
        {forms.messages.length === 0 ? <p className="s">None yet.</p> : (
          <ul className="grid gap-2" data-testid="site-messages">
            {forms.messages.map((m) => (
              <li key={m.id} className="grid gap-1 border-b border-divider pb-2">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 break-words"><b>{m.name}</b> · <a href={`mailto:${m.email}`}>{m.email}</a> <span className="text-muted">· {when(m.at)}</span></span>
                  <button type="button" className="btn quiet shrink-0" data-testid="site-message-delete" disabled={cmd.busy} aria-label={`Delete the message from ${m.name}`}
                    onClick={() => void remove({ ids: [m.id] }, `Delete the message from ${m.name}?`)}>Delete</button>
                </span>
                <span className="whitespace-pre-wrap break-words">{m.message}</span>
                <span className={m.resend ? "text-danger" : "text-muted"} data-testid="site-message-state">
                  {m.state === "sent" ? `Emailed to ${m.to}` : m.state === "spam" ? `Looks like spam: not emailed${SPAM_WHY[m.why ?? ""] ?? ""}` : m.state === "failed" ? `Not emailed: ${m.error}` : m.resend ? "Not emailed: sending it was cut off" : "Sending"}
                  {m.resend && <> <button type="button" className="btn quiet" data-testid="site-message-resend" disabled={cmd.busy} onClick={() => void resend(m.id)}>Resend</button></>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
