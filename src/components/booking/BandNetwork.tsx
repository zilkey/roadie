"use client";
/**
 * Booking → Network: the band's whole network in three columns. Us (each band member, from "Who knows them" on a contact or an act;
 * "The band" for anyone marked known with no one named) → the contacts and acts we know → the venues, promoters and festivals they
 * get us into. Then "Ask for an intro": rooms someone reaches where we have no contact yet. The graph comes from src/lib/whoWeKnow.ts.
 */
import { Fragment, useMemo, useState } from "react";
import Link, { useZone } from "@/lib/artist";
import { useDocs } from "@/lib/firestore-hooks";
import { PageTitle } from "@/components/ui";
import { DetailCard } from "@/components/booking/DetailCards";
import { BackLink, hrefFor, useBooking } from "@/components/booking/common";
import { useBandMembers, useWeKnowData } from "@/components/booking/WhoWeKnow";
import { bandNetwork, knownActIds, type BandLink, type BandNetwork, type BandNode } from "@/lib/whoWeKnow";
import { fmtEventYear } from "@/lib/venueEvents";
import { dateInZone } from "@/lib/timezone";
import type { ActDoc } from "@/schema";

const ROW = 56;
/** Column left edges and widths, in % of the diagram's width: Us | Who we know | Where they get us. */
const COL = { us: { left: 0, w: 20 }, people: { left: 29, w: 30 }, places: { left: 68, w: 32 } } as const;
const centres = (n: number, h: number) => Array.from({ length: n }, (_, i) => (h - n * ROW) / 2 + i * ROW + ROW / 2);
const PLACE_WORD = { venue: "Venue", promoter: "Promoter", festival: "Festival" } as const;

/** Everything linked to `key` going right (what it reaches) and going left (who reaches it). */
function chain(links: readonly BandLink[], key: string): Set<string> {
  const out = new Set([key]);
  for (const dir of ["right", "left"] as const) {
    let front = [key];
    while (front.length) {
      const next: string[] = [];
      for (const l of links) {
        const [a, b] = dir === "right" ? [l.from, l.to] : [l.to, l.from];
        if (front.includes(a) && !out.has(b)) { out.add(b); next.push(b); }
      }
      front = next;
    }
  }
  return out;
}

function hrefOf(n: BandNode): string | null {
  if (n.kind === "contact" || n.kind === "act" || n.kind === "venue" || n.kind === "promoter" || n.kind === "festival") return hrefFor(n.kind, n.id);
  return null;
}

function sub(n: BandNode, net: BandNetwork): string {
  const out = net.links.filter((l) => l.from === n.key);
  const into = net.links.filter((l) => l.to === n.key);
  if (n.kind === "member" || n.kind === "band") return `knows ${out.length}`;
  if (n.kind === "contact" || n.kind === "act") {
    const via = n.kind === "act" && n.via?.length ? `${n.via.map((c) => c.name).join(", ")}${n.actKnown ? " + the band" : ""} · ` : "";
    return via + (out.length === 0 ? "no place yet" : out.length === 1 ? out[0].label : `${out.length} places`);
  }
  return `${PLACE_WORD[n.kind]} · ${into.length} ${into.length === 1 ? "way" : "ways"} in`;
}

function Diagram({ net }: { net: BandNetwork }) {
  const [hot, setHot] = useState<string | null>(null);
  const h = Math.max(net.us.length, net.people.length, net.places.length, 1) * ROW;
  const y = new Map<string, number>();
  const col = new Map<string, keyof typeof COL>();
  for (const [name, nodes] of [["us", net.us], ["people", net.people], ["places", net.places]] as const) {
    centres(nodes.length, h).forEach((c, i) => { y.set(nodes[i].key, c); col.set(nodes[i].key, name); });
  }
  const lit = useMemo(() => hot ? chain(net.links, hot) : null, [hot, net.links]);
  const on = (k: string) => !lit || lit.has(k);
  const curve = (x1: number, y1: number, x2: number, y2: number) => { const m = (x1 + x2) / 2; return `M${x1} ${y1} C${m} ${y1} ${m} ${y2} ${x2} ${y2}`; };
  const hover = (key: string) => ({ onMouseEnter: () => setHot(key), onMouseLeave: () => setHot(null), onFocus: () => setHot(key), onBlur: () => setHot(null) });
  const node = (n: BandNode) => {
    const c = COL[col.get(n.key)!];
    const href = hrefOf(n);
    const cls = n.kind === "member" || n.kind === "band" ? "member" : n.kind === "act" ? "act" : n.kind === "contact" ? "" : n.kind;
    return (
      <div key={n.key} className={`net-node ${cls}${on(n.key) ? "" : " dim"}`} style={{ top: y.get(n.key)! - (ROW - 12) / 2, left: `${c.left}%`, width: `${c.w}%`, height: ROW - 12 }} {...hover(n.key)}>
        {href
          ? <Link href={n.kind === "venue" ? `${href}?tab=network` : href} className="nm" data-testid={`band-net-${n.kind}-${n.id}`}>{n.name}</Link>
          : <span className="nm" tabIndex={0} data-testid={`band-net-${n.kind}-${n.id}`}>{n.name}</span>}
        <span className="sub">{sub(n, net)}</span>
      </div>
    );
  };
  return (
    <div className="net-scroll">
      <div className="net-heads">
        <span style={{ left: `${COL.us.left}%` }}>Us</span><span style={{ left: `${COL.people.left}%` }}>Who we know</span><span style={{ left: `${COL.places.left}%` }}>Where they get us</span>
      </div>
      <div className="net-diagram" style={{ height: h }} data-testid="band-network-diagram">
        <svg viewBox={`0 0 100 ${h}`} preserveAspectRatio="none" width="100%" height={h} aria-hidden>
          {net.links.map((l) => {
            const a = COL[col.get(l.from)!], b = COL[col.get(l.to)!];
            const k = `${l.from}>${l.to}`;
            return <path key={k} d={curve(a.left + a.w, y.get(l.from)!, b.left, y.get(l.to)!)} className={`net-link ${l.strength}${!lit || (lit.has(l.from) && lit.has(l.to)) ? "" : " dim"}`} vectorEffect="non-scaling-stroke"><title>{l.label}</title></path>;
          })}
        </svg>
        {net.us.map(node)}
        {net.people.map(node)}
        {net.places.map(node)}
      </div>
      <div className="net-key s">
        <span><i className="knows" />knows them</span><span><i className="booked" />booked to play</span><span><i className="works" />works there</span><span><i className="played" />played there</span>
      </div>
    </div>
  );
}

