"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import Link, { useArtist, useZone } from "@/lib/artist";
import { ErrorBox, PageHeader, TabBar, useTabParam, TextInput } from "@/components/ui";
import { Icons } from "@/components/people/shared";
import { SaveStatus } from "@/components/SaveStatus";
import { useAutosave } from "@/lib/autosave";
import { useDragReorder } from "@/lib/drag-reorder";
import { useCollection } from "@/lib/firestore-hooks";
import { moved } from "@/components/shows/checklists/shared";
import { money, parsePrice } from "@/lib/merch";
import { fmtLong, publicShowName } from "@/lib/shows";
import { dateInZone } from "@/lib/timezone";
import { DEFAULT_LIST_WORDING } from "@/lib/fans";
import { ARTIST_LINKS, FanLink, MAX_LOGO_CHARS, normalizeInstagramUrl, paymentAppOf, type Artist, type FanPageStyle, type MerchItem } from "@/schema/artists";
import { FAN_PAGE_BUTTONS } from "@/schema/shows";
import { fanPreviewHref } from "@/components/shows/page/FanPageCard";
import type { Show } from "@/schema";
import { FansTab } from "./FansPage";
import { Icon } from "@/components/ui/icons";
import { withScheme } from "@/lib/links";
import { FanPageView, type FanPageData } from "@/app/f/[slug]/FanList";

/** The Fan Page's tabs, in order: [?tab= value, label, admins only]. */
export const FAN_PAGE_TABS = [
  ["price", "Merch prices", true], ["money", "Money", true], ["qr", "QR code", true],
  ["links", "Links", true], ["settings", "Settings", true], ["fans", "Signups", false],
] as const;
export type FanPageTab = (typeof FAN_PAGE_TABS)[number][0];

const newId = () => Math.random().toString(36).slice(2, 10);
const priceText = (cents: number) => money(cents).slice(1);

const Grip = () => (
  <Icon name="grip" size={18} weight={3.2} />
);

/** One column of a ListEditor row: the text as typed, and whether it is good enough to save. */
interface Col { key: "a" | "b"; label: string; placeholder: string; className: string; prefix?: string; inputMode?: "decimal" | "url"; ok(v: string): boolean }
interface Line { id: string; a: string; b: string }

/**
 * A reorderable two-column list (the price list, the links): drag the grip, edit in place, delete with the bin. New lines need Add.
 * `onChange` gets every line; the caller decides whether it can be saved.
 */
function ListEditor({ testid, lines, cols, empty, onChange }: { testid: string; lines: Line[]; cols: [Col, Col]; empty: string; onChange(next: Line[]): void }) {
  const [fresh, setFresh] = useState<Line>({ id: "", a: "", b: "" });
  const dr = useDragReorder((from, to) => onChange(moved(lines, from, to)));
  const set = (i: number, patch: Partial<Line>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const canAdd = cols.every((c) => c.ok(fresh[c.key]));
  const input = (c: Col, value: string, onValue: (v: string) => void, label: string, tid: string, bad = false) => (
    <span key={c.key} className={`flex items-center gap-1 ${c.className}`}>
      {c.prefix && <span className="text-muted">{c.prefix}</span>}
      <TextInput className="min-w-0 flex-1" aria-label={label} placeholder={c.placeholder} inputMode={c.inputMode} value={value} aria-invalid={bad || undefined}
        onChange={(e) => onValue(e.target.value)} data-testid={tid} />
    </span>
  );
  return (
    <div className="grid gap-2" data-testid={testid}>
      {lines.length ? (
        <ul className="m-0 grid list-none gap-2 p-0">
          {lines.map((l, i) => (
            <li key={l.id} className="flex flex-wrap items-center gap-2" data-testid={`${testid}-item`} {...dr.row(i)}>
              <span className="flex w-6 shrink-0 cursor-grab select-none justify-center text-muted" {...dr.handle(i)} aria-hidden="true" data-testid={`${testid}-grip`}><Grip /></span>
              {cols.map((c) => input(c, l[c.key], (v) => set(i, { [c.key]: v }), `${c.label} of ${l.a || "item"}`, `${testid}-${c.key}`, !c.ok(l[c.key])))}
              <button type="button" className="icon-btn danger" aria-label={`Delete ${l.a}`} onClick={() => onChange(lines.filter((_, j) => j !== i))} data-testid={`${testid}-delete`}>{Icons.trash}</button>
            </li>
          ))}
        </ul>
      ) : <p className="s" data-testid={`${testid}-empty`}>{empty}</p>}
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (canAdd) { onChange([...lines, { ...fresh, id: newId() }]); setFresh({ id: "", a: "", b: "" }); } }}>
        <span className="w-6 shrink-0" />
        {cols.map((c) => input(c, fresh[c.key], (v) => setFresh({ ...fresh, [c.key]: v }), `New ${c.label.toLowerCase()}`, `${testid}-new-${c.key}`))}
        <button type="submit" className="btn acc" disabled={!canAdd} data-testid={`${testid}-add`}>Add</button>
      </form>
    </div>
  );
}

