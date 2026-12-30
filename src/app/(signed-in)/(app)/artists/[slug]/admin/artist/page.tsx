"use client";
import { useEffect, useState } from "react";
import { AdminOnly } from "@/components/Guard";
import { ErrorBox, PageHeader, Select, StatusBadge, useCommand, TextArea, TextInput } from "@/components/ui";
import { Icons } from "@/components/people/shared";
import { SaveStatus } from "@/components/SaveStatus";
import { useAutosave } from "@/lib/autosave";
import { useRouter } from "next/navigation";
import { useArtist } from "@/lib/artist";
import { artistPath } from "@/lib/routes";
import { withScheme } from "@/lib/links";
import { zoneOptions } from "@/lib/timezone";
import { ARTIST_LINKS, DEFAULT_LIST_WORDING, SIGNAL_GROUP_PREFIX, artistSlug, normalizePaymentUrl, normalizeSignalGroupUrl, type Artist, type ArtistLinkKey } from "@/schema";
import { Icon } from "@/components/ui/icons";

type Links = Artist["links"];
/** The home town as typed: "" = not filled in. */
type Town = { city: string; state: string };
const NO_TOWN: Town = { city: "", state: "" };


export default function ArtistPage() { return <AdminOnly><ArtistEditor /></AdminOnly>; }

/**
 * Name and web address (/artists/{slug}) in one card: read-only until Edit, then saved together with Save.
 * Not autosaved: changing the address breaks old links, and the page you're on moves with it.
 */
function ArtistCard({ artist }: { artist: Artist }) {
  const router = useRouter();
  const { call, error, busy, setError } = useCommand();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(artist.name);
  const [slug, setSlug] = useState(artist.slug);
  const check = artistSlug.safeParse(slug);
  const hint = slug && !check.success ? check.error.issues[0]?.message : null;
  const changed = name.trim() !== artist.name || slug !== artist.slug;
  function open() { setName(artist.name); setSlug(artist.slug); setError(null); setEditing(true); }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Artist name is required");
    if (!check.success) return setError(hint ?? "Not a valid URL name");
    if (!changed) return setEditing(false);
    const patch: { name?: string; slug?: string } = {};
    if (name.trim() !== artist.name) patch.name = name.trim();
    if (slug !== artist.slug) patch.slug = slug;
    if (!(await call("artists.update", { id: artist.id, patch }))) return;
    setEditing(false);
    if (patch.slug) router.replace(artistPath(patch.slug, "/admin/artist"));
  }
  return (
    <section className={`card${editing ? " editing" : ""}`} data-testid="artist-card" aria-labelledby="artist-card-title">
      <div className="card-head">
        <h2 id="artist-card-title">Name and web address</h2>
        {editing ? <StatusBadge status="editing" tone="active" />
          : <button type="button" className="card-edit" onClick={open} data-testid="artist-edit">Edit</button>}
      </div>
      {editing ? (
        <form className="grid gap-4" onSubmit={save} data-testid="artist-form">
          <div className="grid gap-2">
            <label htmlFor="artist-name" className="lbl">Artist name</label>
            <TextInput id="artist-name"  value={name} onChange={(e) => { setName(e.target.value); setError(null); }} data-testid="artist-name" autoFocus />
          </div>
          <div className="grid gap-2">
            <label htmlFor="artist-slug" className="lbl">Web address</label>
            <div className="flex items-center gap-2">
              <span className="s">/artists/</span>
              <TextInput id="artist-slug" className="!w-auto flex-1" value={slug} onChange={(e) => { setSlug(e.target.value.trim().toLowerCase()); setError(null); }}
                aria-invalid={!!hint} data-testid="artist-slug" spellCheck={false} autoCapitalize="none" />
            </div>
            {hint ? <span className="err" data-testid="artist-slug-hint">{hint}</span> : <span className="s">Lowercase letters, numbers and hyphens. Links with the old address stop working.</span>}
          </div>
          <ErrorBox error={error} />
          <div className="card-foot"><div className="end">
            <button type="button" className="btn quiet" onClick={() => { setEditing(false); setError(null); }} data-testid="artist-cancel">Cancel</button>
            <button className="btn acc" disabled={busy || !name.trim() || !check.success || !changed} data-testid="artist-save">Save</button>
          </div></div>
        </form>
      ) : (
        <dl className="grid gap-3 m-0">
          <div className="grid gap-0.5"><dt className="lbl">Artist name</dt><dd className="m-0" data-testid="artist-name-value">{artist.name}</dd></div>
          <div className="grid gap-0.5"><dt className="lbl">Web address</dt><dd className="m-0" data-testid="artist-slug-value"><span className="s">/artists/</span>{artist.slug}</dd></div>
        </dl>
      )}
    </section>
  );
}

