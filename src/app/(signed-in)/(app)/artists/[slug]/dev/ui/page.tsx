"use client";
import { useState } from "react";
import { Button, ButtonLink, ConfirmDialog, DataTable, Drawer, Dropdown, EmptyState, Icon, ICON_PATHS, IconButton, ListToolbar, MoreIcon, PageHeader, PlusIcon, SearchBox, SectionNav, StatusBadge, STATUS_TONE, STATUS_TONES, TabBar, ViewToggle, type DataColumn, type SectionGroup, type StatusTone, NativeSelect } from "@/components/ui";
import { toast, UNDO_MS } from "@/components/Toasts";

/**
 * /dev/ui: every part of the UI kit (src/components/ui), in light and in dark side by side, so drift shows. Nothing here
 * saves anything: the Undo toast is a demo, the links go to real pages.
 */
export default function KitPage() {
  return (
    <div className="grid gap-6" data-testid="dev-ui">
      <PageHeader title="UI kit" meta="Every part of src/components/ui, in light and dark. Nothing on this page saves anything." center
        primary={<Button variant="primary" icon={<PlusIcon />} onClick={() => toast({ key: "dev-ui-new", text: "This is where New would make a record" })}>New thing</Button>}
        menu={{ label: "Kit actions", testid: "dev-ui-menu", items: <button type="button" role="menuitem" className="menu-item" onClick={() => toast({ key: "dev-ui-menu", text: "A menu row" })}>A menu row</button> }} />
      <div className="grid gap-6 desk:grid-cols-2">
        <Board theme="light" />
        <Board theme="dark" />
      </div>
    </div>
  );
}

const TONES: [string, StatusTone][] = [["confirmed", "good"], ["hold", "maybe"], ["pitched", "active"], ["canceled", "bad"], ["dropped", "off"], ["owed", "owed"], ["played", "neutral"]];
const SWATCHES: [string, string, string][] = [
  ["page", "page", "ink"], ["surface", "surface", "ink"], ["divider", "divider", "muted"], ["border", "border", "ink"],
  ["accent", "accent", "on-accent"], ["accent-soft", "accent-soft", "accent-soft-text"], ["strong", "strong", "on-strong"], ["danger-soft", "danger-soft", "danger"],
];
const GROUPS: SectionGroup[] = [
  { head: "Campaigns", items: [{ key: "all", href: "/booking/campaigns", label: "All campaigns" }, { key: "ongoing", href: "/booking/campaigns/ongoing", label: "Ongoing", kid: true }, { key: "spring", href: "/booking/campaigns", label: "Spring tour", kid: true }] },
  { head: "Places", items: [{ key: "venues", href: "/booking/venues", label: "Venues", count: 212 }, { key: "festivals", href: "/booking/festivals", label: "Festivals" }] },
];

interface DemoRow { id: string; name: string; city: string; capacity: number; status: string; note: string }
const DEMO_ROWS: DemoRow[] = [
  { id: "1", name: "The Deep End", city: "Boulder", capacity: 280, status: "confirmed", note: "Load in 5pm" },
  { id: "2", name: "Hi-Dive", city: "Denver", capacity: 200, status: "pitched", note: "Asked about March" },
  { id: "3", name: "Mishawaka", city: "Bellvue", capacity: 1500, status: "hold", note: "Hold until Friday" },
  { id: "4", name: "Boot Barn", city: "Fort Collins", capacity: 450, status: "dropped", note: "" },
];
const DEMO_COLUMNS = (sort: "asc" | "desc", flip: () => void): DataColumn<DemoRow>[] => [
  { key: "name", header: "Venue", priority: "title", sort: { dir: sort, onSort: flip }, cell: (r) => <b>{r.name}</b> },
  { key: "city", header: "City", priority: 1, cell: (r) => r.city },
  { key: "capacity", header: "Capacity", priority: 2, align: "end", cell: (r) => r.capacity.toLocaleString() },
  { key: "note", header: "Note", priority: "detail", cell: (r) => r.note || <span className="dash">—</span> },
  { key: "status", header: "Status", priority: "status", cell: (r) => <StatusBadge status={r.status} /> },
];

function Section({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3">
      <h2 className="text-xs font-extrabold uppercase tracking-wide text-muted">{name}</h2>
      {children}
    </section>
  );
}

