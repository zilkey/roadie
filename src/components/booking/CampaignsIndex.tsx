"use client";
import { plural } from "@/lib/format";
import { useMemo, useState } from "react";
import Link, { useArtistRouter as useRouter, useZone } from "@/lib/artist";
import { AdminOnly } from "@/components/Guard";
import { Button, DataTable, Dialog, EmptyState, ErrorBox, ListToolbar, PageHeader, PlusIcon, StatusBadge, useCommand, type DataColumn, TextInput } from "@/components/ui";
import { DialogClose } from "@/components/booking/AddContactDialog";
import { PitchStatus, useBooking, type PitchRow } from "@/components/booking/common";
import { followUpFor, STATUS_LABEL, todayStr } from "@/lib/booking";
import { campaignsSummary, homeOf, liveCampaigns, ONGOING, sortCampaigns, statusCounts } from "@/lib/campaigns";
import { fmtInstant } from "@/lib/timezone";
import { ROUTES } from "@/lib/routes";

/**
 * All campaigns (#82): Ongoing and every active campaign with how its pitches stand, then the closed ones with how they went.
 * "New campaign" (only here) asks for a name and opens the new, empty campaign. This is a list you navigate from, like Projects and
 * Releases, so it has no Grid view (the grids are inside each campaign); an old ?view=sheet in the address is ignored.
 */
export function CampaignsIndex() { return <AdminOnly><Campaigns /></AdminOnly>; }

const Dash = () => <span className="dash">—</span>;