/** Spotify, Instagram and the rest: one row per platform the artist has, editable in place (autosaved), with an Add row for the others. */
function LinksCard({ links, onChange }: { links: Links; onChange: (next: Links) => void }) {
  const [kind, setKind] = useState<ArtistLinkKey | "">("");
  const [url, setUrl] = useState("");
  const have = ARTIST_LINKS.filter(([k]) => links[k] !== undefined);
  const free = ARTIST_LINKS.filter(([k]) => links[k] === undefined);
  const without = (k: ArtistLinkKey) => { const next = { ...links }; delete next[k]; return next; };
  function add(e: React.FormEvent) {
    e.preventDefault();
    if (!kind || !url.trim()) return;
    onChange({ ...links, [kind]: withScheme(url.trim()) });
    setKind(""); setUrl("");
  }
  return (
    <section className="card" data-testid="links" aria-labelledby="links-title">
      <div><h2 id="links-title" className="text-lg font-extrabold">Links</h2><p className="s">Where people can find the band online.</p></div>
      {have.length === 0 ? <p className="s" data-testid="links-empty">No links yet.</p> : (
        <ul className="link-list">{have.map(([k, label]) => (
          <li key={k} data-testid={`link-${k}`}>
            <label htmlFor={`link-${k}-url`}>{label}</label>
            <TextInput id={`link-${k}-url`}  type="url" value={links[k]} spellCheck={false} autoCapitalize="none" data-testid={`link-${k}-url`}
              onChange={(e) => onChange({ ...links, [k]: e.target.value })}
              onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== links[k]) onChange({ ...links, [k]: withScheme(v) }); }} />
            <button type="button" className="icon-btn danger" aria-label={`Delete ${label} link`} data-testid={`link-${k}-delete`} onClick={() => onChange(without(k))}>{Icons.trash}</button>
          </li>
        ))}</ul>
      )}
      {free.length > 0 && (
        <form className="link-add" onSubmit={add} noValidate data-testid="link-add">
          <Select<ArtistLinkKey> value={kind} options={free} onChange={setKind} placeholder="Add a link…" label="Platform" testid="link-add-kind" />
          <TextInput type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" aria-label="URL" spellCheck={false} autoCapitalize="none" data-testid="link-add-url" />
          <button className="btn acc" disabled={!kind || !url.trim()} data-testid="link-add-save">Add</button>
        </form>
      )}
    </section>
  );
}

/** What the band plays: chips, autosaved. Booking's opener guess moves a show up when the headliner's genres fit these (#79). */
function GenresCard({ genres, onChange }: { genres: string[]; onChange: (next: string[]) => void }) {
  const [draft, setDraft] = useState("");
  function add(e: React.FormEvent) {
    e.preventDefault();
    const g = draft.trim().toLowerCase().replace(/\s+/g, " ");
    if (g && !genres.includes(g)) onChange([...genres, g]);
    setDraft("");
  }
  return (
    <section className="card" data-testid="genres" aria-labelledby="genres-title">
      <div><h2 id="genres-title" className="text-lg font-extrabold">Genres</h2><p className="s">What the band plays. Booking uses these to spot headliners who fit your sound.</p></div>
      {genres.length === 0 ? <p className="s" data-testid="genres-empty">No genres yet.</p> : (
        <div className="flex flex-wrap gap-2" data-testid="genres-list">
          {genres.map((g) => (
            <span key={g} className="chip w lg" data-testid={`genre-${g}`}>{g}<button type="button" aria-label={`Remove ${g}`} onClick={() => onChange(genres.filter((x) => x !== g))} data-testid={`genre-remove-${g}`}><Icon name="close" size={16} /></button></span>
          ))}
        </div>
      )}
      <form className="link-add one" onSubmit={add} noValidate data-testid="genre-add">
        <TextInput value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="e.g. americana" aria-label="Add a genre" data-testid="genre-add-input" />
        <button className="btn acc" disabled={!draft.trim()} data-testid="genre-add-save">Add</button>
      </form>
    </section>
  );
}

