/**
 * Networking (#82 S10): every path from a venue to someone the band knows, from links Roadie already has. Nothing here is stored.
 * A contact or an act is "known" when its band note has the `weKnow` flag (contactNotes, actNotes).
 *
 * - works: a known contact on this band's venue notes (contactIds, bookingContactIds, dayOfContactIds);
 * - books: a known contact of a promoter that books the venue (the venue's promoterIds, or the promoter's venueIds);
 * - played: an act on the venue's calendar (venueEvents) that we know, or whose people (actNotes.contactIds) include a known contact.
 */

export interface Named { id: string; name: string }
export type ActRole = "headliner" | "support" | "unknown";
export interface PlayedShow { eventId: string; date: string; role: ActRole }

export type KnownPath =
  | { kind: "works"; contact: Named; roles: ("books" | "dayOf")[] }
  | { kind: "books"; contact: Named; promoter: Named }
  /** `actKnown`: we know the act itself; `contacts`: its people we know. `shows` newest first. */
  | { kind: "played"; act: Named; actKnown: boolean; contacts: Named[]; shows: PlayedShow[] };

export interface TraceVenue { id: string; contactIds?: string[]; bookingContactIds?: string[]; dayOfContactIds?: string[]; promoterIds?: string[] }
export interface TraceData {
  contacts: readonly { id: string; name: string; weKnow?: boolean; knownBy?: string[]; deletedAt?: unknown }[];
  promoters: readonly { id: string; name: string; contactIds?: string[]; venueIds?: string[]; deletedAt?: unknown }[];
  actNotes: readonly { actId: string; weKnow?: boolean; knownBy?: string[]; contactIds?: string[]; deletedAt?: unknown }[];
  /** venueEvents; cancelled and gone ones are skipped (they didn't happen, or left the calendar). */
  events: readonly { id: string; venueId: string; date: string; status?: string; acts: readonly { name: string; role: ActRole; actId?: string }[] }[];
}

const SKIP_STATUS = new Set(["cancelled", "gone"]);

/** Known: the "We know them" flag, or a band member named as knowing them (knownBy, which also sets the flag). */
const isKnown = (x: { weKnow?: boolean; knownBy?: string[] }) => !!x.weKnow || !!x.knownBy?.length;

/** The known contacts by id, and each act we can reach: whether we know it, and its known people. */
function knownSets(d: TraceData) {
  const known = new Map<string, Named>();
  for (const c of d.contacts) if (isKnown(c) && !c.deletedAt) known.set(c.id, { id: c.id, name: c.name });
  const acts = new Map<string, { actKnown: boolean; contacts: Named[] }>();
  for (const n of d.actNotes) {
    if (n.deletedAt) continue;
    const people = (n.contactIds ?? []).flatMap((id) => known.get(id) ?? []);
    if (isKnown(n) || people.length) acts.set(n.actId, { actKnown: isKnown(n), contacts: people });
  }
  return { known, acts };
}

function trace(v: TraceVenue, d: TraceData, { known, acts }: ReturnType<typeof knownSets>, events: TraceData["events"]): KnownPath[] {
  const out: KnownPath[] = [];
  for (const id of new Set(v.contactIds ?? [])) {
    const c = known.get(id);
    if (!c) continue;
    const roles: ("books" | "dayOf")[] = [];
    if (v.bookingContactIds?.includes(id)) roles.push("books");
    if (v.dayOfContactIds?.includes(id)) roles.push("dayOf");
    out.push({ kind: "works", contact: c, roles });
  }
  for (const p of d.promoters) {
    if (p.deletedAt || !(v.promoterIds?.includes(p.id) || p.venueIds?.includes(v.id))) continue;
    for (const id of new Set(p.contactIds ?? [])) {
      const c = known.get(id);
      if (c) out.push({ kind: "books", contact: c, promoter: { id: p.id, name: p.name } });
    }
  }
  const played = new Map<string, Extract<KnownPath, { kind: "played" }>>();
  for (const e of events) {
    if (e.venueId !== v.id || (e.status && SKIP_STATUS.has(e.status))) continue;
    for (const a of e.acts) {
      const k = a.actId ? acts.get(a.actId) : undefined;
      if (!a.actId || !k) continue;
      const p = played.get(a.actId) ?? { kind: "played" as const, act: { id: a.actId, name: a.name }, ...k, shows: [] };
      if (!p.shows.some((s) => s.eventId === e.id)) p.shows.push({ eventId: e.id, date: e.date, role: a.role });
      played.set(a.actId, p);
    }
  }
  for (const p of played.values()) p.shows.sort((x, y) => y.date.localeCompare(x.date));
  out.push(...[...played.values()].sort((x, y) => y.shows[0].date.localeCompare(x.shows[0].date) || x.act.name.localeCompare(y.act.name)));
  return out;
}