/** The fan page's QR code with Copy, Download, Print and Copy link. */
function QrTab({ url, name }: { url: string; name: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [note, setNote] = useState("");
  useEffect(() => { if (canvas.current && url) void QRCode.toCanvas(canvas.current, url, { width: 480, margin: 2 }); }, [url]);
  const flash = (t: string) => { setNote(t); window.setTimeout(() => setNote(""), 2500); };
  async function copyImage() {
    const c = canvas.current;
    if (!c) return;
    try {
      const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("no image"))), "image/png"));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      flash("QR code copied. Paste it into your flyer or doc.");
    } catch { flash("This browser can't copy images. Use Download instead."); }
  }
  async function copyLink() {
    try { await navigator.clipboard.writeText(url); flash("Link copied."); } catch { flash("Couldn't copy the link."); }
  }
  function print() {
    const img = canvas.current?.toDataURL("image/png");
    const w = window.open("", "_blank", "width=600,height=800");
    if (!img || !w) return;
    const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
    w.document.write(`<!doctype html><title>${esc(name)}</title><style>body{font-family:system-ui,sans-serif;text-align:center;margin: 48px}img{width:4in;height:4in}h1{font-size:32px;margin:0 0 8px;text-transform:uppercase}p{font-size:20px;margin:8px 0}</style>
<h1>${esc(name)}</h1><p>Scan to join the list &amp; buy merch</p><img src="${img}" alt=""><p style="font-size:14px;color:#555">${esc(url)}</p>
<script>window.onload=()=>{window.print()}</script>`);
    w.document.close();
  }
  return (
    <section className="card" data-testid="merch-qr">
      <p className="s">Scanning it opens the fan page. Put it on the merch table.</p>
      <div className="flex flex-wrap items-start gap-4">
        <canvas ref={canvas} className="aspect-square h-auto! w-[min(100%,18rem)]! rounded-control border border-divider bg-white" aria-label={`QR code for ${url}`} data-testid="merch-qr-canvas" />
        <div className="grid min-w-0 gap-2">
          <a className="link break-all text-sm" href={url} target="_blank" rel="noopener noreferrer" data-testid="merch-fan-url">{url}</a>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn acc" onClick={() => void copyImage()} data-testid="merch-qr-copy">Copy QR code</button>
            <a className="btn ghost" href="#" download="fan-page-qr.png"
              onClick={(e) => { const c = canvas.current; if (c) e.currentTarget.href = c.toDataURL("image/png"); }} data-testid="merch-qr-download">Download</a>
            <button type="button" className="btn ghost" onClick={print} data-testid="merch-qr-print">Print</button>
            <button type="button" className="btn ghost" onClick={() => void copyLink()} data-testid="merch-link-copy">Copy link</button>
          </div>
          {note && <span className="s" role="status" data-testid="merch-qr-note">{note}</span>}
        </div>
      </div>
    </section>
  );
}

