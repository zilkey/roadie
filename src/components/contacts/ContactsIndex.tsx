"use client";
import { CheckFilter } from "@/components/booking/CheckFilter";
import { useMemo, useState } from "react";
import Link, { useArtistRouter as useRouter } from "@/lib/artist";
import { AdminOnly } from "@/components/Guard";
import { Button, EmptyState, ErrorBox, ListView, PageHeader, PlusIcon, SearchBox, useCommand, type ListColumn, type ListGroup } from "@/components/ui";
import { NewRecordDrawer } from "@/components/drafts/NewRecordDrawer";
import { draftPath } from "@/schema/drafts";
import { WelcomeEmpty } from "@/components/WelcomeEmpty";
import { EntityForm, contactForm, hrefFor, useBooking, type SubmitMeta } from "@/components/booking/common";
import { fmtPhone } from "@/components/booking/listRows";
import { useCollection } from "@/lib/firestore-hooks";
import { highlight, placeLabels } from "@/lib/booking";
import { isAgent, isManager } from "@/lib/contactRoles";
import { WeKnowCheck } from "@/components/booking/WhoWeKnow";
import type { Show } from "@/schema";
import { Icon } from "@/components/ui/icons";

/** The Contacts section: everyone the band deals with, with where they work. Admins only (contacts are admin-only data). */
export function ContactsIndex() { return <AdminOnly><Contacts /></AdminOnly>; }

type Filter = "known" | "venue" | "festival" | "promoter" | "host" | "manager" | "agent" | "email";
const FILTERS: [Filter, string][] = [["known", "People we know"], ["venue", "Venue"], ["festival", "Festival"], ["promoter", "Promoter"], ["host", "Host"], ["manager", "Managers"], ["agent", "Booking agents"], ["email", "Has email"]];
type Place = { kind: "venue" | "festival" | "promoter"; id: string; name: string; city?: string };

const Dash = () => <span className="dash">—</span>;

