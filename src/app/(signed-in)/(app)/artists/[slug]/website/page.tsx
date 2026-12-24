"use client";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { AdminOnly } from "@/components/Guard";
import { Button, Dialog, ErrorBox, PageHeader, StatusBadge, TabBar, TableLoading, useCommand, useTabParam, NativeSelect, TextInput } from "@/components/ui";
import { runCommand } from "@/lib/commands";
import { SiteForms } from "./Forms";
import { SitePhotos } from "./Photos";
import { date } from "@/lib/format";

/** What site.status returns (src/server/commands/sites.ts). */
interface Version { n: number; site: "live" | "staging"; kind: string; state: string; by: string; byName: string | null; from: "claude" | "roadie" | null; at: string; note: string | null; current: boolean; fromVersion: number | null; rebuildable: boolean; error: string | null; files: number }
interface Status {
  name: string; urls: { live: string; staging: string }; liveVersion: number | null; stagingVersion: number | null;
  changes: { path: string; change: string }[]; stagingChanges: { path: string; change: string }[];
  showsChanged: { live: boolean; staging: boolean }; autoRefresh: boolean; refreshPaused: { live: boolean; staging: boolean };
  publishing: boolean; checkedAt: string | null; lastError: string | null; pages: { path: string; url: string }[]; versions: Version[];
}
type View = "draft" | "staging" | "live";

const KIND: Record<string, string> = { publish: "Publish", promote: "Promote staging", rollback: "Roll back", refresh: "Data refresh (shows changed)", reconcile: "Released outside Roadie" };
const when = (iso: string) => date(iso, { time: true });
const pageLabel = (p: string) => (p === "index.html" ? "Home" : p.replace(/\.html$/, "").replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()));

type Tab = "preview" | "photos" | "forms";
const TABS: readonly Tab[] = ["preview", "photos", "forms"];

export default function WebsitePage() { return <AdminOnly><Suspense fallback={null}><WebsiteBody /></Suspense></AdminOnly>; }

/**
 * The Website section (docs/designs/sites, Decision 8): the preview with a page picker, Draft / Staging / Live and Desktop /
 * Phone switches; "N changes not published", Publish (top right), and Publish to staging, Promote staging and History in the ⋯ menu;
 * History has View and Roll back. Tabs Preview · Photos · Forms (?tab=). Editing is Roadie's chat (the panel beside the page): ask it
 * to change a page and the preview updates. Publishing asks first, since it leaves Roadie.
 */