const names = (xs: { id: string; name: string }[]) => xs.map((m) => m.name.split(" ")[0]).join(", ");

/** The Network page (admins only; the route wraps it in AdminOnly). */
export function BandNetworkPage() {
  const b = useBooking();
  const data = useWeKnowData(b);
  const members = useBandMembers();
  const zone = useZone();
  const today = dateInZone(zone);
  const [who, setWho] = useState<string | null>(null);
  const actIds = useMemo(() => knownActIds(data), [data]);
  const acts = useDocs<ActDoc>("acts", actIds);
  const actNames = useMemo(() => new Map((acts.rows ?? []).map((a) => [a.id, a.name])), [acts.rows]);
  const net = useMemo(() => bandNetwork({ ...data, members, venues: b.venues, festivals: b.festivals, actNames }, today, fmtEventYear, who),
    [data, members, b.venues, b.festivals, actNames, today, who]);
  const empty = net.people.length === 0;
  return (
    <div className="grid gap-4" data-testid="band-network">
      <span className="min-[900px]:hidden"><BackLink href="/booking" label="Booking" /></span>{/* desktop: the Booking sub-nav */}
      <PageTitle title="Network" sub="Who in the band knows whom, and the venues, promoters and festivals they can get us into." />
      {net.members.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Whose network" data-testid="band-network-who">
          <span className="s font-semibold">Whose network</span>
          <button type="button" className={`chip ${who === null ? "a" : "w"}`} aria-pressed={who === null} onClick={() => setWho(null)} data-testid="band-network-who-all">Everyone</button>
          {net.members.map((m) => (
            <button key={m.id} type="button" className={`chip ${who === m.id ? "a" : "w"}`} aria-pressed={who === m.id} onClick={() => setWho(who === m.id ? null : m.id)} data-testid={`band-network-who-${m.id}`}>{m.name}</button>
          ))}
        </div>
      )}
      <DetailCard private title="Who we know" testid="band-network-map">
        {b.loading ? <span className="s">Loading…</span>
          : empty ? <div className="empty" data-testid="band-network-empty"><span>No one marked yet. Tick &ldquo;We know&rdquo; on Contacts or Acts, then pick who in the band knows them on their page.</span></div>
          : <Diagram net={net} />}
      </DetailCard>
      {!empty && (
        <DetailCard private title={`Ask for an intro (${net.intros.length})`} testid="band-network-intros">
          {net.intros.length === 0
            ? <div className="empty"><span>Every room someone gets us into already has a contact.</span></div>
            : net.intros.map((i) => (
              <div key={i.venue.id} className="d-row" data-testid={`band-network-intro-${i.venue.id}`}>
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                  <Link href={hrefFor("venue", i.venue.id)} className="font-semibold underline">{i.venue.name}</Link>
                  <span className="d-muted">no contact yet · ask</span>
                  {i.ask.map((a, k) => (
                    <Fragment key={a.person.key}>
                      {k > 0 && <span className="d-muted">or</span>}
                      <span>
                        <Link href={hrefFor(a.person.kind as "contact" | "act", a.person.id)} className="underline">{a.person.name}</Link>
                        <span className="d-muted"> ({a.how}{a.knownBy.length ? `; ${names(a.knownBy)} ${a.knownBy.length === 1 ? "knows" : "know"} them` : ""})</span>
                      </span>
                    </Fragment>
                  ))}
                </div>
              </div>
            ))}
        </DetailCard>
      )}
      <span className="s" data-testid="band-network-hint">
        Someone counts when you tick &ldquo;We know&rdquo; on them in Contacts or on the Acts tab; pick who knows them on their page. Contacts reach the venues, promoters and festivals they&apos;re on; acts reach the rooms whose calendars have them.
      </span>
    </div>
  );
}