/** Where the band is from: a booking campaign's "Next 10" tab scores festivals by how far they are from here. Autosaved once both parts are in; both empty removes it. */
function HomeTownCard({ town, onChange }: { town: Town; onChange: (next: Town) => void }) {
  const half = !town.city.trim() !== !town.state.trim();
  return (
    <section className="card" id="home-town" data-testid="home-town-card" aria-labelledby="home-town-title">
      <div><h2 id="home-town-title" className="text-lg font-extrabold">Home town</h2><p className="s">Where the band is from. Booking puts the festivals closest to it higher on a campaign&apos;s Next 10.</p></div>
      <ul className="link-list">
        <li>
          <label htmlFor="home-town-city">City</label>
          <TextInput id="home-town-city" value={town.city} maxLength={80} data-testid="home-town-city" onChange={(e) => onChange({ ...town, city: e.target.value })} />
        </li>
        <li>
          <label htmlFor="home-town-state">State</label>
          <TextInput id="home-town-state" value={town.state} maxLength={40} placeholder="CO" data-testid="home-town-state" onChange={(e) => onChange({ ...town, state: e.target.value })} />
        </li>
      </ul>
      {half && <span className="err" data-testid="home-town-hint">{town.city.trim() ? "Add the state too." : "Add the city too."}</span>}
    </section>
  );
}

/** The band's Signal group (Who's free can post there). Not a link: it's private, so it has its own card. Autosaved; empty or Delete removes it. */
function BandChatCard({ url, onChange }: { url: string; onChange: (next: string) => void }) {
  const r = url.trim() ? normalizeSignalGroupUrl(url) : null;
  const bad = !!r && "error" in r;
  return (
    <section className="card" data-testid="band-chat" aria-labelledby="band-chat-title">
      <div><h2 id="band-chat-title" className="text-lg font-extrabold">Band chat</h2><p className="s">Only band members can see this. Anyone with the link can join the group.</p></div>
      <ul className="link-list"><li>
        <label htmlFor="signal-group-url">Signal group</label>
        <TextInput id="signal-group-url"  type="text" inputMode="url" value={url} placeholder={`${SIGNAL_GROUP_PREFIX}…`} spellCheck={false} autoCapitalize="none"
          aria-invalid={bad} data-testid="signal-group-url" onChange={(e) => onChange(e.target.value)} />
        {url && <button type="button" className="icon-btn danger" aria-label="Delete Signal group link" data-testid="signal-group-delete" onClick={() => onChange("")}>{Icons.trash}</button>}
      </li></ul>
      {r && "error" in r ? <span className="err" data-testid="signal-group-hint">{r.error}</span>
        : <span className="s">In Signal: the group&apos;s settings, Group link, Share.</span>}
    </section>
  );
}

/** Fans and Merch on/off, the payment app link and the list page's opt-in wording. All autosaved; an empty field removes the setting. */
function FansMerchCard({ features, payment, wording, onFeature, onPayment, onWording }: {
  features: NonNullable<Artist["features"]>; payment: string; wording: string;
  onFeature: (k: "fans" | "merch", on: boolean) => void; onPayment: (next: string) => void; onWording: (next: string) => void;
}) {
  const r = payment.trim() ? normalizePaymentUrl(payment) : null;
  const bad = !!r && "error" in r;
  return (
    <section className="card" data-testid="fans-merch-card" aria-labelledby="fans-merch-title">
      <div><h2 id="fans-merch-title" className="text-lg font-extrabold">Fans &amp; merch</h2><p className="s">Turn on the fan list and the merch table. Off hides their pages and menu items.</p></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!features.fans} onChange={(e) => onFeature("fans", e.target.checked)} data-testid="feature-fans" />Fans (the email list)</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!features.merch} onChange={(e) => onFeature("merch", e.target.checked)} data-testid="feature-merch" />Merch</label>
      <ul className="link-list"><li>
        <label htmlFor="payment-url">Payment app</label>
        <TextInput id="payment-url"  type="text" inputMode="url" value={payment} placeholder="https://venmo.com/u/yourname" spellCheck={false} autoCapitalize="none"
          aria-invalid={bad} data-testid="payment-url" onChange={(e) => onPayment(e.target.value)} />
        {payment && <button type="button" className="icon-btn danger" aria-label="Delete payment link" data-testid="payment-url-delete" onClick={() => onPayment("")}>{Icons.trash}</button>}
      </li></ul>
      {r && "error" in r ? <span className="err" data-testid="payment-url-hint">{r.error}</span>
        : <span className="s">Where fans pay for merch. Venmo for now; only band members see this.</span>}
      <label className="grid gap-1"><span className="lbl">List page wording</span>
        <TextArea rows={3} value={wording} placeholder={DEFAULT_LIST_WORDING} data-testid="list-wording" onChange={(e) => onWording(e.target.value)} />
      </label>
      <span className="s">Shown under the Join button, and saved with each signup.</span>
    </section>
  );
}