/** Every path from one venue to someone we know: works there, then books there, then played there (latest show first). */
export function traceWhoWeKnow(v: TraceVenue, d: TraceData): KnownPath[] {
  return trace(v, d, knownSets(d), d.events);
}

type PlayedPath = Extract<KnownPath, { kind: "played" }>;
/** An act we can reach on the venue's calendar, its shows split at today: `upcoming` soonest first, `past` newest first. */
export type NetworkAct = Omit<PlayedPath, "shows"> & { upcoming: PlayedShow[]; past: PlayedShow[] };
export interface VenueNetwork {
  /** Known acts (or acts with people we know) with a show here today or later, soonest first. */
  booked: NetworkAct[];
  /** The rest that have played here, most recent first. */
  played: NetworkAct[];
  /** Known people who work at the room or book it through a promoter. */
  around: Exclude<KnownPath, { kind: "played" }>[];
}

/** The venue's Network tab: who we know that's booked to play here, who has played here, and who works or books here. */
export function venueNetwork(v: TraceVenue, d: TraceData, today: string): VenueNetwork {
  const out: VenueNetwork = { booked: [], played: [], around: [] };
  for (const p of traceWhoWeKnow(v, d)) {
    if (p.kind !== "played") { out.around.push(p); continue; }
    const { shows, ...rest } = p;
    const upcoming = shows.filter((s) => s.date >= today).reverse();
    const past = shows.filter((s) => s.date < today);
    (upcoming.length ? out.booked : out.played).push({ ...rest, upcoming, past });
  }
  out.booked.sort((x, y) => x.upcoming[0].date.localeCompare(y.upcoming[0].date) || x.act.name.localeCompare(y.act.name));
  return out;
}

/** The venues (of `venues`) with at least one path, for the Venues list's "We know someone" chip. */
export function venuesWeKnow(venues: readonly TraceVenue[], d: TraceData): Set<string> {
  const sets = knownSets(d);
  const byVenue = new Map<string, TraceData["events"][number][]>();
  for (const e of d.events) byVenue.set(e.venueId, [...(byVenue.get(e.venueId) ?? []), e]);
  return new Set(venues.filter((v) => trace(v, d, sets, byVenue.get(v.id) ?? []).length > 0).map((v) => v.id));
}

/** The act ids worth asking venueEvents about: the ones we know, or whose people we know. */
export function knownActIds(d: Pick<TraceData, "contacts" | "actNotes">): string[] {
  return [...knownSets({ ...d, promoters: [], events: [] }).acts.keys()].sort();
}

