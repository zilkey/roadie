"use client";
import { Crumbs, placeTrail, usePitchCampaignCrumb } from "@/components/booking/BookingNav";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link, { useArtist, useArtistRouter as useRouter, useZone } from "@/lib/artist";
import { AdminOnly } from "@/components/Guard";
import { ErrorBox, PageTitle, PickChip, useCommand } from "@/components/ui";
import { BackLink, Tabs, hrefFor, useBooking } from "@/components/booking/common";
import { useProfile } from "@/lib/auth";
import { nameFromAddress } from "@/lib/email-signature";
import { roleFirst, fmtPhone } from "@/lib/venues";
import { e164 } from "@/schema/normalize";
import { gmailDraftLink } from "@/lib/email-compose";
import { useCollection, useDoc, type Row } from "@/lib/firestore-hooks";
import type { ActDoc, ActNote, Contact } from "@/schema";

type Kind = "venue" | "promoter" | "festival" | "edition" | "act";
const KINDS: readonly string[] = ["venue", "promoter", "festival", "edition", "act"];
interface ThreadHit {
  threadId: string; subject: string; snippet: string; lastDate: string; lastFrom: string; messageCount: number; participants: string[]; linkedId?: string;
  unsent?: { state: "draft" | "scheduled"; date: string; messageId: string }; tracked?: boolean;
}
interface PersonHit { email: string; name: string; title?: string; phone?: string; lastDate: string; count: number; contactId?: string }
type Place = { kind: Kind; id: string; name: string; word: string; attach: "venues" | "promoters" | "festivals" | "acts"; placeId: string; href: string };

const short = (iso: string, zone: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: zone });
const when = (iso: string, zone: string) => new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: zone });
const domainOf = (a: string) => a.split("@")[1] ?? "";

export default function Page() {
  return <AdminOnly><Suspense fallback={null}><SearchGmail /></Suspense></AdminOnly>;
}

function SearchGmail() {
  const params = useSearchParams();
  const [kindRaw, id = ""] = (params.get("target") ?? "").split(":");
  const pitch = params.get("pitch") ?? undefined;
  const b = useBooking();
  const me = useProfile();
  // email.search looks in the booking mailbox when the band has one (accountOf), else in the caller's own Gmail.
  const { artistId, doc: artist } = useArtist();
  const mailbox = artist?.bookingMail?.email ?? me.email;
  // An act isn't in the booking lists: its record is shared, its contacts are on this band's note on it.
  const actId = kindRaw === "act" ? id : "";
  const { doc: act, loading: actLoading } = useDoc<ActDoc>("acts", actId, { skip: !actId });
  const actNotes = useCollection<ActNote>("actNotes", { where: [["artistId", "==", artistId], ["actId", "==", actId]], skip: !actId });

  // The place the search is about; an edition's threads and contacts are its festival's.
  const found = useMemo((): { place: Place; contactIds: string[] } | null => {
    if (!KINDS.includes(kindRaw) || !id) return null;
    const kind = kindRaw as Kind;
    if (kind === "venue") {
      const v = b.venues.find((x) => x.id === id);
      return v ? { place: { kind, id, name: v.name, word: "venue", attach: "venues", placeId: id, href: hrefFor("venue", id) }, contactIds: roleFirst(v.contactIds.map((c) => ({ id: c })), v.bookingContactIds).map((c) => c.id) } : null;
    }
    if (kind === "promoter") {
      const p = b.promoters.find((x) => x.id === id);
      // Its rooms' contacts too, after its own: Z2's rooms list bookingasst@z2ent.com while Z2 itself has none (2026-11-22).
      const rooms = b.venues.filter((v) => v.promoterIds.includes(id)).flatMap((v) => roleFirst(v.contactIds.map((c) => ({ id: c })), v.bookingContactIds).map((c) => c.id));
      return p ? { place: { kind, id, name: p.name, word: "promoter", attach: "promoters", placeId: id, href: hrefFor("promoter", id) }, contactIds: [...new Set([...(p.contactIds ?? []), ...rooms])] } : null;
    }
    if (kind === "act") {
      return act ? { place: { kind, id, name: act.name, word: "act", attach: "acts", placeId: id, href: hrefFor("act", id) }, contactIds: actNotes.rows?.[0]?.contactIds ?? [] } : null;
    }
    const festivalId = kind === "edition" ? b.editions.find((e) => e.id === id)?.festivalId : id;
    const f = b.festivals.find((x) => x.id === festivalId);
    return f ? { place: { kind, id, name: f.name, word: "festival", attach: "festivals", placeId: f.id, href: hrefFor("festival", f.id) }, contactIds: f.contactIds ?? [] } : null;
  }, [kindRaw, id, b.venues, b.promoters, b.festivals, b.editions, act, actNotes.rows]);

  // One address once: a promoter's rooms often share one booking address.
  const contacts = useMemo(() => {
    const seen = new Set<string>();
    return (found?.contactIds ?? []).map((c) => b.contacts.find((x) => x.id === c))
      .filter((c): c is Row<Contact> => !!c && c.emails.length > 0 && !seen.has(c.emails[0]) && (seen.add(c.emails[0]), true));
  }, [found, b.contacts]);
  const domains = useMemo(() => [...new Set(contacts.flatMap((c) => c.emails.map(domainOf)))], [contacts]);
  const sharedDomain = contacts.length > 0 && domains.length === 1 ? domains[0] : "";

  // An act's contacts must be in before the search starts: the first search runs once, with the contacts it was given.
  if (b.loading || (actId && (actLoading || !actNotes.rows))) return null;
  if (!found) return <div className="card" data-testid="search-no-place"><p className="s">Pick a venue, festival, promoter or act to search for first. <Link href="/booking" className="underline">Back to Booking</Link></p></div>;
  return <Search place={found.place} pitch={pitch} contacts={contacts} sharedDomain={sharedDomain} account={mailbox} />;
}