/** The artist's own time zone: every "today", day-of time, reminder and calendar event uses it (a venue with its own zone wins for its shows). Autosaved. */
function TimeZoneCard({ zone, onChange }: { zone: string; onChange: (next: string) => void }) {
  return (
    <section className="card" data-testid="time-zone-card" aria-labelledby="time-zone-title">
      <div><h2 id="time-zone-title" className="text-lg font-extrabold">Time zone</h2>
        <p className="s">Where the band is. Today, show times and calendar events use it, unless a venue has its own time zone.</p></div>
      <Select<string> value={zone} options={zoneOptions(zone)} onChange={onChange} label="Time zone" testid="artist-time-zone" {...(zone ? {} : { placeholder: "Pick a time zone" })} />
    </section>
  );
}

type Bit = NonNullable<Artist["bandsintown"]>;
/**
 * Bandsintown: the artist ID (the number in your Bandsintown for Artists links) makes "Open Bandsintown" go straight to adding an
 * event; the API key lets Roadie see which shows are already listed and tick their "Add to Bandsintown" to-dos. Autosaved.
 */
function BandsintownCard({ bit, onChange }: { bit: Bit; onChange: (next: Bit) => void }) {
  const badId = !!bit.artistId && !/^\d+$/.test(bit.artistId.trim());
  return (
    <section className="card" id="bandsintown" data-testid="bandsintown-card" aria-labelledby="bandsintown-title">
      <div><h2 id="bandsintown-title" className="text-lg font-extrabold">Bandsintown</h2>
        <p className="s">Roadie can&apos;t add shows to Bandsintown for you. With these, a confirmed show&apos;s &quot;Add to Bandsintown&quot; to-do opens the right page, and ticks itself once the show is listed.</p></div>
      <ul className="link-list">
        <li>
          <label htmlFor="bit-artist-id">Artist ID</label>
          <TextInput id="bit-artist-id"  inputMode="numeric" value={bit.artistId ?? ""} placeholder="15563770" spellCheck={false} aria-invalid={badId}
            data-testid="bit-artist-id" onChange={(e) => onChange({ ...bit, artistId: e.target.value })} />
        </li>
        <li>
          <label htmlFor="bit-app-id">API key</label>
          <TextInput id="bit-app-id"  value={bit.appId ?? ""} spellCheck={false} autoCapitalize="none" autoComplete="off"
            data-testid="bit-app-id" onChange={(e) => onChange({ ...bit, appId: e.target.value })} />
        </li>
      </ul>
      {badId ? <span className="err" data-testid="bit-artist-id-hint">Use the number from your Bandsintown for Artists link (artists.bandsintown.com/artists/<b>15563770</b>/…).</span>
        : <span className="s">Artist ID: the number in your Bandsintown for Artists address bar. API key: the app_id Bandsintown gave the band.</span>}
    </section>
  );
}