/** A link in a promoter's network diagram: who we know, and the venue (or the promoter itself) they get us to. */
export interface NetworkLink {
  from: string;
  /** A venue id, or "promoter" for someone who works for the promoter. */
  to: string;
  /** What the link means, in a few words ("works here", "plays here Mar 4", "played here 3 times"). */
  label: string;
  /** Upcoming (booked to play) links are drawn strongest. */
  strength: "booked" | "works" | "played";
}
export interface NetworkPerson {
  key: string;
  kind: "contact" | "act";
  id: string;
  name: string;
  /** An act: the people we know in it, and whether we know the band itself. */
  via?: Named[];
  actKnown?: boolean;
}
export interface PromoterNetwork {
  /** Everyone we know that reaches one of the promoter's rooms (or the promoter), in an order that keeps the links from crossing much. */
  people: NetworkPerson[];
  /** The promoter's venues someone reaches, then (`unreached`) the rest. */
  venues: Named[];
  unreached: Named[];
  links: NetworkLink[];
  /** Each reached venue's own Network breakdown, for the list under the diagram. */
  byVenue: Map<string, VenueNetwork>;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/**
 * A promoter's Network tab: how we can get to each of its venues through people we know. People who work for the promoter link
 * straight to it; everyone else links to the room they work at, are booked at or have played. `fmt` formats a show date.
 */
export function promoterNetwork(
  promoter: { id: string; contactIds?: string[] },
  venues: readonly (TraceVenue & { name: string })[],
  d: TraceData,
  today: string,
  fmt: (date: string) => string = (x) => x,
): PromoterNetwork {
  const { known } = knownSets(d);
  const people = new Map<string, NetworkPerson>();
  const links: NetworkLink[] = [];
  const seen = new Set<string>();
  const link = (p: NetworkPerson, l: Omit<NetworkLink, "from">) => {
    if (!people.has(p.key)) people.set(p.key, p);
    const k = `${p.key}>${l.to}`;
    if (seen.has(k)) return;
    seen.add(k);
    links.push({ from: p.key, ...l });
  };
  const contactNode = (c: Named): NetworkPerson => ({ key: `c:${c.id}`, kind: "contact", id: c.id, name: c.name });

  for (const id of new Set(promoter.contactIds ?? [])) {
    const c = known.get(id);
    if (c) link(contactNode(c), { to: "promoter", label: "works for them", strength: "works" });
  }
  const byVenue = new Map<string, VenueNetwork>();
  const reached: Named[] = [], unreached: Named[] = [];
  for (const v of [...venues].sort((x, y) => x.name.localeCompare(y.name))) {
    const net = venueNetwork(v, d, today);
    // Someone who books for this promoter is already linked to it; booking for another promoter still gets us to the room.
    const around = net.around.filter((p) => !(p.kind === "books" && p.promoter.id === promoter.id));
    const vn = { ...net, around };
    const any = vn.booked.length + vn.played.length + around.length > 0;
    (any ? reached : unreached).push({ id: v.id, name: v.name });
    if (!any) continue;
    byVenue.set(v.id, vn);
    for (const a of vn.booked) {
      link({ key: `a:${a.act.id}`, kind: "act", id: a.act.id, name: a.act.name, via: a.contacts, actKnown: a.actKnown },
        { to: v.id, label: `plays here ${fmt(a.upcoming[0].date)}`, strength: "booked" });
    }
    for (const p of around) {
      link(contactNode(p.contact), { to: v.id, label: p.kind === "works" ? "works here" : `books it for ${p.promoter.name}`, strength: "works" });
    }
    for (const a of vn.played) {
      link({ key: `a:${a.act.id}`, kind: "act", id: a.act.id, name: a.act.name, via: a.contacts, actKnown: a.actKnown },
        { to: v.id, label: a.past.length > 1 ? `played here ${plural(a.past.length, "time")}` : `played here ${fmt(a.past[0].date)}`, strength: "played" });
    }
  }
  // Order people by the average row of what they link to (the promoter sits below every venue), so lines mostly run straight across.
  const row = new Map<string, number>(reached.map((v, i) => [v.id, i]));
  row.set("promoter", reached.length);
  const order = (key: string) => { const xs = links.filter((l) => l.from === key).map((l) => row.get(l.to) ?? 0); return xs.reduce((s, x) => s + x, 0) / xs.length; };
  const sorted = [...people.values()].sort((x, y) => order(x.key) - order(y.key) || x.name.localeCompare(y.name));
  return { people: sorted, venues: reached, unreached, links, byVenue };
}

// ---------- the band's whole network (Booking → Network) ----------

export type PlaceKind = "venue" | "promoter" | "festival";
/** A column's node: a band member (or "the band", for people marked known with no one named), someone we know, or a place. */
export interface BandNode {
  key: string;
  kind: "member" | "band" | "contact" | "act" | PlaceKind;
  id: string;
  name: string;
  /** An act: the people we know in it, and whether we know the band itself. */
  via?: Named[];
  actKnown?: boolean;
}
export interface BandLink {
  from: string;
  to: string;
  /** What the link means, in a few words ("knows them", "through Kate", "works here", "plays here Mar 4"). */
  label: string;
  strength: "knows" | "booked" | "works" | "played";
}
/** A venue we reach through someone we know but have no contact for yet: who to ask for an introduction to its booker. */
export interface Intro {
  venue: Named;
  ask: { person: BandNode; how: string; knownBy: Named[] }[];
}
export interface BandNetwork {
  /** Column 1: the band members who know someone (A–Z), then "The band" for anyone marked known without a name. */
  us: BandNode[];
  /** Column 2: contacts and acts we know that reach a place, or that someone in the band knows. */
  people: BandNode[];
  /** Column 3: the venues, promoters and festivals they reach. */
  places: BandNode[];
  links: BandLink[];
  intros: Intro[];
  /** Every band member who knows someone, for the "whose network" filter (whatever `member` is). */
  members: Named[];
}
export interface BandNetData extends TraceData {
  /** The band's current members (musicians, not archived). */
  members: readonly Named[];
  venues: readonly (TraceVenue & { name: string })[];
  festivals: readonly { id: string; name: string; contactIds?: string[]; deletedAt?: unknown }[];
  /** Act names by id, for acts we know that aren't on any calendar we read (the calendar's bill names the rest). */
  actNames?: ReadonlyMap<string, string>;
}

export const BAND_KEY = "us:band";

/**
 * The band's network: us → the contacts and acts we know → the venues, promoters and festivals they get us into. A contact links to
 * the rooms, promoters and festivals it's on (this band's notes); an act to the rooms whose calendars have it, booked or played. An
 * act we reach only through its people links from whoever knows them ("through Kate"). `member` (a musician id) keeps just that
 * person's part. `fmt` formats a show date. Nothing is stored.
 */
export function bandNetwork(d: BandNetData, today: string, fmt: (date: string) => string = (x) => x, member?: string | null): BandNetwork {
  const memberName = new Map(d.members.map((m) => [m.id, m.name]));
  const whoKnows = (knownBy?: string[]): Named[] => [...new Set(knownBy ?? [])].flatMap((id) => memberName.has(id) ? [{ id, name: memberName.get(id)! }] : []);
  const usKey = (id: string) => `us:${id}`;
  const usNode = (m: Named | null): BandNode => m ? { key: usKey(m.id), kind: "member", id: m.id, name: m.name } : { key: BAND_KEY, kind: "band", id: "band", name: "The band" };

  const people = new Map<string, BandNode>();
  const us = new Map<string, BandNode>();
  const links: BandLink[] = [];
  const seen = new Set<string>();
  const link = (l: BandLink) => { const k = `${l.from}>${l.to}`; if (!seen.has(k)) { seen.add(k); links.push(l); } };
  /** Who knows each person we know (by person key): members, or [null] for "the band". */
  const knowers = new Map<string, Named[]>();

  const known = new Map<string, Named>();
  for (const c of d.contacts) {
    if (c.deletedAt || !isKnown(c)) continue;
    known.set(c.id, { id: c.id, name: c.name });
    const node: BandNode = { key: `c:${c.id}`, kind: "contact", id: c.id, name: c.name };
    people.set(node.key, node);
    knowers.set(node.key, whoKnows(c.knownBy));
  }
  const actName = new Map<string, string>();
  for (const e of d.events) for (const a of e.acts) if (a.actId && !actName.has(a.actId)) actName.set(a.actId, a.name);
  const acts = new Map<string, BandNode>();
  for (const n of d.actNotes) {
    if (n.deletedAt) continue;
    const via = (n.contactIds ?? []).flatMap((id) => known.get(id) ?? []);
    if (!isKnown(n) && !via.length) continue;
    const name = d.actNames?.get(n.actId) ?? actName.get(n.actId);
    if (!name) continue; // not loaded yet
    const node: BandNode = { key: `a:${n.actId}`, kind: "act", id: n.actId, name, via, actKnown: isKnown(n) };
    acts.set(n.actId, node);
    people.set(node.key, node);
    if (isKnown(n)) knowers.set(node.key, whoKnows(n.knownBy));
  }

  // Column 2 → 3.
  const places = new Map<string, BandNode>();
  const place = (kind: PlaceKind, x: Named) => { const key = `${kind[0]}p:${x.id}`; if (!places.has(key)) places.set(key, { key, kind, id: x.id, name: x.name }); return key; };
  const venueOf = new Map(d.venues.map((v) => [v.id, v]));
  for (const v of d.venues) {
    for (const id of new Set(v.contactIds ?? [])) {
      if (!known.has(id)) continue;
      const roles = [v.bookingContactIds?.includes(id) && "books it", v.dayOfContactIds?.includes(id) && "day-of"].filter(Boolean);
      link({ from: `c:${id}`, to: place("venue", v), label: roles.length ? `works here (${roles.join(", ")})` : "works here", strength: "works" });
    }
  }
  for (const p of d.promoters) {
    if (p.deletedAt) continue;
    for (const id of new Set(p.contactIds ?? [])) if (known.has(id)) link({ from: `c:${id}`, to: place("promoter", p), label: "works for them", strength: "works" });
  }
  for (const f of d.festivals) {
    if (f.deletedAt) continue;
    for (const id of new Set(f.contactIds ?? [])) if (known.has(id)) link({ from: `c:${id}`, to: place("festival", f), label: "works on it", strength: "works" });
  }
  const shows = new Map<string, { upcoming: string[]; past: string[] }>(); // `${actId}>${venueId}`
  for (const e of d.events) {
    if ((e.status && SKIP_STATUS.has(e.status)) || !venueOf.has(e.venueId)) continue;
    for (const a of e.acts) {
      if (!a.actId || !acts.has(a.actId)) continue;
      const k = `${a.actId}>${e.venueId}`;
      const s = shows.get(k) ?? { upcoming: [], past: [] };
      (e.date >= today ? s.upcoming : s.past).push(e.date);
      shows.set(k, s);
    }
  }
  for (const [k, s] of shows) {
    const [actId, venueId] = k.split(">");
    const to = place("venue", venueOf.get(venueId)!);
    if (s.upcoming.length) link({ from: `a:${actId}`, to, label: `plays here ${fmt(s.upcoming.sort()[0])}`, strength: "booked" });
    else link({ from: `a:${actId}`, to, label: s.past.length > 1 ? `played here ${s.past.length} times` : `played here ${fmt(s.past[0])}`, strength: "played" });
  }

  // Column 1 → 2. People marked known with no member named hang off "The band"; an act known only through its people, off theirs.
  for (const p of people.values()) {
    const ks = knowers.get(p.key);
    if (ks) {
      for (const m of ks.length ? ks : [null]) { const u = usNode(m); us.set(u.key, u); link({ from: u.key, to: p.key, label: "knows them", strength: "knows" }); }
    }
    if (p.kind === "act" && !p.actKnown) {
      for (const c of p.via ?? []) {
        const ks2 = knowers.get(`c:${c.id}`) ?? [];
        for (const m of ks2.length ? ks2 : [null]) { const u = usNode(m); us.set(u.key, u); link({ from: u.key, to: p.key, label: `through ${c.name}`, strength: "knows" }); }
      }
    }
  }
  const allMembers = [...us.values()].filter((u) => u.kind === "member").map((u) => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name));

