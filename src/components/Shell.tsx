"use client";
import Link from "@/lib/artist";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import NextLink from "next/link";
import { useAuth, useProfile } from "@/lib/auth";
import { useArtist, useHref } from "@/lib/artist";
import { ARTISTS_PATH, artistPath } from "@/lib/routes";
import { Roadie } from "@/components/roadie/Roadie";
import { setSectionHidden, setSectionOrder, useHiddenSections } from "@/lib/sections";
import { isSectionId, SECTION_IDS, type SectionId } from "@/schema/sections";
import { I, navFor, type NavItem } from "@/lib/nav";
import { Icon, PathIcon } from "@/components/ui/icons";
import { Dialog } from "@/components/ui";
import { toast } from "@/components/Toasts";
import { previousPath, recordPath } from "@/lib/navHistory";
import { OnboardingFrame, isOnboardingPath } from "@/components/welcome/Onboarding";
import { recordTrail, sectionSnapshot, serverSection, subscribeSection } from "@/lib/trail";
import { useSectionPath, useTrailState } from "@/components/ui/Breadcrumbs";
import { PageMenuContext } from "@/components/ui/PageHeader";
import { menuHref } from "@/components/ui/SectionNav";
import { openRoadie } from "@/components/roadie/ask";
import { useFansBadge, useFansOn } from "@/lib/fans-client";
import { DayOfBanner } from "@/components/DayOfBanner";
import { SiteMessagesBanner } from "@/components/SiteMessagesBanner";
import { ThemeChoice } from "@/components/Theme";

function NavIcon({ d, size = 22 }: { d: string; size?: number }) { return <PathIcon d={d} size={size} />; }

/** The Email list item's count of people not yet with the email provider; nothing at 0. */
function Badge({ n, testid }: { n?: number; testid: string }) {
  return n ? <span className="ml-2 inline-grid min-w-5 place-items-center rounded-full bg-[var(--strong)] px-2 text-xs font-semibold leading-5 text-[var(--on-strong)]" data-testid={testid} aria-label={`${n} not sent yet`}>{n}</span> : null;
}

/** The artist-settings sections (artist-relative), named as in the settings sub-nav. the band setup card, the phone title and `useOn` read this. */
export const ADMIN_LINKS = [
  { href: "/admin/artist", label: "General", testid: "admin-artist" },
  { href: "/admin/lineups", label: "Lineups", testid: "admin-lineups" },
  { href: "/admin/people", label: "People", testid: "admin-people" },
  { href: "/admin/fields", label: "Custom fields", testid: "admin-fields" },
  { href: "/admin/venue-types", label: "Venue types", testid: "admin-venue-types" },
  { href: "/admin/checklists", label: "Checklist templates", testid: "admin-checklists" },
  { href: "/admin/mcp", label: "Integrations", testid: "admin-mcp" },
  { href: "/admin/history", label: "Activity", testid: "admin-history" },
];

const NAV_LINK = "inline-flex h-control shrink-0 items-center whitespace-nowrap rounded-control px-3 text-base no-underline";
const MENU_HEAD = "px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted";
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

export { Dropdown } from "@/components/ui/Dropdown";
import { Dropdown } from "@/components/ui/Dropdown";

/**
 * The avatar menu's rows: your name, your profile, Customize menu, Integrations (admins), Preview as band member
 * (admins; Exit preview while previewing), Theme (Auto / Light / Dark), Sign out. On desktop, band
 * settings and the switcher live in the band menu; the phone bar has no band menu, so `phone` puts Switch band and
 * Artist settings (admins) here instead.
 */
