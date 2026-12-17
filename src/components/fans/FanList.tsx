"use client";
import { useEffect, useRef, useState } from "react";
import { runCommand } from "@/lib/commands";
import { announceFansChanged, type FanRow } from "@/lib/fans-client";
import { cityLabel } from "@/lib/fans";
import { ConfirmDialog, Dropdown, EmptyState, ErrorBox, ListView, MoreIcon, Segmented, StatusBadge, type ListColumn, type ListGroup, TextInput } from "@/components/ui";
import { SaveStatus } from "@/components/SaveStatus";
import { toast } from "@/components/Toasts";
import type { SaveState } from "@/lib/autosave";
import { useCommand } from "@/components/ui";
import { date } from "@/lib/format";

const dateOf = (iso: string | null) => (iso ? date(iso, { year: true }) : "");

const KIT_STATE: Record<string, string> = { inactive: "Not confirmed", cancelled: "Unsubscribed", bounced: "Bounced", complained: "Marked as spam" };

/** Sent to the email provider, and what Kit says since. */
function Sent({ fan }: { fan: FanRow }) {
  if (fan.kit?.error) return <span className="s" title={fan.kit.error}>{fan.kit.state && fan.kit.state !== "inactive" && fan.kit.state !== "active" ? `Kit: ${KIT_STATE[fan.kit.state] ?? fan.kit.state}, not added again` : "Didn’t reach Kit"}</span>;
  if (fan.kitWaiting) return <span className="chip">Not in Kit yet</span>;
  const state = fan.kit?.state ? KIT_STATE[fan.kit.state] : undefined;
  if (state) return <span className="chip">{state}</span>;
  return fan.sentAt ? <>{dateOf(fan.sentAt)}</> : <span className="s">Not yet</span>;
}

