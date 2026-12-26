"use client";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog, ErrorBox, useCommand } from "@/components/ui";
import { runCommand } from "@/lib/commands";
import { fmtInstant } from "@/lib/timezone";
import { useZone } from "@/lib/artist";
import { PLATFORM_LABEL, SOCIAL_PLATFORMS, type SocialPlatform } from "@/lib/platforms";

interface Account {
  platform: SocialPlatform; configured: boolean; problem: string | null;
  connection: { account: { id: string; name: string }; connectedBy: { uid: string; name: string }; connectedAt: string } | null;
}
const isPlatform = (p: string | null): p is SocialPlatform => (SOCIAL_PLATFORMS as readonly string[]).includes(p ?? "");

const WHAT: Record<SocialPlatform, string> = {
  facebook: "The band's Facebook Page. Log in as someone with full control of it and tick only that Page.",
  youtube: "The band's YouTube channel. Pick the Google account, then the channel, that the band posts from.",
  tiktok: "The band's TikTok. Each post goes to its TikTok inbox to finish in the app, or straight to the profile.",
};

/**
 * Settings › Integrations › Facebook, YouTube & TikTok (admins): a row each, connected with that platform's own sign-in. It
 * comes back to this page with ?social&social_code&social_state, finished here as the signed-in admin (social.finishConnect).
 */
export function SocialCard() {
  const zone = useZone();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const { call, error, busy, setError } = useCommand();
  const [note, setNote] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<Account | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const q = new URLSearchParams(window.location.search);
    const from = q.get("social"), code = q.get("social_code"), state = q.get("social_state"), denied = q.get("social_error");
    const label = isPlatform(from) ? PLATFORM_LABEL[from] : "It";
    if (from) window.history.replaceState(null, "", window.location.pathname);
    if (denied) setError(/denied|cancel/i.test(denied) ? `${label} wasn't connected: the sign-in was cancelled.` : `${label} wasn't connected: ${denied}.`);
    const status = () => runCommand<{ accounts: Account[] }>("social.status", {});
    (code && state ? runCommand<{ accounts: Account[] }>("social.finishConnect", { code, state }) : status()).then(
      (s) => { setAccounts(s.accounts); if (code) setNote(`${label} is connected.`); },
      (e: Error) => { setError(e.message); status().then((s) => setAccounts(s.accounts), () => undefined); });
  }, [setError]);

  async function connect(platform: SocialPlatform) {
    const r = await call<{ url: string }>("social.connectUrl", { platform });
    if (r) window.location.assign(r.url);
  }
  async function disconnect(platform: SocialPlatform) {
    setNote(null); setLeaving(null);
    const s = await call<{ accounts: Account[] }>("social.disconnect", { platform });
    if (s) setAccounts(s.accounts);
  }

  return (
    <section className="card" data-testid="social-card" aria-labelledby="social-title">
      <div className="card-head"><h2 id="social-title">Facebook, YouTube &amp; TikTok</h2></div>
      {!accounts ? <p className="s m-0" data-testid="social-loading">Loading…</p> : (
        <ul className="m-0 grid list-none gap-4 p-0">
          {accounts.map((a) => {
            const c = a.connection, label = PLATFORM_LABEL[a.platform];
            return (
              <li key={a.platform} className="flex flex-wrap items-start justify-between gap-3" data-testid={`social-${a.platform}`}>
                <div className="grid min-w-0 flex-[1_1_16rem] gap-1">
                  <p className="m-0"><b>{label}</b>{c && <> · <span data-testid={`social-${a.platform}-account`}>{c.account.name}</span></>}{" "}
                    {c && (a.problem ? <span className="chip y" data-testid={`social-${a.platform}-again`}>Sign in again</span> : <span className="chip g" data-testid={`social-${a.platform}-working`}>Working</span>)}</p>
                  {c ? <p className="s m-0">Connected by {c.connectedBy.name} on {fmtInstant(c.connectedAt, zone, { month: "short", day: "numeric" })}</p>
                    : <p className="s m-0">{a.configured ? WHAT[a.platform] : "Not set up on this server yet (see docs/SOCIAL-APPS.md)."}</p>}
                  {c && a.problem && <p className="err m-0" data-testid={`social-${a.platform}-problem`}>{a.problem}</p>}
                </div>
                <div className="flex gap-2">
                  {c && <button type="button" className="btn quiet" disabled={busy} onClick={() => setLeaving(a)} data-testid={`social-${a.platform}-disconnect`}>Disconnect</button>}
                  {a.configured && (!c || a.problem) && <button type="button" className="btn acc" disabled={busy} onClick={() => void connect(a.platform)} data-testid={`social-${a.platform}-connect`}>{c ? "Connect again" : `Connect ${label}`}</button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {note && <p className="s m-0" role="status" data-testid="social-note">{note}</p>}
      <ConfirmDialog open={!!leaving} danger title={`Disconnect ${leaving?.connection?.account.name ?? ""}?`} confirmLabel="Disconnect" busy={busy}
        body={<p>Admins can&apos;t post to {leaving ? PLATFORM_LABEL[leaving.platform] : "it"} from Roadie until someone connects again.</p>}
        onConfirm={() => { if (leaving) void disconnect(leaving.platform); }} onCancel={() => setLeaving(null)} testid="social-disconnect-confirm" />
      <ErrorBox error={error} />
    </section>
  );
}