/**
 * An uploaded image as a data URL small enough for the artist document: drawn at most 800px wide (then 600, 400, 300) as WebP
 * (PNG where the browser can't make WebP), keeping transparency. Null when the file isn't an image or no size fits.
 */
async function shrinkImage(file: File): Promise<string | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    for (const max of [800, 600, 400, 300]) {
      const scale = Math.min(1, max / img.naturalWidth, max / img.naturalHeight);
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * scale)); c.height = Math.max(1, Math.round(img.naturalHeight * scale));
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      let out = c.toDataURL("image/webp", 0.88);
      if (!out.startsWith("data:image/webp")) out = c.toDataURL("image/png");
      if (out.length <= MAX_LOGO_CHARS) return out;
    }
    return null;
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}

/** Accent swatches offered on the Settings tab, besides any color picked by hand. */
const SWATCHES = ["#5561e8", "#e8590c", "#d6336c", "#2f9e44", "#f0b400", "#111111"];

/** The Fan Page (/fans): Merch prices, Money (tips and show lines), QR code, links and settings of /f/{slug} for admins; Signups (counts) for everyone. */
export function FanPage() {
  const ctx = useArtist();
  const artist = ctx.doc ?? undefined;
  const admin = ctx.role === "admin";
  const tabs = FAN_PAGE_TABS.filter(([, , adminOnly]) => admin || !adminOnly);
  const [tab, setTab] = useTabParam<FanPageTab>(tabs.map(([k]) => k));

  // Everything but the Signups tab is one autosaving edit of the artist.
  const [items, setItems] = useState<Line[]>([]);
  const [links, setLinks] = useState<Line[]>([]);
  const [publicName, setPublicName] = useState("");
  const [style, setStyle] = useState<FanPageStyle>({});
  const [logo, setLogo] = useState<string | null>(null);
  const [hideTips, setHideTips] = useState(false);
  const [logoError, setLogoError] = useState("");
  const [origin, setOrigin] = useState("");
  useEffect(() => { setOrigin(window.location.origin); }, []);
  const resetFrom = (a: Artist) => {
    setItems((a.merchItems ?? []).map((i) => ({ id: i.id, a: i.name, b: priceText(i.priceCents) })));
    setLinks((a.fanLinks ?? []).map((l) => ({ id: l.id, a: l.name, b: l.url })));
    setPublicName(a.publicName ?? ""); setStyle(a.fanPageStyle ?? {}); setLogo(a.logo?.dataUrl ?? null); setHideTips(!!a.hideTips);
  };
  const as = useAutosave({ command: "artists.update", id: admin ? artist?.id ?? "" : "", rev: artist?.rev, scope: "fan-page", title: "Fan Page", onUseTheirs: () => artist && resetFrom(artist) });
  const liveKey = JSON.stringify(artist ? [artist.merchItems, artist.fanLinks, artist.publicName, artist.fanPageStyle, artist.logo?.dataUrl.length, artist.hideTips] : null);
  useEffect(() => { if (artist && !as.isBusy()) resetFrom(artist); }, [liveKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const shows = useCollection<Show>("shows", { where: [["artistId", "==", ctx.artistId]], skip: !admin });
  /** Upcoming shows with their fan page line on (the Fan Page card on each show), soonest first. */
  const zone = useZone();
  const onPage = useMemo(() => {
    const today = dateInZone(zone);
    return (shows.rows ?? []).filter((s) => s.fanPage?.on && s.date >= today && s.status !== "canceled" && s.status !== "dropped").sort((a, b) => a.date.localeCompare(b.date));
  }, [shows.rows, zone]);

  /** The public page as the settings on this screen would make it right now: the real FanPageView, fed this state instead of a fetch. */
  const [previewOpen, setPreviewOpen] = useState(false);
  const preview = useMemo<FanPageData | null>(() => {
    if (!artist) return null;
    const pay = artist.paymentUrl ? paymentAppOf(artist.paymentUrl) : null;
    const venmoOn = pay?.app === "venmo";
    const goodItems = items.flatMap((l) => { const cents = parsePrice(l.b); return l.a.trim() && cents !== null ? [{ id: l.id, name: l.a.trim(), priceCents: cents }] : []; });
    const goodLinks = links.flatMap((l) => { const o = { id: l.id, name: l.a.trim(), url: l.b.trim() }; return FanLink.safeParse(o).success ? [o] : []; });
    const socials = ARTIST_LINKS.flatMap(([key, label]) => {
      const v = artist.links?.[key]?.trim();
      if (!v) return [];
      const ig = key === "instagram" ? normalizeInstagramUrl(v) : null;
      return [{ key, label, url: ig && "url" in ig ? ig.url : withScheme(v) }];
    });
    return {
      artistName: publicName.trim() || artist.name, logo, wording: artist.listWording?.trim() || DEFAULT_LIST_WORDING, current: null,
      merch: artist.features?.merch && venmoOn && goodItems.length ? { venmo: pay.handle, items: goodItems } : null,
      shows: null, tip: venmoOn && !hideTips ? { venmo: pay.handle } : null, links: goodLinks, socials,
      style: { theme: style.theme ?? "auto", accent: style.accent ?? null, look: style.look ?? "classic" },
    };
  }, [artist, items, links, publicName, logo, hideTips, style]);

  if (!artist) return null;
  const venmo = artist.paymentUrl ? paymentAppOf(artist.paymentUrl) : null;
  const fanUrl = origin ? `${origin}/f/${artist.slug}` : "";
  const general = <Link href="/admin/artist" className="link">General</Link>;

  function editItems(next: Line[]) {
    setItems(next);
    const out: MerchItem[] = [];
    for (const l of next) {
      const cents = parsePrice(l.b);
      if (!l.a.trim()) return as.hold("each item needs a name (or delete it)");
      if (cents === null) return as.hold(`the price of ${l.a.trim()} needs to be a dollar amount like 25 or 4.50`);
      out.push({ id: l.id, name: l.a.trim(), priceCents: cents });
    }
    as.patch({ merchItems: out });
  }
  function editLinks(next: Line[]) {
    setLinks(next);
    const out = next.map((l) => ({ id: l.id, name: l.a.trim(), url: l.b.trim() }));
    const bad = out.find((l) => !FanLink.safeParse(l).success);
    if (bad) return as.hold(bad.name ? `the link ${bad.name} needs a full web address (https://...)` : "each link needs a name (or delete it)");
    as.patch({ fanLinks: out });
  }
  async function upload(file: File | undefined) {
    if (!file) return;
    setLogoError("");
    const dataUrl = await shrinkImage(file);
    if (!dataUrl) return setLogoError("Couldn't use that file. Try a PNG or JPEG image.");
    setLogo(dataUrl); as.patch({ logo: { dataUrl } });
  }
  function editStyle(next: FanPageStyle) { setStyle(next); as.patch({ fanPageStyle: next }); }

  const priceCols: [Col, Col] = [
    { key: "a", label: "Name", placeholder: "New item, like T-Shirt", className: "w-64", ok: (v) => !!v.trim() },
    { key: "b", label: "Price", placeholder: "25", prefix: "$", className: "w-28", inputMode: "decimal", ok: (v) => parsePrice(v) !== null },
  ];
  const linkCols: [Col, Col] = [
    { key: "a", label: "Name", placeholder: "Link name, like New single", className: "w-56", ok: (v) => !!v.trim() },
    { key: "b", label: "URL", placeholder: "https://...", className: "w-full max-w-md flex-1", inputMode: "url", ok: (v) => FanLink.shape.url.safeParse(v.trim()).success },
  ];

  return (
    <div className="grid gap-6" data-testid="fan-page" onBlur={() => admin && void as.flush()}>
      <PageHeader title="Fan page" meta="The page fans open from the QR code: signup, merch and links."
        primary={<>
          {admin && tab !== "fans" && <SaveStatus {...as.statusProps} />}
          <button type="button" className="btn ghost fan-preview-toggle" aria-pressed={previewOpen} onClick={() => setPreviewOpen((o) => !o)} data-testid="fan-preview-toggle">{previewOpen ? "Hide preview" : "Preview"}</button>
          <a className="btn ghost" href={`/f/${artist.slug}`} target="_blank" rel="noopener noreferrer" data-testid="fan-page-preview">Preview fan page</a>
        </>} />
      {tabs.length > 1 && <TabBar<FanPageTab> testid="fan-page-tab" label="Fan page" value={tab} onChange={setTab} options={tabs.map(([k, label]) => [k, label])} />}
      <div className="fan-split" data-preview={previewOpen ? "open" : undefined}>
      <div className="fan-main">
      {tab !== "fans" && <ErrorBox error={as.error ?? null} />}

      {tab === "fans" && <FansTab />}

      {tab === "price" && (
        <section className="card" data-testid="merch-price-list">
          <p className="s">Drag to reorder. Fans tap + and − and Venmo opens with the total and what they picked.
            {!artist.features?.merch && <span data-testid="merch-off"> Merch is off, so the fan page hides this list: turn it on in {general}.</span>}
            {!venmo && <span data-testid="merch-no-venmo"> Add your Venmo link (Payment app) in {general} so the list gets a Pay button.</span>}
          </p>
          <ListEditor testid="merch-item" lines={items} cols={priceCols} empty="No items yet." onChange={editItems} />
        </section>
      )}

      {tab === "links" && (
        <section className="card" data-testid="fan-links">
          <p className="s">Buttons under merch on the fan page, in this order. Your Instagram, Spotify, website and other links from {general} always sit at the bottom.</p>
          <ListEditor testid="fan-link" lines={links} cols={linkCols} empty="No links yet." onChange={editLinks} />
        </section>
      )}

      {tab === "money" && (
        <section className="card" data-testid="fan-donation">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={hideTips} onChange={(e) => { setHideTips(e.target.checked); as.patch({ hideTips: e.target.checked || null }); }} data-testid="fan-hide-tips" />Hide Tips</label>
          <p className="s">{hideTips ? "The fan page has no tip button." : "The fan page always has a “Leave a tip” button that opens Venmo with “Tip” as the note."}</p>
          <p className="s">Shows with “Show on Fan Page” checked, from today on. Each one appears on the fan page 1 hour before the show and 3 hours after, with + and − and a Venmo button. Set it up in the Fan Page section of the show&apos;s Promotion tab.</p>
          {!venmo && <p className="s" data-testid="donation-no-venmo">Add your Venmo link (Payment app) in {general}: the fan page needs it to show these.</p>}
          {shows.rows === null ? null : onPage.length ? (
            <ul className="m-0 grid list-none gap-2 p-0">
              {onPage.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2" data-testid="donation-show" data-show-id={s.id}>
                  <span className="grid min-w-0">
                    <Link href={`/shows/${s.id}?tab=promotion`} className="link font-semibold" data-testid="donation-show-link">{s.fanPage?.name?.trim() || publicShowName(s)}</Link>
                    <span className="s">{fmtLong(s.date)} · {s.fanPage?.amountCents ? money(s.fanPage.amountCents) : "No amount yet"} · {FAN_PAGE_BUTTONS[s.fanPage?.button ?? "ticket"]}</span>
                  </span>
                  {s.fanPage?.amountCents
                    ? <a className="btn ghost sm" href={fanPreviewHref(artist.slug, s.id)} target="_blank" rel="noopener noreferrer" data-testid="donation-show-preview">Preview</a>
                    : <span className="s">Add an amount to show it</span>}
                </li>
              ))}
            </ul>
          ) : <p className="s" data-testid="donation-none">No upcoming shows are on the fan page.</p>}
        </section>
      )}

      {tab === "qr" && <QrTab url={fanUrl} name={publicName.trim() || artist.name} />}

      {tab === "settings" && (
        <section className="card" data-testid="merch-style">
          {!artist.features?.fans && <p className="s" data-testid="fans-page-off">The fan page is off, so its link shows “Not found”. Turn on Fans in {general}.</p>}
          <div className="grid gap-1"><span className="lbl">Logo</span>
            <span className="s">Shown instead of the name at the top of the page.</span>
            {logo && <img src={logo} alt="Logo" className="max-h-28 w-fit max-w-full rounded-control border border-divider bg-[var(--surface)] object-contain p-2" data-testid="logo-preview" />}
            <div className="flex flex-wrap gap-2">
              <label className="btn ghost cursor-pointer">{logo ? "Replace logo" : "Upload logo"}
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" className="sr-only" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} data-testid="logo-upload" /></label>
              {logo && <button type="button" className="btn quiet" onClick={() => { setLogo(null); as.patch({ logo: null }); }} data-testid="logo-remove">Remove logo</button>}
            </div>
            {logoError && <span className="err" data-testid="logo-error">{logoError}</span>}
          </div>
          <label className="grid gap-1"><span className="lbl">Name on the page</span>
            <TextInput value={publicName} placeholder={artist.name} onChange={(e) => { setPublicName(e.target.value); as.patch({ publicName: e.target.value.trim() || null }); }} data-testid="merch-public-name" />
            <span className="s">{logo ? "With a logo, this is its alt text." : "Leave blank to use the artist name."}</span>
          </label>
          <div className="grid gap-1"><span className="lbl">Look</span>
            <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Look">
              {([["classic", "Classic", "The name in big letters"], ["stage", "Stage", "Stage lights and a tape label, like the Welcome screens"]] as const).map(([k, label, hint]) => (
                <button key={k} type="button" className="fan-look" data-tile aria-pressed={(style.look ?? "classic") === k} onClick={() => editStyle({ ...style, look: k })} data-testid={`fan-look-${k}`}>
                  <span className={`fan-look-art fan-look-${k}`} aria-hidden />
                  <b>{label}</b><span className="s">{hint}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-1"><span className="lbl">Light or dark</span>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Light or dark">
              {(["auto", "light", "dark"] as const).map((t) => (
                <button key={t} type="button" className="pick" aria-pressed={(style.theme ?? "auto") === t} onClick={() => editStyle({ ...style, theme: t })} data-testid={`merch-theme-${t}`}>
                  {t === "auto" ? "Match the phone" : t === "light" ? "Light" : "Dark"}
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-1"><span className="lbl">Button color</span>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Button color">
              <button type="button" className="pick" aria-pressed={!style.accent} onClick={() => { const { accent: _, ...rest } = style; editStyle(rest); }} data-testid="merch-accent-default">Roadie blue</button>
              {SWATCHES.map((c) => (
                <button key={c} type="button" className="h-9 w-9 rounded-full border-2" style={{ background: c, borderColor: style.accent === c ? "var(--ink)" : "var(--border)" }}
                  aria-label={`Color ${c}`} aria-pressed={style.accent === c} onClick={() => editStyle({ ...style, accent: c })} data-testid="merch-accent-swatch" />
              ))}
              <label className="flex items-center gap-2 text-sm">Other
                <input type="color" value={style.accent ?? "#5561e8"} onChange={(e) => editStyle({ ...style, accent: e.target.value })} data-testid="merch-accent-custom" /></label>
            </div>
          </div>
          <p className="s">Merch and donations are paid on Venmo{venmo ? <> to @{venmo.handle}</> : null}: Roadie doesn&apos;t see or record them yet.</p>
        </section>
      )}
      </div>
      <aside className="fan-preview" aria-label="Fan page preview" data-testid="fan-preview">
        <div className="fan-preview-frame" data-tile data-testid="fan-preview-frame">
          {preview && <FanPageView slug={artist.slug} view={preview} preview />}
        </div>
        <p className="s">Live preview of /f/{artist.slug}. Nothing is sent from here.</p>
      </aside>
      </div>
    </div>
  );
}