function AccountItems({ name, role, signOut, signoutTestid, switchTo, phone, onEdit }: { name: string; role: string; signOut(): void; signoutTestid: string; switchTo?: string; phone?: boolean; onEdit(): void }) {
  const on = useOn();
  const { realRole, previewAsMember, setPreviewAsMember } = useArtist();
  return (
    <>
      <div className="px-3 py-2" data-testid="whoami"><div className="text-sm font-semibold">{name}</div><div className="s">{role}</div></div>
      {switchTo && <NextLink href={switchTo} role="menuitem" className="menu-item" data-testid="switch-artist-mobile">Switch band</NextLink>}
      {phone && role === "admin" && <Link href={menuHref("/admin/artist")} role="menuitem" data-testid="artist-settings-mobile" className="menu-item">Artist settings</Link>}
      <div className="menu-sep" role="separator" />
      <Link href="/me" role="menuitem" data-testid="side-me" aria-current={on("/me") ? "page" : undefined} className={`menu-item${on("/me") ? " text-accent" : ""}`}>Your profile</Link>
      <button type="button" role="menuitem" className="menu-item" data-testid="account-edit-menu" onClick={onEdit}>Customize menu</button>
      {role === "admin" && <Link href="/admin/mcp" role="menuitem" data-testid="side-admin-mcp" aria-current={on("/admin/mcp") ? "page" : undefined} className={`menu-item${on("/admin/mcp") ? " text-accent" : ""}`}>Integrations</Link>}
      {realRole === "admin" && (
        <button type="button" role="menuitem" className="menu-item" data-testid={phone ? "account-preview-member-mobile" : "account-preview-member"} onClick={() => setPreviewAsMember(!previewAsMember)}>
          {previewAsMember ? "Exit preview" : "Preview as band member"}
        </button>
      )}
      <ThemeChoice testid={phone ? "theme-mobile" : "theme"} />
      <div className="menu-sep" role="separator" />
      <button type="button" role="menuitem" className="menu-item" data-testid={signoutTestid} onClick={signOut}>Sign out</button>
    </>
  );
}
/**
 * Is the browser on this link's page? A link covers its own path and everything under it, except what a more specific
 * link already covers: /booking/templates is its own section, so /booking doesn't light up for it.
 */
const NAV_HREFS = [...navFor("admin", [...SECTION_IDS], { fans: true, sites: true }).map((n) => n.href), ...ADMIN_LINKS.map((l) => l.href), "/me"];
function useOn() {
  const path = useSectionPath();
  const full = useHref();
  // Contacts live under Booking (Places), so they light Booking.
  const section = path === full("/contacts") || path.startsWith(full("/contacts") + "/") ? full("/booking") : path;
  const under = (href: string) => section === full(href) || section.startsWith(full(href) + "/");
  return (href: string) => under(href) && !NAV_HREFS.some((o) => o.length > href.length && under(o));
}

/** The rows of More (desktop) and of the phone's More sheet: main sections that don't fit the bar or are switched off. */
function MoreItems({ items, testidPrefix = "more", href = (n) => n.href }: { items: NavItem[]; testidPrefix?: string; href?(n: NavItem): string }) {
  const on = useOn();
  return (
    <>
      {items.map((n) => (
        <Link key={n.key} href={href(n)} role="menuitem" data-testid={n.key === "fans" && testidPrefix === "more" ? "nav-fans" : `${testidPrefix}-${n.key}`} aria-current={on(n.href) ? "page" : undefined} className={`menu-item${on(n.href) ? " bg-accent-soft text-accent" : ""}`}><NavIcon d={n.icon} size={20} />{n.label}<Badge n={n.badge} testid={n.key === "fans" && testidPrefix === "more" ? "nav-email-badge" : `${testidPrefix}-fans-badge`} /></Link>
      ))}
    </>
  );
}