function Search({ place, pitch, contacts, sharedDomain, account }: { place: Place; pitch?: string; contacts: Row<Contact>[]; sharedDomain: string; account: string }) {
  const [tab, setTab] = useState<"threads" | "people">("threads");
  const campaign = usePitchCampaignCrumb(pitch);
  const back = pitch ? `/booking/pitches/${pitch}` : place.href;
  return (
    <div className="show-page" data-testid="gmail-search-page">
      <PageTitle back={<Crumbs items={[...placeTrail(place.kind, place.id, place.name, pitch, campaign), { label: "Search Gmail" }]} back={<BackLink href={back} label={pitch ? "Pitch" : place.name} />} />} title="Search Gmail" sub={`Looks in ${account}. Nothing is copied until you link it.`} />
      <section className="card">
        <Tabs<"threads" | "people"> value={tab} onChange={setTab} testid="gmail-tabs" options={[["threads", "Threads"], ["people", "People"]]} />
        {/* Both stay mounted so a search survives a switch of tab. */}
        <div hidden={tab !== "threads"}><ThreadsTab place={place} pitch={pitch} contacts={contacts} sharedDomain={sharedDomain} account={account} /></div>
        <div hidden={tab !== "people"}><PeopleTab place={place} sharedDomain={sharedDomain} active={tab === "people"} /></div>
      </section>
    </div>
  );
}