  // One member's part: their links into column 2, and everything those people reach.
  let L = links;
  if (member) {
    const mine = new Set(links.filter((l) => l.from === usKey(member)).map((l) => l.to));
    L = links.filter((l) => l.from === usKey(member) || mine.has(l.from));
  }
  const used = new Set(L.flatMap((l) => [l.from, l.to]));
  const usCol = [...us.values()].filter((u) => used.has(u.key)).sort((a, b) => (a.kind === "band" ? 1 : 0) - (b.kind === "band" ? 1 : 0) || a.name.localeCompare(b.name));
  // Order each column by the average row of what links into it, so lines mostly run straight across.
  const rowOf = new Map<string, number>(usCol.map((u, i) => [u.key, i]));
  const avg = (key: string) => { const xs = L.filter((l) => l.to === key).map((l) => rowOf.get(l.from)).filter((x): x is number => x !== undefined); return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : Infinity; };
  const order = (xs: BandNode[]) => xs.map((x) => [x, avg(x.key)] as const).sort((a, b) => a[1] - b[1] || a[0].name.localeCompare(b[0].name)).map(([x]) => x);
  const peopleCol = order([...people.values()].filter((p) => used.has(p.key)));
  peopleCol.forEach((p, i) => rowOf.set(p.key, i));
  const placesCol = order([...places.values()].filter((p) => used.has(p.key)));

