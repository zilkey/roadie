"use client";
import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import Link, { useZone } from "@/lib/artist";
import { EmptyState, ErrorBox, PageHeader, StatusBadge, TabBar, useCommand, useTabParam } from "@/components/ui";
import { AdminOnly } from "@/components/Guard";
import { runCommand } from "@/lib/commands";
import { fmtInstant } from "@/lib/timezone";
import { PhotosTab } from "@/components/posts/PhotosTab";
import type { MetaStatus } from "@/components/posts/MetaCard";
import { postKind } from "@/lib/photos";
import { andList, PLATFORM_LABEL, type Platform } from "@/lib/platforms";

/** A post as posts.list returns it. */
interface PostRow {
  id: string; title?: string; status: "draft" | "scheduled" | "publishing" | "posted" | "failed"; postedAt?: string; scheduledAt?: string; count: number; videos: number; thumb?: string;
  permalink?: string | null; error?: string; driveTidy?: { error: string };
  alsoOn?: { platform: Platform; permalink: string | null }[];
  finish?: Platform[];
}

/** Posts is admins-only, like Booking: members are sent back to the Calendar. */
export default function PostsPage() { return <AdminOnly><Suspense fallback={null}><SocialMedia /></Suspense></AdminOnly>; }

type Tab = "posts" | "photos";

/** Social media: the Posts and Photos tabs (?tab=photos), each with its own header action. */
function SocialMedia() {
  const [tab, setTab] = useTabParam<Tab>(["posts", "photos"]);
  const tabs = <TabBar<Tab> testid="posts-tab" label="Social media" value={tab} onChange={setTab} options={[["posts", "Posts"], ["photos", "Photos"]]} />;
  return tab === "photos" ? <PhotosTab tabs={tabs} /> : <Posts tabs={tabs} />;
}

/**
 * Posts › Posts: the drafts (scheduled ones first, soonest first, then failed posts and any being posted) first, then what's been posted; each opens
 * in the editor. Photos are picked on the Photos tab. Whether Instagram is connected is said here, since posting needs it.
 */