function Contacts() {
  const router = useRouter();
  const b = useBooking();
  const shows = useCollection<Show>("shows");
  const { call, error } = useCommand();
  const [q, setQ] = useState("");
  const [on, setOn] = useState<Filter[]>([]);
  // "New contact" opens a drawer (name, role, email, phone); Save makes the contact and opens its page for the rest.
  const [adding, setAdd] = useState(false);

  const hosts = useMemo(() => new Set((shows.rows ?? []).flatMap((s) => s.hostContactIds ?? [])), [shows.rows]);
  // Every place each contact is linked to: venues, then festivals, then promoters.
  const placesOf = useMemo(() => {
    const m = new Map<string, Place[]>();
    const add = (cid: string, p: Place) => m.set(cid, [...(m.get(cid) ?? []), p]);
    for (const v of b.venues) for (const c of v.contactIds ?? []) add(c, { kind: "venue", id: v.id, name: v.name, city: v.address.city });
    for (const f of b.festivals) for (const c of f.contactIds ?? []) add(c, { kind: "festival", id: f.id, name: f.name, city: f.address?.city });
    for (const p of b.promoters) for (const c of p.contactIds ?? []) add(c, { kind: "promoter", id: p.id, name: p.name });
    return m;
  }, [b.venues, b.festivals, b.promoters]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return [...b.contacts].sort((x, y) => x.name.localeCompare(y.name)).filter((c) => {
      const at = placesOf.get(c.id) ?? [];
      if (needle && ![c.name, ...c.emails, c.title ?? "", ...at.map((p) => p.name)].some((t) => t.toLowerCase().includes(needle))) return false;
      return on.every((f) => f === "known" ? !!c.weKnow : f === "host" ? hosts.has(c.id) : f === "email" ? c.emails.length > 0 : f === "manager" ? isManager(c.title) : f === "agent" ? isAgent(c.title) : at.some((p) => p.kind === f));
    });
  }, [b.contacts, placesOf, hosts, q, on]);

  async function create(data: Record<string, unknown>, meta: SubmitMeta) {
    const r = await call<{ id: string }>("contacts.create", data, meta);
    if (r) router.push(hrefFor("contact", r.id));
    return !!r;
  }
  // The place a new contact works with (optional): linked as it is made.
  const placeOptions = useMemo<[string, string][]>(() => [["", "No place yet"] as [string, string],
    ...b.venues.map((x) => [`venues:${x.id}`, `${x.name} · venue`] as [string, string]),
    ...b.promoters.map((x) => [`promoters:${x.id}`, `${x.name} · promoter`] as [string, string]),
    ...b.festivals.map((x) => [`festivals:${x.id}`, `${x.name} · festival`] as [string, string])].sort((x, y) => (x[0] === "" ? -1 : y[0] === "" ? 1 : x[1].localeCompare(y[1]))), [b.venues, b.promoters, b.festivals]);
  const newFields = useMemo(() => [...contactForm.fields.filter((f) => ["name", "title", "emails", "phones"].includes(f.key)), { key: "worksWith", label: "Works with", type: "select" as const, options: placeOptions }], [placeOptions]);
  const buildNew = (v: Record<string, string>) => {
    const [kind, id] = (v.worksWith ?? "").split(":");
    return { ...contactForm.build(v), ...(kind && id ? { attachTo: { kind, id } } : {}) };
  };
  const form = adding && (
    <NewRecordDrawer title="New contact" testid="new-contact" draft={{ path: draftPath.newIn("contacts"), title: (v) => `New contact${v.name ? ` · ${v.name}` : ""}` }} fields={newFields} initial={contactForm.blank} build={buildNew}
      onSubmit={create} onClose={() => setAdd(false)} />
  );
  const addButton = <Button variant="primary" icon={<PlusIcon />} testid="add-contact" onClick={() => setAdd(true)}>New contact</Button>;
  const hl = (text: string) => { const h = q.trim() ? highlight(text, q) : null; return h?.match ? <>{h.before}<mark>{h.match}</mark>{h.after}</> : text; };
  type Contact = (typeof rows)[number];
  const upd = (c: Contact, patch: Record<string, unknown>) => ({ cmd: "contacts.update", input: { id: c.id, patch } });
  const columns: ListColumn<Contact>[] = [
    { key: "name", header: "Name", priority: "title", className: "name", text: (c) => c.name, width: 260,
      edit: { kind: "text", clearable: false, value: (c) => c.name, save: (c, v) => (v.trim() && v.trim() !== c.name ? upd(c, { name: v.trim() }) : null) },
      cell: (c) => <>
      <Link href={hrefFor("contact", c.id)} className="nm" data-testid={`contact-full-${c.id}`}>{hl(c.name)}</Link>
      {c.title && <span className="sub">{c.title}</span>}</> },
    { key: "works", header: "Works with", priority: 1, width: 260, text: (c) => placeLabels(placesOf.get(c.id) ?? []).join(", "), cellTestid: (c) => `contact-works-${c.id}`, cell: (c) => {
      const at = placesOf.get(c.id) ?? [], names = placeLabels(at);
      return at.length === 0 ? <Dash /> : <>
        {at.slice(0, 2).map((p, i) => <span key={p.kind + p.id}>{i > 0 && ", "}<Link href={hrefFor(p.kind, p.id)}>{names[i]}</Link></span>)}
        {at.length > 2 && <span className="s"> +{at.length - 2}</span>}
      </>;
    } },
    { key: "city", header: "City", priority: "detail", className: "nw", width: 140, text: (c) => (placesOf.get(c.id) ?? []).find((p) => p.kind === "venue")?.city ?? "", cell: (c) => (placesOf.get(c.id) ?? []).find((p) => p.kind === "venue")?.city || <Dash /> },
    { key: "email", header: "Email", priority: 2, width: 240, text: (c) => c.emails[0] ?? "",
      edit: { kind: "text", value: (c) => c.emails[0] ?? "", save: (c, v) => { const e = v.trim().toLowerCase(); return e === (c.emails[0] ?? "") || (e && !/^\S+@\S+\.\S+$/.test(e)) ? null : upd(c, { emails: e ? [e, ...c.emails.slice(1).filter((x) => x !== e)] : c.emails.slice(1) }); } },
      cell: (c) => c.emails[0] ? <a className="em" href={`mailto:${c.emails[0]}`}>{hl(c.emails[0])}</a> : <Dash /> },
    { key: "phone", header: "Phone", priority: "detail", className: "nw", width: 150, text: (c) => (c.phones[0] ? fmtPhone(c.phones[0]) : ""), cell: (c) => c.phones[0] ? <a className="ph" href={`tel:${c.phones[0]}`}>{fmtPhone(c.phones[0])}</a> : <Dash /> },
    { key: "wk", header: <span title="Someone in the band knows them: the venues and promoters they're linked to show it on their Network tab">We know</span>, label: "We know", text: (c) => (c.weKnow ? "Yes" : ""), width: 100, priority: "detail", className: "wk", hideInCard: true,
      cell: (c) => <WeKnowCheck kind="contact" id={c.id} name={c.name} on={!!c.weKnow} /> },
  ];

  const groups: ListGroup<Contact>[] = [
    { key: "works", label: "Works with", of: (c) => { const p = (placesOf.get(c.id) ?? [])[0]; return { key: p ? `${p.kind}:${p.id}` : "none", label: p?.name ?? "No place yet", sort: p?.name ?? "\uffff" }; } },
    { key: "kind", label: "Kind of place", of: (c) => { const p = (placesOf.get(c.id) ?? [])[0]; return { key: p?.kind ?? "none", label: p ? { venue: "Venues", festival: "Festivals", promoter: "Promoters" }[p.kind] : "No place yet", sort: p?.kind ?? "z" }; } },
  ];

  if (!b.loading && b.contacts.length === 0) {
    return (
      <WelcomeEmpty section="contacts" title="Welcome to Contacts!"
        body="The people you deal with: the talent buyer at a room, a festival producer, a promoter. Add them here, or from a venue, festival or promoter page, and see where each one works."
        actions={addButton}>
        <ErrorBox error={error} />
        {form}
      </WelcomeEmpty>
    );
  }

  const filters = (
    <>
      <SearchBox value={q} onChange={setQ} placeholder="Search name, email, role, place…" label="Search contacts" testid="contacts-search" clearTestid="contacts-search-clear" />
      <CheckFilter label="Filter contacts" all="Everyone" noun="filters" testid="contacts-filter" value={on} onChange={(v) => setOn(v as Filter[])}
        groups={[{ options: FILTERS.map(([key, label]) => ({ key, label })) }]} />
    </>
  );

  return (
    <div className="grid gap-6">
      <PageHeader title="Contacts" parents={[{ label: "Booking", href: "/booking" }]} center primary={addButton} />
      <ErrorBox error={error} />
      {form}
      <div className="grid min-w-0 gap-3" data-testid="contacts-list">
        <ListView<Contact> pageKey="contacts" noun="contacts" groups={groups} toolbar={filters} loading={b.loading} label="Contacts" rows={rows} columns={columns} rowKey={(c) => c.id} rowTestid={(c) => `row-contact-${c.id}`}
          empty={<EmptyState compact testid="no-results" title="Nothing matches." />} />
      </div>
    </div>
  );
}