/** The first name, edited in place: saved 800ms after typing stops and on blur, as the other record pages do. */
function NameCell({ fan }: { fan: FanRow }) {
  const [v, setV] = useState(fan.firstName ?? "");
  const [status, setStatus] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const saved = useRef(fan.firstName ?? "");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(v); latest.current = v;
  async function save() {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const next = latest.current.trim();
    if (next === saved.current) return;
    setStatus("saving"); setError(null);
    try {
      await runCommand("fans.update", { id: fan.id, patch: { firstName: next || null } }, { autosave: true });
      saved.current = next; setStatus("saved");
    } catch (e) { setError(e instanceof Error ? e.message : "error"); setStatus("error"); }
  }
  useEffect(() => () => { if (timer.current) void save(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="grid gap-0.5">
      <TextInput value={v} placeholder="First name" aria-label={`First name for ${fan.email}`} data-testid="fan-first-name" maxLength={60}
        onChange={(e) => { setV(e.target.value); setStatus("saving"); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => void save(), 800); }}
        onBlur={() => void save()} />
      {status !== "idle" && <SaveStatus status={status} error={error} />}
    </div>
  );
}

/** Who left, and when: the chip's words. */
function Left({ fan }: { fan: FanRow }) {
  const sub = fan.subscription;
  const when = sub.at ? ` · ${dateOf(sub.at)}` : "";
  if (sub.status === "bounced") return <span data-testid="fan-sub"><StatusBadge status="bounced" tone="bad" label={`Bounced${when}`} size="sm" /></span>;
  if (sub.status === "complained") return <span data-testid="fan-sub"><StatusBadge status="complained" tone="bad" label={`Marked as spam${when}`} size="sm" /></span>;
  return (
    <span className="grid gap-0.5" data-testid="fan-sub">
      <StatusBadge status="unsubscribed" tone="off" label={`Unsubscribed${when}`} size="sm" />
      <span className="s">{sub.by === "roadie" ? `in Roadie by ${sub.byName ?? "the band"}` : "by the fan"}</span>
      {fan.kit?.error && sub.by === "roadie" && <span className="s" title={fan.kit.error} data-testid="fan-kit-still">Kit still has them</span>}
    </span>
  );
}

/** Why a fan can't be set back with one click (bounced, marked as spam, or they left on their own), or null when Resubscribe works. */
const cantResubscribe = (f: FanRow) => {
  const s = f.subscription;
  if (s.status === "complained") return "They marked an email as spam, so they can't be resubscribed.";
  if (s.status === "bounced") return "Their address bounced. Check it with them.";
  if (s.by === "fan") return "They unsubscribed themselves. They'd need to sign up again.";
  return null;
};

/**
 * Admins only: the fans, subscribed or not. Nobody is deleted: ⋯ › Unsubscribe marks them unsubscribed at once with an Undo toast,
 * and the Unsubscribed filter lists them with who did it and a Resubscribe. Someone who unsubscribed themselves, bounced or marked
 * an email as spam isn't offered a one-click set-back.
 */
export function FanList({ fans, showLabels }: { fans: FanRow[]; showLabels: Map<string, string> }) {
  const [view, setView] = useState<"subscribed" | "unsubscribed">("subscribed");
  const act = useCommand();
  /** Unsubscribing asks first (fans are the one exception to Undo-instead-of-confirm); the Undo toast still follows. */
  const [leaving, setLeaving] = useState<FanRow | null>(null);
  const subscribed = fans.filter((f) => f.subscription.status === "subscribed");
  const left = fans.filter((f) => f.subscription.status !== "subscribed");
  async function unsubscribe(f: FanRow) {
    const r = await act.call<{ kit?: string; kitNote?: string }>("fans.unsubscribe", { id: f.id });
    if (!r) return;
    announceFansChanged();
    toast({ key: `fan-left:${f.id}`, text: r.kitNote ? `Unsubscribed ${f.email}. ${r.kitNote}` : `Unsubscribed ${f.email}`, ms: r.kit === "still_subscribed" ? 15000 : 8000, onUndo: () => void resubscribe(f, true) });
  }
  async function resubscribe(f: FanRow, undoing = false) {
    const r = await act.call<{ resubscribed: boolean; kit: string; kitNote?: string }>("fans.resubscribe", { id: f.id });
    if (!r) return;
    announceFansChanged();
    if (!r.resubscribed) { toast({ key: `fan-back:${f.id}`, text: r.kitNote ?? "Kit didn’t take them back.", ms: 10000 }); return; }
    toast({ key: `fan-back:${f.id}`, text: r.kitNote ?? `Resubscribed ${f.email}`, ms: undoing ? 6000 : 8000, ...(undoing ? {} : { onUndo: () => void unsubscribe({ ...f, subscription: { ...f.subscription, status: "subscribed" } }) }) });
  }
  /** The row's ⋯ menu: Unsubscribe for someone subscribed, Resubscribe (or why not) for someone who isn't. */
  const menu = (f: FanRow) => {
    const why = f.subscription.status === "subscribed" ? null : cantResubscribe(f);
    return (
      <Dropdown label={`Actions for ${f.email}`} testid="fan-menu" className="icon-btn sm" trigger={<MoreIcon />}>
        {f.subscription.status === "subscribed"
          ? <button type="button" role="menuitem" className="menu-item danger" data-testid="fan-unsubscribe" onClick={() => setLeaving(f)}>Unsubscribe</button>
          : why ? <span className="menu-item s" role="note" data-testid="fan-cant-resubscribe">{why}</span>
          : <button type="button" role="menuitem" className="menu-item" data-testid="fan-resubscribe" onClick={() => void resubscribe(f)}>Resubscribe</button>}
      </Dropdown>
    );
  };
  const columns: ListColumn<FanRow>[] = [
    { key: "email", header: "Email", priority: "title", width: 260, text: (f) => f.email, cell: (f) => <span data-testid="fan-email">{f.email}</span> },
    { key: "first", header: "First name", priority: "detail", hideInCard: true, width: 160, text: (f) => f.firstName ?? "", gridCell: (f) => f.firstName ?? "", cell: (f) => <NameCell fan={f} />,
      edit: { kind: "text", value: (f) => f.firstName ?? "", save: (f, v) => (v.trim() === (f.firstName ?? "") ? null : { cmd: "fans.update", input: { id: f.id, patch: { firstName: v.trim() || null } } }) } },
    { key: "cities", header: "Cities", priority: 1, width: 200, text: (f) => f.cities.map(cityLabel).join(" · "), cell: (f) => <span data-testid="fan-cities">{f.cities.map(cityLabel).join(" · ") || <span className="s">No city</span>}</span> },
    { key: "shows", header: "Shows", priority: "detail", className: "s", width: 260, text: (f) => f.showIds.map((s) => showLabels.get(s) ?? "Deleted show").join(" · "), cell: (f) => f.showIds.map((s) => showLabels.get(s) ?? "Deleted show").join(" · ") || "—" },
    { key: "source", header: "Source", priority: "status", width: 120, text: (f) => (f.source === "paper" ? "Paper" : "Online"), cell: (f) => <StatusBadge status={f.source === "paper" ? "paper" : "online"} tone="neutral" label={f.source === "paper" ? "Paper" : "Online"} /> },
    { key: "sent", header: "Sent", priority: 2, className: "nw", width: 160, text: (f) => (f.kitWaiting ? "Not in Kit yet" : f.sentAt ? dateOf(f.sentAt) : "Not yet"), cell: (f) => <span data-testid="fan-sent"><Sent fan={f} /></span> },
    { key: "sub", header: "Subscription", priority: "status", width: 190, text: (f) => (f.subscription.status === "subscribed" ? "Subscribed" : `Unsubscribed ${f.subscription.by ?? f.subscription.status}`), cell: (f) => (f.subscription.status === "subscribed" ? <span className="s">Subscribed</span> : <Left fan={f} />) },
    { key: "more", header: "", label: "Actions", priority: "detail", hideInCard: true, fixed: true, last: true, width: 56, align: "end", cell: (f) => menu(f) },
  ];
  const groups: ListGroup<FanRow>[] = [
    { key: "source", label: "Source", of: (f) => ({ key: f.source ?? "online", label: f.source === "paper" ? "Paper" : "Online" }) },
    { key: "city", label: "City", of: (f) => { const c = f.cities[0], l = c ? cityLabel(c) : ""; return { key: l || "none", label: l || "No city", sort: l || "\uffff" }; } },
    { key: "sent", label: "Sent", of: (f) => ({ key: f.sentAt ? "sent" : "not", label: f.sentAt ? "Sent" : "Not sent yet", sort: f.sentAt ? "1" : "0" }) },
  ];
  return (
    <div data-testid="fan-list">
      <ListView<FanRow> pageKey="fans" noun={view === "subscribed" ? "fans" : "unsubscribed"} groups={groups}
        toolbar={<Segmented label="Show" testid="fan-filter" value={view} onChange={(v) => setView(v as "subscribed" | "unsubscribed")} options={[
          { value: "subscribed", label: `Subscribed · ${subscribed.length}`, testid: "fan-filter-subscribed" },
          { value: "unsubscribed", label: `Unsubscribed · ${left.length}`, testid: "fan-filter-unsubscribed" },
        ]} />} rowName={(f) => f.email} label="Fans" rows={view === "subscribed" ? subscribed : left} columns={columns} rowKey={(f) => f.id} card={(f) => (
          <>
            <div className="dt-card-head">
              <div className="dt-card-title" data-testid="fan-email">{f.email}</div>
              <div className="dt-card-status">{menu(f)}</div>
            </div>
            <div className="s">{f.subscription.status === "subscribed" ? (f.cities.map(cityLabel).join(" · ") || "No city") : <Left fan={f} />}</div>
          </>
        )}
        rowTestid={() => "fan-row"} rowAttrs={(f) => ({ "data-email": f.email })}
        empty={view === "subscribed" ? <EmptyState compact testid="fan-empty" title="No fans yet." body="They sign up on your list page, or add one from a paper sheet." /> : <EmptyState compact testid="fan-empty-unsubscribed" title="Nobody has unsubscribed." />} />
      <ConfirmDialog open={!!leaving} danger title={`Unsubscribe ${leaving?.firstName ? `${leaving.firstName} (${leaving.email})` : leaving?.email ?? ""}?`} confirmLabel="Unsubscribe" testid="fan-unsub-confirm" busy={act.busy}
        body={<p>They&apos;ll stop getting your emails, and Kit only lets them back in if they confirm by email.</p>}
        onCancel={() => setLeaving(null)} onConfirm={() => { const f = leaving; setLeaving(null); if (f) void unsubscribe(f); }} />
      <ErrorBox error={act.error} />
    </div>
  );
}