function Posts({ tabs }: { tabs: ReactNode }) {
  const [status, setStatus] = useState<MetaStatus | null>(null);
  const [list, setList] = useState<{ drafts: PostRow[]; posts: PostRow[] } | null>(null);
  const [others, setOthers] = useState<{ platform: Platform; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    runCommand<{ drafts: PostRow[]; posts: PostRow[] }>("posts.list", {}).then(setList, (e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    runCommand<MetaStatus>("meta.status", {}).then(setStatus, (e: Error) => setError(e.message));
    runCommand<{ accounts: { platform: Platform; name: string }[] }>("posts.accounts", {}).then((r) => setOthers(r.accounts.filter((a) => a.platform !== "instagram")), () => undefined);
    load();
  }, [load]);
  const connected = status?.connection;

  return (
    <div className="grid gap-6">
      <PageHeader title="Social media" center />
      {tabs}
      <ErrorBox error={error} />
      {status && (!connected ? (
        <p className="m-0" data-testid="posts-not-connected">Instagram isn&apos;t connected. <Link href="/admin/mcp" className="underline">Connect it in Settings › Integrations</Link>.</p>
      ) : status.check && !status.check.working ? (
        <p className="err m-0" data-testid="posts-sign-in-again">Sign in again: {status.check.reason} <Link href="/admin/mcp" className="underline">Connect again in Settings › Integrations</Link>.</p>
      ) : <p className="s m-0" data-testid="posts-account">Posting to @{connected.instagram.username}{others.length > 0 && `, ${andList(others.map((a) => `${a.name} (${PLATFORM_LABEL[a.platform]})`))}`}.</p>)}
      {!list ? (!error && <p className="s" data-testid="posts-loading">Loading…</p>) : (
        <>
          {(() => {
            const none = list.drafts.length === 0 && list.posts.length === 0; // nothing at all: one illustrated state under Drafts
            return <>
              <PostSection title="Drafts" testid="posts-drafts" rows={list.drafts} stage={none}
                empty={none ? "No posts yet" : "No drafts"} emptyBody={<>Pick photos on the <Link href="/posts?tab=photos" className="underline">Photos</Link> tab to start one.</>} />
              {!none && <PostSection title="Posted" testid="posts-list" rows={list.posts} empty="Nothing posted from Roadie yet" onTidied={load} />}
            </>;
          })()}
        </>
      )}
    </div>
  );
}

function PostSection({ title, testid, rows, empty, emptyBody, stage, onTidied }: { title: string; testid: string; rows: PostRow[]; empty: string; emptyBody?: React.ReactNode; /** Draw the illustrated state (nothing on the whole tab). */ stage?: boolean; onTidied?(): void }) {
  const tidy = useCommand();
  const zone = useZone();
  return (
    <section className="grid gap-2" aria-labelledby={`${testid}-title`} data-testid={testid}>
      <h2 id={`${testid}-title`} className="font-display text-lg font-extrabold">{title}</h2>
      {rows.length === 0 && <EmptyState compact={!stage} testid={`${testid}-none`} title={empty} body={emptyBody} />}
      <ErrorBox error={tidy.error} />
      <ul className="m-0 grid list-none gap-2 p-0">
        {rows.map((p) => (
          <li key={p.id} className="flex items-start gap-3 rounded-control border border-line bg-surface p-3" data-testid={`post-${p.id}`}>
            {p.thumb ? <img src={p.thumb} alt="" className="h-14 w-14 shrink-0 rounded-control bg-soft object-cover" loading="lazy" />
              : <span className="h-14 w-14 shrink-0 rounded-control bg-soft" />}
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <Link href={`/posts/${p.id}`} className="truncate font-semibold no-underline hover:underline" data-testid="post-title">{p.title ?? <i className="s">Untitled</i>}</Link>
                <StatusBadge status={p.status === "publishing" ? "scheduled" : p.status === "posted" ? "published" : p.status === "failed" ? "declined" : p.status}
                  label={p.status === "posted" ? "Posted" : p.status === "failed" ? "Failed" : p.status === "publishing" ? "Posting" : undefined} testid="post-status" />
              </span>
              <span className="s" data-testid="post-meta">
                {postKind(p.count, p.videos)}

                {p.status === "scheduled" && p.scheduledAt && <span data-testid="post-scheduled-for"> · Scheduled for {fmtInstant(p.scheduledAt, zone, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>}
                {p.postedAt && ` · Posted ${fmtInstant(p.postedAt, zone)}`}
              </span>
              {p.status === "failed" && <span className="err m-0" data-testid="post-failed">Didn&apos;t post: {p.error ?? "Instagram didn't say why."}</span>}
              {p.status === "publishing" && <span className="s" data-testid="post-publishing">Posting…</span>}
              {p.driveTidy && (
                <span className="err m-0" data-testid="post-tidy">
                  Posted, but Drive wasn&apos;t tidied: {p.driveTidy.error}{" "}
                  <button type="button" className="btn ghost sm" disabled={tidy.busy}
                    onClick={async () => { if (await tidy.call("posts.tidy", { id: p.id })) onTidied?.(); }} data-testid="post-tidy-button">Finish tidying Drive</button>
                </span>
              )}
            </span>
            {p.status === "posted" && (p.permalink || p.alsoOn || p.finish) && (
              <span className="grid shrink-0 justify-items-end gap-0.5">
                {p.permalink && <a href={p.permalink} target="_blank" rel="noreferrer" className="s underline" data-testid="post-view">View on Instagram ›</a>}
                {p.finish?.map((f) => <b key={f} className="s" data-testid={`post-finish-${f}`}>Finish it in {PLATFORM_LABEL[f]}</b>)}
                {p.alsoOn?.filter((o) => !p.finish?.includes(o.platform)).map((o) => (o.permalink
                  ? <a key={o.platform} href={o.permalink} target="_blank" rel="noreferrer" className="s underline" data-testid={`post-view-${o.platform}`}>View on {PLATFORM_LABEL[o.platform]} ›</a>
                  : <span key={o.platform} className="s" data-testid={`post-view-${o.platform}`}>On {PLATFORM_LABEL[o.platform]}</span>))}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