function ThreadsTab({ place, pitch, contacts, sharedDomain, account }: { place: Place; pitch?: string; contacts: Row<Contact>[]; sharedDomain: string; account: string }) {
  const router = useRouter();
  const zone = useZone();
  const b = useBooking();
  const { call, error, busy } = useCommand();
  const [text, setText] = useState(place.name);
  const [pressed, setPressed] = useState<string[]>(() => contacts.map((c) => c.id));
  const [domainOn, setDomainOn] = useState(false);
  const [hits, setHits] = useState<ThreadHit[] | null>(null);
  const [linked, setLinked] = useState<Record<string, string>>({});
  const [kept, setKept] = useState<string[]>([]);
  const target = { kind: place.kind, id: place.id };

  async function search() {
    const addresses = contacts.filter((c) => pressed.includes(c.id)).flatMap((c) => c.emails);
    const r = await call<ThreadHit[]>("email.search", { target, q: text.trim() || undefined, addresses, ...(domainOn && sharedDomain ? { domain: sharedDomain } : {}), ...(pitch ? { pitchId: pitch } : {}) });
    if (r) { setHits(r); setLinked({}); setKept([]); }
  }
  useEffect(() => { void search(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const nameOf = (addr: string) => b.contacts.find((c) => c.emails.includes(addr))?.name ?? addr;
  const linkedId = (h: ThreadHit) => linked[h.threadId] ?? h.linkedId;
  async function link(h: ThreadHit) {
    const r = await call<{ id?: string; tracked: number }>("email.link", { threadId: h.threadId, target, ...(pitch ? { pitchId: pitch } : {}) });
    if (r?.id) setLinked((l) => ({ ...l, [h.threadId]: r.id! }));
    if (r && h.unsent) setKept((k) => [...k, h.threadId]);
    return r?.id;
  }
  async function reply(h: ThreadHit) {
    const id = linkedId(h) ?? (await link(h));
    if (id) router.push(`/booking/email/${id}`);
  }

  return (
    <div className="grid gap-3 pt-3" data-testid="gmail-threads">
      <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <input className="input sm:flex-1" aria-label="Search Gmail" value={text} onChange={(e) => setText(e.target.value)} data-testid="gmail-q" />
        <button type="submit" className="btn acc" disabled={busy} data-testid="gmail-search">Search</button>
      </form>
      {contacts.length > 0 && (
        <div className="grid gap-1.5">
          <span className="lbl">Also from or to</span>
          <div className="flex flex-wrap gap-1.5" data-testid="gmail-from-chips">
            {contacts.map((c) => (
              <PickChip key={c.id} on={pressed.includes(c.id)} testid={`gmail-from-${c.id}`}
                onToggle={() => setPressed((p) => (p.includes(c.id) ? p.filter((x) => x !== c.id) : [...p, c.id]))}>{c.name}</PickChip>
            ))}
            {sharedDomain && <PickChip on={domainOn} testid="gmail-from-domain" onToggle={() => setDomainOn(!domainOn)}>anyone @{sharedDomain}</PickChip>}
          </div>
        </div>
      )}
      <ErrorBox error={error} />
      {hits !== null && hits.length === 0 && <div className="empty" data-testid="gmail-none"><span>Nothing in Gmail matches, sent, draft or scheduled. Try other words, or press another name.</span></div>}
      {hits !== null && hits.length > 0 && (
        <div className="grid gap-1" data-testid="gmail-results">
          {hits.map((h) => {
            const lid = linkedId(h);
            const who = h.participants.map(nameOf);
            const u = h.unsent;
            const unsentOnly = !!u && h.messageCount === 0;
            const isKept = !!u && (h.tracked || kept.includes(h.threadId));
            return (
              <div key={h.threadId} className="flex flex-wrap items-start gap-3 rounded-xl border p-3" style={{ borderColor: "var(--line)" }} data-testid={`gmail-thread-${h.threadId}`}>
                <span className="avatar" aria-hidden>{(who[0] ?? h.subject).charAt(0).toUpperCase()}</span>
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <b className="truncate">{h.subject || "(no subject)"}</b>
                    {u && <span className={u.state === "scheduled" ? "chip a" : "chip"} data-testid={`gmail-unsent-${h.threadId}`}>{u.state === "scheduled" ? `Scheduled · ${when(u.date, zone)}` : h.messageCount ? "Draft reply" : "Draft"}</span>}
                    {lid && <span className="chip g" data-testid={`gmail-linked-${h.threadId}`}>On this {place.word}</span>}
                    {isKept && <span className="chip g" data-testid={`gmail-kept-${h.threadId}`}>Kept on this pitch</span>}
                  </span>
                  <span className="s truncate">{who.join(", ")} · {h.messageCount ? `${h.messageCount} message${h.messageCount === 1 ? "" : "s"}` : "Not sent yet"}</span>
                  <span className="line-clamp-2 text-sm">{h.snippet}</span>
                </span>
                <span className="s shrink-0">{short(u?.state === "scheduled" && unsentOnly ? u.date : h.lastDate, zone)}</span>
                <span className="flex w-full flex-wrap justify-end gap-2 sm:w-auto">
                  {u && <a href={gmailDraftLink({ account, messageId: u.messageId, scheduled: u.state === "scheduled" })} target="_blank" rel="noreferrer" className="btn sm" data-testid={`gmail-open-gmail-${h.threadId}`}>Open in Gmail</a>}
                  {unsentOnly
                    ? pitch && !isKept && <button type="button" className="btn sm acc" disabled={busy} onClick={() => void link(h)} data-testid={`gmail-link-${h.threadId}`}>Link to pitch</button>
                    : <>
                        {lid && (!u || !pitch || isKept)
                          ? <Link href={`/booking/email/${lid}`} className="btn sm" data-testid={`gmail-open-${h.threadId}`}>Open</Link>
                          : <button type="button" className="btn sm" disabled={busy} onClick={() => void link(h)} data-testid={`gmail-link-${h.threadId}`}>Link to {lid ? "pitch" : place.word}</button>}
                        <button type="button" className="btn sm acc" disabled={busy} onClick={() => void reply(h)} data-testid={`gmail-reply-${h.threadId}`}>Reply from Roadie</button>
                      </>}
                </span>
              </div>
            );
          })}
        </div>
      )}
      <p className="s">Drafts and scheduled emails show too. Linking a thread puts it on this {place.word}&apos;s Email card and starts watching it for replies; replying from Roadie links it too.{pitch ? " Linking one that isn't sent yet keeps it on this pitch until Gmail sends it, then logs it." : " To keep one that isn't sent yet, search from its pitch."}</p>
    </div>
  );
}

function PeopleTab({ place, sharedDomain, active }: { place: Place; sharedDomain: string; active: boolean }) {
  const b = useBooking();
  const zone = useZone();
  const { call, error, busy } = useCommand();
  const [q, setQ] = useState(sharedDomain);
  const [hits, setHits] = useState<PersonHit[] | null>(null);
  const [added, setAdded] = useState<Record<string, string>>({});
  const [phoned, setPhoned] = useState<string[]>([]);
  const target = { kind: place.kind, id: place.id };

  async function search() {
    if (!q.trim()) return;
    const r = await call<PersonHit[]>("email.people", { target, q: q.trim() });
    if (r) { setHits(r); setAdded({}); setPhoned([]); }
  }
  // The first time the tab is shown with a domain already in the box, look it up.
  const [ran, setRan] = useState(false);
  useEffect(() => { if (active && !ran) { setRan(true); void search(); } }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  async function addContact(p: PersonHit) {
    const r = await call<{ id: string }>("contacts.create", { name: p.name || nameFromAddress(p.email), ...(p.title ? { title: p.title } : {}), emails: [p.email], ...(p.phone ? { phones: [p.phone] } : {}), attachTo: { kind: place.attach, id: place.placeId } });
    if (!r) return;
    if (place.attach === "venues" && !(await call("contacts.setRoles", { contactId: r.id, venueId: place.placeId, roles: ["booking"] }))) return;
    setAdded((a) => ({ ...a, [p.email]: r.id }));
  }
  async function addPhone(p: PersonHit, c: Row<Contact>) {
    if (await call("contacts.update", { id: c.id, patch: { phones: [...c.phones, p.phone] } })) setPhoned((x) => [...x, p.email]);
  }

  return (
    <div className="grid gap-3 pt-3" data-testid="gmail-people-tab">
      <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <input className="input sm:flex-1" aria-label="Find a person in Gmail" placeholder="A name, an address or a domain" value={q} onChange={(e) => setQ(e.target.value)} data-testid="gmail-people-q" />
        <button type="submit" className="btn acc" disabled={busy || !q.trim()} data-testid="gmail-people-search">Search</button>
      </form>
      <ErrorBox error={error} />
      {hits !== null && hits.length === 0 && <div className="empty" data-testid="gmail-people-none"><span>No one in Gmail matches that.</span></div>}
      {hits !== null && hits.length > 0 && (
        <div className="grid gap-1" data-testid="gmail-people">
          {hits.map((p) => {
            const contact = p.contactId ? b.contacts.find((c) => c.id === p.contactId) : undefined;
            const newId = added[p.email];
            const needsPhone = !!contact && !!p.phone && !contact.phones.includes(e164(p.phone)) && !phoned.includes(p.email);
            return (
              <div key={p.email} className="flex flex-wrap items-start gap-3 rounded-xl border p-3" style={{ borderColor: "var(--line)" }} data-testid={`gmail-person-${p.email}`}>
                <span className="avatar" aria-hidden>{(p.name || p.email).charAt(0).toUpperCase()}</span>
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <b className="truncate">{p.name || p.email}</b>
                  <span className="s"><span className="lbl">Email</span> {p.email}</span>
                  <span className="s"><span className="lbl">From signature</span> {p.title || p.phone ? [p.title, p.phone && fmtPhone(p.phone)].filter(Boolean).join(" · ") : "No signature"}</span>
                  <span className="s"><span className="lbl">Last email</span> {short(p.lastDate, zone)} · {p.count} message{p.count === 1 ? "" : "s"} with you</span>
                </span>
                <span className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
                  {p.contactId || newId
                    ? <>
                        <span className="chip g" data-testid={`gmail-known-${p.email}`}>{newId ? (place.attach === "venues" ? "Added · Booking" : "Added") : "Already a contact"}</span>
                        {needsPhone && contact && <button type="button" className="btn sm" disabled={busy} onClick={() => void addPhone(p, contact)} data-testid={`gmail-add-phone-${p.email}`}>Add the phone number</button>}
                      </>
                    : <button type="button" className="btn sm acc" disabled={busy} onClick={() => void addContact(p)} data-testid={`gmail-add-${p.email}`}>Add as contact</button>}
                </span>
              </div>
            );
          })}
        </div>
      )}
      <p className="s">Names, titles and phone numbers come from email signatures. Check them before you save.</p>
    </div>
  );
}