function Campaigns() {
  const b = useBooking();
  const [adding, setAdding] = useState(false);
  const live = useMemo(() => liveCampaigns(b.campaigns), [b.campaigns]);
  const { active, closed } = useMemo(() => sortCampaigns(live.values()), [live]);
  // Each pitch counts once, toward its home: its campaign while that is active, else Ongoing. A closed campaign lists its history.
  const home = useMemo(() => {
    const by = new Map<string, PitchRow[]>();
    for (const p of b.pitches) { const k = homeOf(p, live); by.set(k, [...(by.get(k) ?? []), p]); }
    return by;
  }, [b.pitches, live]);
  const history = (id: string) => b.pitches.filter((p) => p.campaignId === id);
  const zone = useZone();
  const today = todayStr(zone);
  const due = (ps: PitchRow[]) => ps.filter((p) => followUpFor(p, today, zone)).length;
  const last = (ps: PitchRow[]) => Math.max(0, ...ps.map((p) => p.lastContactAt?.toMillis() ?? 0));
  const day = (ms: number) => (ms ? fmtInstant(ms, zone, { month: "short", day: "numeric" }) : <Dash />);
  const roll = (ps: PitchRow[]) => {
    const c = statusCounts(ps);
    return c.length ? <span className="flex flex-wrap gap-1">{c.map(({ status, n }) => <PitchStatus key={status} status={status} label={`${n} ${STATUS_LABEL[status]}`} />)}</span> : <Dash />;
  };
  const rows = [{ id: ONGOING, name: ROUTES.bookingPitches.title, sub: "Pitches not in another campaign", href: ROUTES.bookingPitches.path },
    ...active.map((c) => ({ id: c.id, name: c.name, sub: c.createdAt ? `Started ${fmtInstant((c.createdAt as { toMillis(): number }).toMillis(), zone, { month: "short", day: "numeric" })}` : "", href: `/booking/campaigns/${c.id}` }))];

  type Row = (typeof rows)[number];
  const activeColumns: DataColumn<Row>[] = [
    { key: "name", header: "Campaign", priority: "title", className: "name", cell: (r) => <><Link href={r.href} className="nm" data-testid={`campaign-link-${r.id}`}>{r.name}</Link>{r.sub && <span className="sub">{r.sub}</span>}</> },
    { key: "total", header: "Pitches", priority: 1, align: "end", cell: (r) => (home.get(r.id) ?? []).length, cellTestid: (r) => `campaign-total-${r.id}` },
    { key: "stand", header: "Where they stand", priority: "status", cell: (r) => roll(home.get(r.id) ?? []) },
    { key: "due", header: "Follow-ups due", priority: 2, cell: (r) => { const n = due(home.get(r.id) ?? []); return n ? <StatusBadge status="followUp" label={`${n} due`} testid={`campaign-due-${r.id}`} /> : <Dash />; } },
    { key: "last", header: "Last contact", priority: "detail", className: "nw", cell: (r) => day(last(home.get(r.id) ?? [])) },
  ];
  const closedColumns: DataColumn<(typeof closed)[number]>[] = [
    { key: "name", header: "Campaign", priority: "title", className: "name", cell: (c) => <Link href={`/booking/campaigns/${c.id}`} className="nm" data-testid={`campaign-link-${c.id}`}>{c.name}</Link> },
    { key: "total", header: "Pitches", priority: 1, align: "end", cell: (c) => history(c.id).length },
    { key: "went", header: "How it went", priority: "status", cell: (c) => roll(history(c.id)) },
    { key: "closed", header: "Closed", priority: 2, className: "nw", cell: (c) => day((c.updatedAt as { toMillis?(): number } | undefined)?.toMillis?.() ?? 0) },
  ];

  return (
    <div className="grid gap-6" data-testid="campaigns-page">
      <PageHeader title={ROUTES.bookingCampaigns.title} parents={[{ label: "Booking", href: "/booking" }]}
        meta={b.loading ? undefined : campaignsSummary(b.pitches.length, active.length)}
        primary={<Button variant="primary" icon={<PlusIcon />} onClick={() => setAdding(true)} testid="campaign-new">New campaign</Button>} />
      {b.loading ? <DataTable label="Campaigns" loading rows={[]} columns={activeColumns} rowKey={(r) => r.id} /> : <>
        <div className="grid gap-2">
          <ListToolbar count={`${plural(active.length, "campaign")} and Ongoing${closed.length ? `, ${closed.length} closed` : ""}`} />
          <DataTable label="Active campaigns" testid="campaigns-active" rows={rows} columns={activeColumns} rowKey={(r) => r.id} rowTestid={(r) => `campaign-row-${r.id}`} rowHref={(r) => r.href}
            empty={<EmptyState title="No campaigns yet." action={<Button variant="primary" icon={<PlusIcon />} onClick={() => setAdding(true)}>New campaign</Button>} />} />
        </div>
        {closed.length > 0 && <>
          <h2 className="s font-extrabold uppercase tracking-wide" data-testid="campaigns-closed-head">Closed</h2>
          <DataTable label="Closed campaigns" testid="campaigns-closed" rows={closed} columns={closedColumns} rowKey={(c) => c.id} rowTestid={(c) => `campaign-row-${c.id}`} rowHref={(c) => `/booking/campaigns/${c.id}`} />
        </>}
        <p className="s" data-testid="table-caption">A pitch is in one campaign. Closing a campaign keeps its pitches in it; the active ones show under Ongoing until you reopen it.</p>
      </>}
      <NewCampaignDialog open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

/** New campaign: a name only, then the new campaign's page (empty, with "Add pitches from"). */
export function NewCampaignDialog({ open, onClose, onCreated }: { open: boolean; onClose(): void; /** Instead of opening the campaign's page. */ onCreated?(id: string, name: string): void }) {
  const router = useRouter();
  const { call, error, busy } = useCommand();
  const [name, setName] = useState("");
  async function create(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    const r = await call<{ id: string }>("campaigns.create", { name: n });
    if (!r) return;
    setName("");
    onClose();
    if (onCreated) onCreated(r.id, n); else router.push(`/booking/campaigns/${r.id}`);
  }
  return (
    <Dialog open={open} onClose={onClose} title="New campaign" testid="campaign-new-dialog">
      <DialogClose onClose={onClose} testid="campaign-new-close" />
      <form className="grid gap-3" onSubmit={(e) => void create(e)}>
        <label className="grid gap-1"><span className="s font-semibold">Name</span>
          <TextInput autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Breweries · Spring 2027" data-testid="campaign-new-name" /></label>
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn acc" disabled={busy || !name.trim()} data-testid="campaign-new-create">Create campaign</button>
        </div>
      </form>
    </Dialog>
  );
}