/** "Customize menu": per section an on/off switch and up/down. Saved per user as it changes. */
function EditMenuDialog({ open, onClose, role, hidden, order, fans, sites }: { open: boolean; onClose(): void; role: string; hidden: SectionId[]; order: SectionId[]; fans: boolean; sites: boolean }) {
  const rows = navFor(role as "admin" | "member", order, { fans, sites }).filter((n) => n.key !== "calendar") as (NavItem & { key: SectionId })[];
  const fail = (what: string, e: unknown) => toast({ key: "menu-edit", text: `Couldn't ${what}: ${e instanceof Error ? e.message : "error"}`, ms: 6000 });
  async function toggle(n: NavItem & { key: SectionId }) {
    try { await setSectionHidden(n.key, !hidden.includes(n.key)); } catch (e) { fail(`change ${n.label}`, e); }
  }
  async function move(i: number, by: -1 | 1) {
    const keys = rows.map((r) => r.key);
    const j = i + by;
    if (j < 0 || j >= keys.length) return;
    [keys[i], keys[j]] = [keys[j]!, keys[i]!];
    // sections this role can't see (Booking for members) keep their slots in the stored order
    let k = 0;
    const next = order.map((s) => (keys.includes(s) ? keys[k++]! : s));
    try { await setSectionOrder(next); } catch (e) { fail("reorder the menu", e); }
  }
  return (
    <Dialog open={open} onClose={onClose} title="Customize menu" testid="menu-dialog">
      <p className="s">Switch sections off to tuck them into More, and move them up or down. Calendar is always first.</p>
      <ul className="grid gap-1" aria-label="Sections">
        {rows.map((n, i) => {
          const off = hidden.includes(n.key);
          return (
            <li key={n.key} className="flex items-center gap-2 rounded-card border border-border px-3" data-testid={`menu-row-${n.key}`}>
              <span className="flex-1 text-sm font-semibold">{n.label}</span>
              <button type="button" className="icon-btn" aria-label={`Move ${n.label} up`} disabled={i === 0} data-testid={`menu-up-${n.key}`} onClick={() => move(i, -1)}><NavIcon d={I.up} size={18} /></button>
              <button type="button" className="icon-btn" aria-label={`Move ${n.label} down`} disabled={i === rows.length - 1} data-testid={`menu-down-${n.key}`} onClick={() => move(i, 1)}><span className="rotate-180"><NavIcon d={I.up} size={18} /></span></button>
              <button type="button" role="switch" aria-checked={!off} aria-label={`Show ${n.label} in my menu`} data-testid={`menu-switch-${n.key}`} onClick={() => toggle(n)}
                className="inline-flex h-control w-14 shrink-0 items-center justify-center"><span className={`flex h-6 w-control items-center rounded-full p-0.5 transition-colors ${off ? "bg-divider" : "bg-[var(--accent)]"}`}>
                  <span className={`h-5 w-5 rounded-full border border-border bg-surface transition-transform ${off ? "" : "translate-x-5"}`} /></span></button>
            </li>
          );
        })}
      </ul>
      <div className="flex justify-end"><button type="button" className="btn" data-testid="menu-done" onClick={onClose}>Done</button></div>
    </Dialog>
  );
}

/** Ask Roadie, in the middle of the phone's tab bar: opens Roadie's sheet over the page (admins only, like Roadie). */
/** The phone tab bar: the active tab is an accent label on a soft pill; every other tab (Ask and More included) is the same muted ink. */
const TAB = "flex min-w-0 flex-col items-center justify-center gap-0.5 text-xs";
const TAB_ON = "font-semibold text-accent!";
const TAB_OFF = "font-medium text-muted!";
const TAB_ICON = "grid h-7 w-12 place-items-center rounded-full";