function Board({ theme }: { theme: "light" | "dark" }) {
  const [tab, setTab] = useState<"details" | "setlist" | "promotion" | "money">("details");
  const [drawer, setDrawer] = useState(false);
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [groupBy, setGroupBy] = useState("type");
  const [confirm, setConfirm] = useState<false | "plain" | "danger">(false);
  const [sort, setSort] = useState<"asc" | "desc">("asc");
  const demo = [...DEMO_ROWS].sort((a, b) => (sort === "asc" ? 1 : -1) * a.name.localeCompare(b.name));
  const columns = DEMO_COLUMNS(sort, () => setSort(sort === "asc" ? "desc" : "asc"));
  return (
    <div className={`theme-${theme} grid gap-8 rounded-card border border-border p-6`} data-testid={`dev-ui-${theme}`}>
      <div className="text-sm font-semibold text-muted">{theme === "light" ? "Light" : "Dark"}</div>

      <Section name="Palette">
        <div className="grid gap-3" data-testid={`dev-ui-palette-${theme}`}>
          <div className="flex flex-wrap gap-2">
            {SWATCHES.map(([name, bg, fg]) => (
              <div key={name} className="grid min-w-[104px] gap-1 text-xs">
                <div className="grid h-12 place-items-center rounded-control border border-border font-semibold" style={{ background: `var(--${bg})`, color: `var(--${fg})` }}>Aa</div>
                <code>--{name}</code>
              </div>
            ))}
          </div>
          <p className="s">Indigo (--accent) is for the one primary button, the selected tab or nav item, and links. Red (--danger, --status-owed-*) is for errors and money owed. Everything else is neutral.</p>
          <table className="w-full text-sm" data-testid={`dev-ui-status-map-${theme}`}>
            <thead><tr className="text-left text-xs text-muted"><th>Tone</th><th>Badge</th><th>Words</th><th>Tokens</th></tr></thead>
            <tbody>
              {STATUS_TONES.map((t) => (
                <tr key={t} className="border-t border-border align-top">
                  <td className="py-2 pr-2 font-semibold">{t}</td>
                  <td className="py-2 pr-2"><StatusBadge status={t} tone={t} /></td>
                  <td className="py-2 pr-2 text-muted">{Object.entries(STATUS_TONE).filter(([, v]) => v === t).map(([k]) => k).join(", ") || "anything else"}</td>
                  <td className="py-2"><code>--status-{t}-bg / -fg / -dot</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section name="PageHeader · StatusBadge · ⋯ menu">
        <div className="rounded-card border border-border bg-surface p-4">
          <header className="page-head !mb-0">
            <div className="grid min-w-0 gap-1">
              <nav aria-label="Breadcrumb (sample)" className="flex flex-wrap items-center gap-2 text-sm font-semibold text-muted">
                <span>Shows</span><span aria-hidden>›</span><span>Deep End · Fri, Nov 13</span><span aria-hidden>›</span><span>Setlist</span><span aria-hidden>›</span><span className="text-ink">Low Light</span>
              </nav>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="page-title">Low Light</span><StatusBadge status="confirmed" /></div>
              <p className="page-meta">Fri, Nov 13 · The Deep End, Boulder</p>
            </div>
            <div className="page-actions">
              <Button variant="primary" icon={<PlusIcon />}>New song</Button>
              <Dropdown label="Sample actions" testid={`dev-ui-more-${theme}`} className="icon-btn text-ink" trigger={<MoreIcon />}>
                <button type="button" role="menuitem" className="menu-item">Duplicate</button>
                <button type="button" role="menuitem" className="menu-item danger">Archive</button>
              </Dropdown>
            </div>
          </header>
        </div>
        <p className="s">The breadcrumbs are the path actually taken (Shows › show › Setlist › song, or Rehearsals › rehearsal › song). Desktop only; a phone has the top bar&apos;s back arrow.</p>
      </Section>

      <Section name="StatusBadge">
        <div className="flex flex-wrap gap-2">{TONES.map(([s, t]) => <StatusBadge key={s} status={s} tone={t} />)}</div>
      </Section>

      <Section name="TabBar">
        <TabBar<typeof tab> value={tab} onChange={setTab} label="Sample" options={[["details", "Show details"], ["setlist", "Setlist"], ["promotion", "Promotion"], ["money", "Money"]]} />
      </Section>

      <Section name="ListToolbar · SearchBox">
        <ListToolbar testid={`dev-ui-toolbar-${theme}`}
          left={<><SearchBox value={search} onChange={setSearch} placeholder="Search venues…" testid={`dev-ui-search-${theme}`} /><NativeSelect aria-label="Filter" defaultValue=""><option value="">All venues</option><option>Being pitched</option></NativeSelect></>}
          count="12 venues" group={{ groups: [{ key: "type", label: "Type" }, { key: "city", label: "City" }], value: groupBy, onChange: setGroupBy }}
          columns={<button type="button" className="btn ghost sm">Columns<Icon name="chevronDown" size={16} /></button>}
          view={<ViewToggle view={view} onChange={setView} />} />
      </Section>

      <Section name="DataTable · wide and phone cards">
        <DataTable label={`Sample venues (${theme})`} testid={`dev-ui-table-${theme}`} rows={demo} columns={columns} rowKey={(r) => r.id} rowTestid={(r) => `dev-ui-row-${theme}-${r.id}`} rowHref={() => "/dev/ui"} />
        <p className="s">Under 720px the same columns become cards: the title, two key facts, the status.</p>
        <div className="max-w-[360px] rounded-card bg-page p-3">
          <DataTable forceCards label={`Sample venues as cards (${theme})`} testid={`dev-ui-cards-${theme}`} rows={demo} columns={columns} rowKey={(r) => r.id} rowTestid={(r) => `dev-ui-card-${theme}-${r.id}`} />
        </div>
        <DataTable label="Empty sample" rows={[] as DemoRow[]} columns={columns} rowKey={(r) => r.id}
          empty={<EmptyState compact title="No venues yet." testid={`dev-ui-table-empty-${theme}`} action={<Button variant="primary" icon={<PlusIcon />}>New venue</Button>} />} />
      </Section>

      <Section name="Button · ButtonLink · IconButton">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" icon={<PlusIcon />}>New show</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="quiet">Quiet</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="primary" disabled>Disabled</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm">Small</Button>
          <Button variant="secondary" size="sm">Small</Button>
          <Button variant="quiet" size="sm">Small</Button>
          <ButtonLink href="/shows" variant="secondary" size="sm">A link to Shows</ButtonLink>
          <IconButton label="More"><MoreIcon /></IconButton>
          <IconButton label="Add"><PlusIcon /></IconButton>
        </div>
      </Section>

      <Section name="Icon · one set, currentColor">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(88px,1fr))] gap-2" data-testid={`dev-ui-icons-${theme}`}>
          {(Object.keys(ICON_PATHS) as (keyof typeof ICON_PATHS)[]).map((n) => (
            <div key={n} className="grid justify-items-center gap-1 text-center text-xs text-muted"><Icon name={n} size={24} className="text-ink" />{n}</div>
          ))}
        </div>
      </Section>

      <Section name="SectionNav · desktop and phone">
        <div className="grid items-start gap-4 tablet:grid-cols-2">
          <div className="w-[220px]"><SectionNav label={`Sample (${theme})`} testid={`dev-ui-snav-${theme}`} itemTestid={(k) => `dev-ui-snav-${theme}-${k}`} groups={GROUPS} current="venues" /></div>
          <div className="max-w-[360px] rounded-card bg-page p-3"><SectionNav phone label={`Sample phone (${theme})`} testid={`dev-ui-smenu-${theme}`} itemTestid={(k) => `dev-ui-smenu-${theme}-${k}`} groups={GROUPS} /></div>
        </div>
      </Section>

      <Section name="EmptyState">
        <EmptyState title="No shows yet" body="Every gig lives here: the date, the room, who's playing and what you got paid." testid={`dev-ui-empty-${theme}`}
          action={<Button variant="primary" icon={<PlusIcon />}>New show</Button>} />
        <EmptyState compact art="road" title="No tours here." body="Dates on the road, in order." testid={`dev-ui-empty-road-${theme}`} />
        <EmptyState compact title="No played shows." testid={`dev-ui-empty-compact-${theme}`} />
      </Section>

      <Section name="Drawer · ConfirmDialog · undo toast">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setDrawer(true)}>Open a drawer</Button>
          <Button variant="secondary" onClick={() => setConfirm("plain")}>Confirm, outbound (Publish)</Button>
          <Button variant="secondary" onClick={() => setConfirm("danger")}>Confirm, danger</Button>
          <Button variant="secondary" onClick={() => toast({ key: "dev-ui-undo", text: "Archived Deep End", onUndo: () => toast({ key: "dev-ui-undo", text: "Undone" }), ms: UNDO_MS })}>Delete, with Undo</Button>
        </div>
        <Drawer open={drawer} onClose={() => setDrawer(false)} title="Sample drawer" header={<b>New expense</b>}>
          <p className="s">A drawer is for a small record (three fields or fewer) or a side task. It has the only Save button on the screen.</p>
          <div className="flex justify-end gap-2"><Button variant="quiet" onClick={() => setDrawer(false)}>Cancel</Button><Button variant="primary" onClick={() => setDrawer(false)}>Save</Button></div>
        </Drawer>
        <ConfirmDialog open={confirm === "plain"} title="Publish the website?" body={<p>Everything in the draft goes live at the band's address. Staging was checked first.</p>} confirmLabel="Publish" onConfirm={() => setConfirm(false)} onCancel={() => setConfirm(false)} testid={`dev-ui-confirm-${theme}`} />
        <ConfirmDialog open={confirm === "danger"} danger title="Delete the draft?" body={<p>Its photos go back to where they came from in Drive. This can&apos;t be undone from here.</p>} confirmLabel="Delete draft" onConfirm={() => setConfirm(false)} onCancel={() => setConfirm(false)} testid={`dev-ui-confirm-danger-${theme}`} />
      </Section>
    </div>
  );
}
