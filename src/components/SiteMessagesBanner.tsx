"use client";
import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Link, { useArtist } from "@/lib/artist";
import { runCommand } from "@/lib/commands";

/** Website › Forms fires this once it has shown the messages, so the banner clears without a reload. */
export const SITE_MESSAGES_SEEN = "roadie:site-messages-seen";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * The website-messages alert: for admins of an artist with a website, a row above the nav whenever a visitor's contact message
 * has come in that they haven't looked at yet (command site.forms.alert), saying how many weren't emailed. It is checked when the
 * app opens, when the tab comes back and every five minutes; opening Website › Forms clears it. So a message is never missed
 * because its email failed: it is in Roadie, and the app says so.
 */
export function SiteMessagesBanner() {
  const { artistId, role, doc: artist } = useArtist();
  const on = role === "admin" && !!artist?.features?.sites;
  const path = usePathname();
  const [alert, setAlert] = useState<{ new: number; notEmailed: number } | null>(null);

  const check = useCallback(async () => {
    if (!on || document.visibilityState === "hidden") return;
    try { setAlert(await runCommand<{ new: number; notEmailed: number }>("site.forms.alert", {})); } catch { /* no site yet, or offline: nothing to say */ }
  }, [on]);

  useEffect(() => {
    if (!on) return;
    void check();
    const t = setInterval(() => void check(), 300_000);
    const seen = () => setAlert(null);
    document.addEventListener("visibilitychange", check);
    window.addEventListener(SITE_MESSAGES_SEEN, seen);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", check); window.removeEventListener(SITE_MESSAGES_SEEN, seen); };
  }, [on, check, artistId]);

  if (!on || !alert || alert.new === 0 || path.endsWith("/website")) return null;
  const text = alert.notEmailed === alert.new
    ? `${plural(alert.new, "website message")} ${alert.new === 1 ? "wasn’t" : "weren’t"} emailed to you`
    : `${plural(alert.new, "new website message")}${alert.notEmailed ? ` · ${alert.notEmailed} not emailed` : ""}`;
  return (
    <div className="shrink-0 bg-[var(--strong)] text-[var(--on-strong)] print:hidden" role="status" data-testid="site-messages-banner">
      <Link href="/website" className="flex min-h-11 items-center gap-2 px-4 text-sm font-semibold text-[var(--on-strong)] no-underline hover:underline min-[900px]:px-5 min-[900px]:text-[0.9375rem]" data-testid="site-messages-link">
        {text}<span className="font-normal underline">Read {alert.new === 1 ? "it" : "them"}</span>
      </Link>
    </div>
  );
}