function AskTab() {
  return (
    <button type="button" data-testid="mtab-roadie" aria-label="Ask Roadie" onClick={() => openRoadie()}
      className={`${TAB} ${TAB_OFF}`}>
      <span className="grid h-7 w-12 place-items-center rounded-full bg-[var(--strong)] text-[var(--on-strong)]">
        <PathIcon d="M4 5h16v11H9l-5 4zM8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01" />
      </span>
      Ask
    </button>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  // The print route is just the sheets, and the Year in Review fills the screen: no nav, no Roadie column.
  const path = usePathname();
  if (path.endsWith("/print") || path.endsWith("/review")) return <>{children}</>;
  // Onboarding (/welcome) has no app chrome: no nav, tab bar or Ask until setup is done; its own header leads out to the app.
  if (isOnboardingPath(path)) return <OnboardingFrame>{children}</OnboardingFrame>;
  return <ShellFrame>{children}</ShellFrame>;
}

function ShellFrame({ children }: { children: React.ReactNode }) {
  const profile = useProfile();
  const { signOut } = useAuth();
  const artist = useArtist();
  const router = useRouter();
  const path = usePathname();
  const full = useHref();
  const rel = (p: string) => { const pre = full("/shows").slice(0, -"/shows".length); return p.startsWith(pre) ? p.slice(pre.length) || "/" : p; };
  // feeds BackLink's "is there anywhere in the app to go back to", and the breadcrumbs' path taken
  useEffect(() => { recordPath(path); recordTrail(path, rel(path)); }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  const { labels } = useTrailState();
  const section = useSyncExternalStore(subscribeSection, sectionSnapshot, serverSection);
  const { hidden, order } = useHiddenSections();
  const on = useOn();
  const fansOn = useFansOn();
  const sitesOn = !!artist.doc?.features?.sites;
  const fansBadge = useFansBadge();
  const all = navFor(profile.role, order, { fans: fansOn, sites: sitesOn }).map((n) => (n.key === "emailList" ? { ...n, badge: fansBadge } : n));
  const away = (n: NavItem) => isSectionId(n.key) && hidden.includes(n.key);
  const shown = all.filter((n) => !away(n));
  const switchedOff = all.filter(away);
  const [editing, setEditing] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [pageMenu, setPageMenu] = useState(false);

  // Desktop: how many of the shown sections fit in the top bar. A hidden copy of the row is measured, so nothing jumps.
  const navBox = useRef<HTMLElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(shown.length);
  const sig = shown.map((n) => n.key + n.label).join("|");
  useLayoutEffect(() => {
    const box = navBox.current, m = measure.current;
    if (!box || !m) return;
    const compute = () => {
      const avail = box.clientWidth;
      if (avail === 0) return; // the phone layout: nothing to fit
      const w = Array.from(m.querySelectorAll<HTMLElement>("[data-m=item]")).map((e) => e.getBoundingClientRect().width);
      const moreW = m.querySelector<HTMLElement>("[data-m=more]")?.getBoundingClientRect().width ?? 0;
      let used = moreW, k = 0;
      for (const x of w) { if (k > 0 && used + 4 + x > avail) break; used += 4 + x; k++; }
      setFit(Math.max(1, k));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(box); ro.observe(m);
    return () => ro.disconnect();
  }, [sig]);
  const inBar = shown.slice(0, fit);
  const overflow = shown.slice(fit);
  const moreDesktop = [...switchedOff, ...overflow];
  // Admins: two sections, Ask Roadie in the middle, a third section, More. Members (no Roadie): four sections and More.
  const admin = profile.role === "admin";
  const nTabs = admin ? 3 : 4;
  const phoneTabs = shown.slice(0, nTabs);
  const morePhone = [...switchedOff, ...shown.slice(nTabs)];
  // Booking and Money (admins) open on their list of pages on a phone, the drill-down SectionNav.
  const phoneHref = (n: NavItem) => (admin && (n.key === "booking" || n.key === "money") ? menuHref(n.href) : n.href);

  const current = all.find((n) => on(n.href));
  const inSection = section?.path === path ? section : null;
  // A section's list is the top of it; its pages (Ongoing, Overview, General too) go back to the list.
  const atRoot = inSection ? !!inSection.menu : all.some((n) => path === full(n.href));
  // The page's own name, never the band's: what the page calls itself, else its section's.
  const title = inSection?.menu ?? labels[path]?.label ?? current?.label ?? ADMIN_LINKS.find((l) => on(l.href))?.label ?? (on("/me") ? "Your profile" : inSection?.section ?? "Roadie");
  // Back: the page before, when there is one in the app; else the section's list, or the page above this one.
  const back = () => {
    if (previousPath()) return router.back();
    if (inSection) return router.push(`${path}?menu=1`);
    router.push(path.split("/").slice(0, -1).join("/") || full("/calendar"));
  };
  const edit = () => { setSheet(false); setEditing(true); };
  const switchTo = profile.artists.length > 1 ? ARTISTS_PATH : undefined;

  const barLink = (n: NavItem, testid?: string) => (
    <Link key={n.key} href={n.href} data-testid={testid} aria-current={on(n.href) ? "page" : undefined}
      className={`${NAV_LINK} ${on(n.href) ? "bg-accent-soft font-semibold text-accent" : "font-semibold text-nav hover:bg-divider"}`}>{n.label}<Badge n={n.badge} testid="nav-email-badge" /></Link>
  );
  const switcher = (
    <>
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-control bg-[var(--strong)] text-xs font-semibold text-[var(--on-strong)]" aria-hidden>{initials(artist.name)}</span>
      <span className="truncate text-base font-semibold" data-testid="current-artist">{artist.name}</span>
      <NavIcon d={I.chevron} size={16} />
    </>
  );
  const switcherClass = "flex h-control min-w-0 max-w-[260px] items-center gap-3 rounded-card px-2 text-ink no-underline";

  return (
    <div className="min-h-dvh tablet:flex" style={{ "--tabbar-h": "calc(3.5rem + env(safe-area-inset-bottom))" } as React.CSSProperties}>
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Today's shows and rehearsals, above both bars (#66) */}
        <DayOfBanner />
        {/* A visitor wrote through the website and this admin hasn't looked yet */}
        <SiteMessagesBanner />
        {/* Desktop top bar */}
        <header className="@container hidden h-[68px] shrink-0 items-center gap-4 border-b border-border bg-surface px-6 tablet:flex" data-testid="topbar">
          {/* Logo, the nav, then the band and you on the right. The logo only when the bar has room to spare (with Roadie's panel open there often isn't) */}
          <NextLink href={ARTISTS_PATH} className="hidden shrink-0 @min-[1040px]:block" data-testid="topbar-logo"><span role="img" aria-label="Roadie" className="wordmark h-[21px] w-[81px]" /></NextLink>
          <nav ref={navBox} className="relative min-w-0 flex-1" aria-label="Main">
            <div className="flex items-center gap-1">
              {inBar.map((n) => barLink(n, n.key === "fans" ? "nav-fans" : `tab-${n.key}`))}
              <Dropdown label="More" testid="more-toggle" left className={`${NAV_LINK} gap-1 ${moreDesktop.some((n) => on(n.href)) ? "bg-accent-soft font-semibold text-accent" : "font-semibold text-nav hover:bg-divider"}`}
                trigger={<>More<NavIcon d={I.chevron} size={16} /></>} listTestid="more-menu">
                <MoreItems items={moreDesktop} />
              </Dropdown>
            </div>
            <div ref={measure} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 flex h-0 w-max items-center gap-1 overflow-hidden">
              {shown.map((n) => <span key={n.key} data-m="item" className={`${NAV_LINK} font-semibold`}>{n.label}</span>)}
              <span data-m="more" className={`${NAV_LINK} gap-1 font-semibold`}>More<NavIcon d={I.chevron} size={16} /></span>
            </div>
          </nav>
          <Dropdown label="Band menu" testid="band-menu" className={switcherClass} trigger={switcher} listTestid="band-menu-list">
            <div className="px-3 py-2"><div className="text-sm font-semibold">{artist.name}</div><div className="s">{profile.role === "admin" ? "You're an admin" : "You're a member"}</div></div>
            {profile.role === "admin" && <Link href="/admin/artist" role="menuitem" data-testid="band-menu-settings" className="menu-item">Artist settings</Link>}
            <div className="menu-sep" role="separator" />
            <div className={MENU_HEAD}>Switch artist</div>
            {profile.artists.map((a) => (
              <NextLink key={a.slug} href={artistPath(a.slug)} role="menuitem" data-testid={`band-menu-artist-${a.slug}`} aria-current={a.slug === artist.slug ? "page" : undefined} className="menu-item">
                <span className="flex-1 truncate">{a.name}</span>{a.slug === artist.slug && <span aria-label="Current artist">✓</span>}
              </NextLink>
            ))}
          </Dropdown>
          <Dropdown label="Account menu" testid="account-menu" className="grid h-control w-control place-items-center rounded-full bg-divider text-base font-semibold text-ink hover:brightness-95"
            trigger={initials(profile.name).slice(0, 1)}>
            <AccountItems name={profile.name} role={profile.role} signOut={signOut} signoutTestid="signout" onEdit={edit} />
          </Dropdown>
        </header>

        {/* Phone top bar */}
        <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border bg-surface px-2 tablet:hidden" data-testid="phonebar">
          {atRoot ? <span className="w-2" /> : <button type="button" className="icon-btn text-ink" aria-label="Back" data-testid="back-button" onClick={back}><NavIcon d={I.back} /></button>}
          <span className="min-w-0 flex-1 truncate text-base font-semibold" data-testid="section-title">{title}</span>
          {!pageMenu && (
            <Dropdown label="More actions" testid="account-menu-mobile" className="icon-btn text-ink" trigger={<NavIcon d={I.more} />}>
              <AccountItems name={profile.name} role={profile.role} signOut={signOut} signoutTestid="signout-mobile" switchTo={switchTo} phone onEdit={edit} />
            </Dropdown>
          )}
        </header>

        <main className={`w-full min-w-0 flex-1 px-4 pb-[calc(var(--tabbar-h)+24px)] pt-4 tablet:px-6 tablet:pb-[200px] tablet:pt-6 desk:px-8 wide:px-12`}><PageMenuContext.Provider value={setPageMenu}>{children}</PageMenuContext.Provider></main>

        <nav className="fixed inset-x-0 bottom-0 z-10 grid h-[var(--tabbar-h)] border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] tablet:hidden"
          style={{ gridTemplateColumns: `repeat(${phoneTabs.length + (admin ? 2 : 1)}, minmax(0, 1fr))` }} data-testid="bottom-tabs">
          {phoneTabs.map((n, i) => (
            <Fragment key={n.key}>
              {admin && i === 2 && <AskTab />}
              <Link href={phoneHref(n)} data-testid={`mtab-${n.key}`} aria-current={on(n.href) ? "page" : undefined}
                className={`${TAB} no-underline ${on(n.href) ? TAB_ON : TAB_OFF}`}>
                <span className={`relative ${TAB_ICON} ${on(n.href) ? "bg-accent-soft" : ""}`}><NavIcon d={n.icon} />{n.badge ? <span className="absolute -right-0.5 -top-1 grid min-w-4 place-items-center rounded-full bg-[var(--strong)] px-1 text-xs font-semibold leading-4 text-[var(--on-strong)]" data-testid="mtab-email-badge">{n.badge}</span> : null}</span><span className="max-w-full truncate px-0.5">{n.label}</span>
              </Link>
            </Fragment>
          ))}
          {admin && phoneTabs.length < 3 && <AskTab />}
          <button type="button" data-testid="mtab-more" aria-expanded={sheet} aria-current={morePhone.some((n) => on(n.href)) ? "page" : undefined} onClick={() => setSheet(!sheet)}
            className={`${TAB} ${morePhone.some((n) => on(n.href)) ? TAB_ON : TAB_OFF}`}>
            <span className={`${TAB_ICON} ${morePhone.some((n) => on(n.href)) ? "bg-accent-soft" : sheet ? "bg-divider" : ""}`}><NavIcon d={I.more} /></span>More
          </button>
        </nav>
        {sheet && (
          <>
            <div className="fixed inset-x-0 top-0 bottom-[var(--tabbar-h)] z-10 tablet:hidden" onClick={() => setSheet(false)} aria-hidden />
            <div className="fixed inset-x-2 bottom-[calc(var(--tabbar-h)+8px)] z-20 grid gap-0.5 rounded-card border border-border bg-surface p-2 shadow-overlay tablet:hidden" role="menu" aria-label="More" data-testid="more-sheet" onClick={() => setSheet(false)}>
              <MoreItems items={morePhone} testidPrefix="msheet" href={phoneHref} />
              {/* A page with its own ⋯ menu hides the top bar's account one: its essentials stay reachable here */}
              {pageMenu && (
                <>
                  <div className="menu-sep" role="separator" />
                  {admin && <Link href={menuHref("/admin/artist")} role="menuitem" data-testid="msheet-artist-settings" className="menu-item">Artist settings</Link>}
                  {switchTo && <NextLink href={switchTo} role="menuitem" data-testid="msheet-switch-artist" className="menu-item">Switch artist</NextLink>}
                  <Link href="/me" role="menuitem" data-testid="msheet-me" className="menu-item">Your profile</Link>
                  <button type="button" role="menuitem" className="menu-item" data-testid="msheet-signout" onClick={signOut}>Sign out</button>
                </>
              )}
            </div>
          </>
        )}
      </div>
      {/* Roadie: a column on the right on desktop, a pill + sheet on a phone */}
      {profile.role === "admin" && <Roadie sites={sitesOn} />}
      <EditMenuDialog open={editing} onClose={() => setEditing(false)} role={profile.role} hidden={hidden} order={order} fans={fansOn} sites={sitesOn} />
    </div>
  );
}