  // Intros: a venue someone reaches where we have no contact at all, not even through one of its promoters.
  const promoterHasPeople = new Set(d.promoters.filter((p) => !p.deletedAt && p.contactIds?.length).map((p) => p.id));
  const promotersOf = (v: TraceVenue) => new Set([...(v.promoterIds ?? []), ...d.promoters.filter((p) => p.venueIds?.includes(v.id)).map((p) => p.id)]);
  const intros: Intro[] = [];
  for (const pl of placesCol) {
    if (pl.kind !== "venue") continue;
    const v = venueOf.get(pl.id)!;
    if (v.contactIds?.length || [...promotersOf(v)].some((id) => promoterHasPeople.has(id))) continue;
    const ask = L.filter((l) => l.to === pl.key).map((l) => {
      const person = people.get(l.from)!;
      const by = L.filter((x) => x.to === person.key).map((x) => us.get(x.from)!).filter((u) => u.kind === "member").map((u) => ({ id: u.id, name: u.name }));
      return { person, how: l.label, knownBy: [...new Map(by.map((m) => [m.id, m])).values()] };
    });
    intros.push({ venue: { id: pl.id, name: pl.name }, ask });
  }
  intros.sort((a, b) => a.venue.name.localeCompare(b.venue.name));
  return { us: usCol, people: peopleCol, places: placesCol, links: L, intros, members: allMembers };
}