function ArtistEditor() {
  const { error } = useCommand();
  const artist = useArtist().doc ?? undefined;
  const [links, setLinks] = useState<Links>({});
  const [signal, setSignal] = useState("");
  const [features, setFeatures] = useState<NonNullable<Artist["features"]>>({});
  const [payment, setPayment] = useState("");
  const [wording, setWording] = useState("");
  const [genres, setGenres] = useState<string[]>([]);
  const [town, setTown] = useState<Town>(NO_TOWN);
  const [bit, setBit] = useState<Bit>({});
  const [zone, setZone] = useState("");
  const resetFrom = (a: Artist) => { setZone(a.timeZone ?? ""); setBit(a.bandsintown ?? {}); setLinks(a.links ?? {}); setGenres(a.genres ?? []); setTown(a.homeTown ?? NO_TOWN); setSignal(a.signalGroupUrl ?? ""); setFeatures(a.features ?? {}); setPayment(a.paymentUrl ?? ""); setWording(a.listWording ?? ""); };
  const as = useAutosave({ command: "artists.update", id: artist?.id ?? "", rev: artist?.rev, scope: "general", title: artist?.name, onUseTheirs: () => artist && resetFrom(artist) });

  // Follow the live document (someone else's edit, an Undo, the ids the server gave) whenever nothing of ours is waiting to be saved.
  const liveKey = JSON.stringify(artist ? [artist.links, artist.signalGroupUrl, artist.paymentUrl, artist.listWording, artist.features, artist.genres, artist.homeTown, artist.bandsintown, artist.timeZone] : null);
  useEffect(() => { if (artist && !as.isBusy()) resetFrom(artist); }, [liveKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!artist) return null;

  function editLinks(next: Links) {
    setLinks(next);
    if (Object.values(next).some((v) => !v?.trim())) return as.hold("each link needs a URL (or delete it)");
    as.patch({ links: next });
  }
  function editSignal(next: string) {
    setSignal(next);
    // Stored in one form however it was pasted (sgnl://, no https, stray spaces); the field shows the stored form once saved.
    const r = next.trim() ? normalizeSignalGroupUrl(next) : null;
    if (r && "error" in r) return as.hold("the Signal group needs its signal.group invite link (or delete it)");
    as.patch({ signalGroupUrl: r?.url ?? null });
  }
  function editPayment(next: string) {
    setPayment(next);
    const r = next.trim() ? normalizePaymentUrl(next) : null;
    if (r && "error" in r) return as.hold("the payment app needs a Venmo link (or delete it)");
    as.patch({ paymentUrl: r?.url ?? null });
  }
  function editBit(next: Bit) {
    setBit(next);
    const artistId = next.artistId?.trim(), appId = next.appId?.trim();
    if (artistId && !/^\d+$/.test(artistId)) return as.hold("the Bandsintown artist ID is a number");
    as.patch({ bandsintown: artistId || appId ? { ...(artistId ? { artistId } : {}), ...(appId ? { appId } : {}) } : null });
  }
  function editZone(next: string) { setZone(next); if (next) as.patch({ timeZone: next }); }
  function editGenres(next: string[]) { setGenres(next); as.patch({ genres: next.length ? next : null }); }
  function editTown(next: Town) {
    setTown(next);
    const city = next.city.trim(), state = next.state.trim();
    if (!city !== !state) return as.hold("the home town needs a city and a state");
    as.patch({ homeTown: city ? { city, state } : null });
  }
  function editWording(next: string) { setWording(next); as.patch({ listWording: next.trim() || null }); }
  function editFeature(k: "fans" | "merch", on: boolean) { const next = { ...features, [k]: on }; setFeatures(next); as.patch({ features: next }); }
  return (
    <div className="grid gap-6" onBlur={() => void as.flush()}>
      <PageHeader title="General" meta="The band's name, web address, time zone, links, genres and home town." status={<SaveStatus {...as.statusProps} />} />
      <ErrorBox error={error} />
      <ArtistCard artist={artist} />
      <LinksCard links={links} onChange={editLinks} />
      <TimeZoneCard zone={zone} onChange={editZone} />
      <GenresCard genres={genres} onChange={editGenres} />
      <HomeTownCard town={town} onChange={editTown} />
      <BandChatCard url={signal} onChange={editSignal} />
      <BandsintownCard bit={bit} onChange={editBit} />
      <FansMerchCard features={features} payment={payment} wording={wording} onFeature={editFeature} onPayment={editPayment} onWording={editWording} />
    </div>
  );
}