function WebsiteBody() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [page, setPage] = useState("index.html");
  const [view, setView] = useState<View>("draft");
  const [phone, setPhone] = useState(false);
  const [viewN, setViewN] = useState<number | null>(null);
  const [html, setHtml] = useState<string>("");
  const [confirm, setConfirm] = useState<null | { kind: "staging" | "live" | "promote" } | { kind: "rollback"; v: Version }>(null);
  const [note, setNote] = useState("");
  const [history, setHistory] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const cmd = useCommand();
  const [tab, setTab] = useTabParam<Tab>(TABS);
  // Older links ended in #photos or #messages: land on that tab.
  useEffect(() => {
    const h = window.location.hash;
    if (h === "#photos" || h === "#messages") setTab(h === "#photos" ? "photos" : "forms");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async () => {
    try { setStatus(await runCommand<Status>("site.status", {})); setLoadErr(null); } catch (e) { setLoadErr((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const n = viewN ?? (view === "live" ? status?.liveVersion : view === "staging" ? status?.stagingVersion : null) ?? null;
  const previewKey = `${page}|${view}|${n ?? "draft"}`;
  const loadPreview = useCallback(async () => {
    if (view !== "draft" && !n && viewN === null) { setHtml(""); return; }
    try {
      const r = await runCommand<{ html: string }>("site.preview", { path: page, ...(view !== "draft" || viewN ? { n: n ?? undefined } : {}) });
      setHtml(r.html);
    } catch (e) { setHtml(`<p style="font:14px system-ui;padding:2rem;color:#666">${String((e as Error).message).replace(/</g, "&lt;")}</p>`); }
  }, [page, view, n, viewN]);
  useEffect(() => { void loadPreview(); }, [previewKey, loadPreview]);

  // Roadie edits the draft from the chat panel: keep the preview and the change count current while the page is open.
  useEffect(() => {
    if (view !== "draft" || viewN) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") { void loadPreview(); void load(); } }, 4000);
    const f = () => { void loadPreview(); void load(); };
    window.addEventListener("focus", f);
    return () => { clearInterval(t); window.removeEventListener("focus", f); };
  }, [view, viewN, loadPreview, load]);

  const pages = useMemo(() => status?.pages ?? [], [status]);

  async function act() {
    if (!confirm) return;
    let r: { n?: number } | undefined;
    if (confirm.kind === "rollback") r = await cmd.call("site.rollback", { site: confirm.v.site, n: confirm.v.n });
    else if (confirm.kind === "promote") r = await cmd.call("site.promote", note ? { note } : {});
    else r = await cmd.call("site.publish", { site: confirm.kind, ...(note ? { note } : {}) });
    if (r) {
      setDone(confirm.kind === "rollback" ? `Version ${r.n} rolls ${confirm.v.site} back to version ${confirm.v.n}.` : `Version ${r.n} is live on ${confirm.kind === "staging" ? "staging" : "the live site"}.`);
      setConfirm(null); setNote(""); await load(); await loadPreview();
    }
  }

  if (loadErr) return <div className="grid gap-6"><PageHeader title="Website" /><div className="err" role="alert">{loadErr}</div></div>;
  if (!status) return <div className="grid gap-6"><PageHeader title="Website" /><TableLoading testid="site-loading" /></div>;

  const changes = status.changes.length;
  const viewing = viewN ? status.versions.find((v) => v.n === viewN) : undefined;
  return (
    <div className="grid gap-4" data-testid="website">
      <PageHeader
        title="Website"
        meta={<>
          <a href={status.urls.live} target="_blank" rel="noopener" data-testid="site-live-url">{status.urls.live.replace(/^https:\/\//, "")}</a>
          {" · staging "}<a href={status.urls.staging} target="_blank" rel="noopener" data-testid="site-staging-url">{status.urls.staging.replace(/^https:\/\//, "")}</a>
        </>}
        primary={<Button variant="primary" testid="site-publish" disabled={status.publishing} onClick={() => setConfirm({ kind: "live" })}>Publish</Button>}
        menu={{ label: "Website actions", testid: "site-actions", listTestid: "site-menu", items: (
          <>
            <button type="button" role="menuitem" className="menu-item" data-testid="site-publish-staging" disabled={status.publishing} onClick={() => setConfirm({ kind: "staging" })}>Publish to staging</button>
            {status.stagingVersion && <button type="button" role="menuitem" className="menu-item" data-testid="site-promote" disabled={status.publishing} onClick={() => setConfirm({ kind: "promote" })}>Promote staging</button>}
            <button type="button" role="menuitem" className="menu-item" data-testid="site-history" onClick={() => setHistory(true)}>History</button>
          </>
        ) }}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" data-testid="site-state">
        <span data-testid="site-changes">{changes ? `${changes} change${changes === 1 ? "" : "s"} not published` : status.liveVersion ? "Live matches the draft" : "Not published yet"}</span>
        {status.showsChanged.live && !status.autoRefresh && <span className="text-muted">Shows changed since the last publish</span>}
        {status.refreshPaused.live && <span className="text-muted" data-testid="site-paused">Shows aren&apos;t updating after a rollback; publish to resume</span>}
        {status.publishing && <span className="text-muted">Publishing…</span>}
        {status.lastError && <span className="text-muted">Last check: {status.lastError}</span>}
      </div>
      {done && <div className="ok" role="status" data-testid="site-done">{done}</div>}
      <ErrorBox error={cmd.error} />

      <TabBar<Tab> testid="site-tab" label="Website" value={tab} onChange={setTab} options={[["preview", "Preview"], ["photos", "Photos"], ["forms", "Forms"]]} />
      {tab === "preview" && <div className="flex flex-col gap-4 tablet:flex-row tablet:items-start tablet:gap-6">
        {/* The site's pages: a side list like Booking's (a select on a phone), with the preview beside it. */}
        <div className="hidden tablet:sticky tablet:top-6 tablet:block tablet:w-48 tablet:shrink-0 desk:w-56">
        <nav aria-label="Pages" data-testid="site-pages" className="section-nav">
          <div className="section-nav-head">Pages</div>
          {pages.map((p) => (
            <button key={p.path} type="button" aria-current={page === p.path ? "page" : undefined} data-testid={`site-page-${p.path.replace(/\.html$/, "")}`}
              className={`menu-item${page === p.path ? " bg-accent-soft text-accent" : ""}`} onClick={() => setPage(p.path)}>{pageLabel(p.path)}</button>
          ))}
        </nav>
        </div>
        <NativeSelect className="tablet:hidden" aria-label="Page" value={page} data-testid="site-page-select" onChange={(e) => setPage(e.target.value)}>
          {pages.map((p) => <option key={p.path} value={p.path}>{pageLabel(p.path)}</option>)}
        </NativeSelect>
        <div className="grid min-w-0 flex-1 gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex gap-1" role="group" aria-label="Version">
            {(["draft", "staging", "live"] as const).map((v) => (
              <button key={v} type="button" className="pick" aria-pressed={view === v && !viewN} data-testid={`site-view-${v}`} onClick={() => { setView(v); setViewN(null); }}>{v[0].toUpperCase() + v.slice(1)}</button>
            ))}
          </span>
          <span className="ml-auto flex gap-1" role="group" aria-label="Width">
            <button type="button" className="pick" aria-pressed={!phone} onClick={() => setPhone(false)}>Desktop</button>
            <button type="button" className="pick" aria-pressed={phone} data-testid="site-phone" onClick={() => setPhone(true)}>Phone</button>
          </span>
        </div>
        {viewing && <div className="text-sm" data-testid="site-viewing">Viewing version {viewing.n} ({viewing.site}) · <button type="button" className="btn quiet" onClick={() => setViewN(null)}>Back to the {view}</button></div>}
        {view !== "draft" && !n && !viewN
          ? <p className="s" data-testid="site-empty">Nothing is published to {view} yet.</p>
          : <div className="rounded-control border border-border bg-white" style={{ height: "70vh", maxWidth: phone ? 390 : "100%", margin: phone ? "0 auto" : undefined, width: "100%" }}>
              {/* Scripts run, but with no origin of their own: never add allow-same-origin, which would give the site's script this app. */}
              <iframe title="Website preview" data-testid="site-preview" sandbox="allow-scripts allow-popups" srcDoc={html} style={{ width: "100%", height: "100%", border: 0, borderRadius: 8 }} />
            </div>}
        {/<iframe[^>]+youtube/.test(html) && <p className="s" data-testid="site-video-note">YouTube videos don&apos;t play in this preview. They play on staging and the live site.</p>}
        <p className="s">Ask Roadie or Claude to change the site (&ldquo;make the bio shorter&rdquo;, &ldquo;put this photo on the home page&rdquo;, &ldquo;publish to staging&rdquo;). Changes go to the draft; nothing goes public until you publish, here or by asking.</p>
        </div>
      </div>}
      {tab === "photos" && <SitePhotos onDraftChange={() => { void load(); void loadPreview(); }} />}
      {tab === "forms" && <SiteForms onDraftChange={() => { void load(); void loadPreview(); }} />}

      <Dialog open={!!confirm} onClose={() => setConfirm(null)} title={confirm?.kind === "rollback" ? `Roll back to version ${confirm.v.n}?` : confirm?.kind === "promote" ? "Promote staging to the live site?" : confirm?.kind === "staging" ? "Publish the draft to staging?" : "Publish the draft to the live site?"} testid="site-confirm">
        {confirm && confirm.kind !== "rollback" && confirm.kind !== "promote" && (
          <div className="grid gap-1 text-sm">
            {(confirm.kind === "staging" ? status.stagingChanges : status.changes).length
              ? <><span>Changed files:</span><ul className="list-disc pl-6">{(confirm.kind === "staging" ? status.stagingChanges : status.changes).map((c) => <li key={c.path}>{c.path} <span className="text-muted">({c.change})</span></li>)}</ul></>
              : <span className="text-muted">No file changes; the show list is rendered fresh.</span>}
          </div>
        )}
        {confirm?.kind === "promote" && <p className="text-sm">The live site gets what staging serves (version {status.stagingVersion}){status.showsChanged.staging ? ". Shows have changed since staging was published; live gets today's list." : "."}</p>}
        {confirm?.kind === "rollback" && <p className="text-sm">The {confirm.v.site} site serves version {confirm.v.n} again. Shows stop updating there until the next publish.</p>}
        {confirm && confirm.kind !== "rollback" && <label className="grid gap-1 text-sm">Note (optional)<TextInput value={note} onChange={(e) => setNote(e.target.value)} data-testid="site-note" /></label>}
        <ErrorBox error={cmd.error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn quiet" onClick={() => setConfirm(null)}>Cancel</button>
          <button type="button" className="btn acc" disabled={cmd.busy} data-testid="site-confirm-go" onClick={() => void act()}>{cmd.busy ? "Publishing…" : confirm?.kind === "rollback" ? "Roll back" : "Publish"}</button>
        </div>
      </Dialog>

      <Dialog open={history} onClose={() => setHistory(false)} title="History" testid="site-history-dialog">
        {status.versions.length === 0 ? <p className="s">Nothing published yet.</p> : (
          <ul className="grid gap-2" data-testid="site-versions">
            {status.versions.map((v) => (
              <li key={v.n} className="flex flex-wrap items-baseline gap-x-2 border-b border-divider pb-2 text-sm" data-testid={`site-version-${v.n}`}>
                <b>{v.n}</b><span>{v.site === "live" ? "Live" : "Staging"}</span><span>{KIND[v.kind] ?? v.kind}{v.fromVersion ? ` (from ${v.fromVersion})` : ""}</span>
                <span className="text-muted" data-testid={`site-version-who-${v.n}`}>{v.by === "system" ? "Automatic" : (v.byName ?? "you or a bandmate")}{v.from ? ` from ${v.from === "claude" ? "Claude" : "Roadie"}` : ""} · {when(v.at)}</span>
                {v.current && <StatusBadge status="current" />}
                {v.state !== "done" && <span className="text-muted">{v.state}{v.error ? `: ${v.error}` : ""}</span>}
                {v.note && <span className="w-full text-muted">{v.note}</span>}
                <span className="ml-auto flex gap-1">
                  {v.rebuildable && <button type="button" className="btn quiet" data-testid={`site-view-version-${v.n}`} onClick={() => { setViewN(v.n); setView(v.site); setHistory(false); }}>View</button>}
                  {v.state === "done" && !v.current && <button type="button" className="btn quiet" data-testid={`site-rollback-${v.n}`} onClick={() => { setHistory(false); setConfirm({ kind: "rollback", v }); }}>Roll back</button>}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex justify-end"><button type="button" className="btn quiet" onClick={() => setHistory(false)}>Close</button></div>
      </Dialog>
    </div>
  );
}
