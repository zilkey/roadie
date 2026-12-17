"use client";
import { Suspense, useEffect, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Link } from "@/lib/artist";
import { setSectionMenu } from "@/lib/trail";
import { Icon } from "./icons";

export interface SectionItem {
  key: string; href: string; label: React.ReactNode;
  /** Drawn indented under the item before it, with tree lines (desktop). */
  kid?: boolean;
  /** A small count at the end of the row. */
  count?: number;
}
export interface SectionGroup { head: string; items: SectionItem[] }

/** The width where the side nav appears and the phone layout ends. */
export const DESKTOP = "(min-width: 720px)";
export function useDesktop() {
  return useSyncExternalStore(
    (cb) => { const m = window.matchMedia(DESKTOP); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
    () => window.matchMedia(DESKTOP).matches,
    () => true,
  );
}

/** A section's own pages on a phone: `?menu=1` on any of its pages shows the list of them instead (see SectionLayout). */
export const MENU_PARAM = "menu";
export const menuHref = (href: string) => `${href}${href.includes("?") ? "&" : "?"}${MENU_PARAM}=1`;

/**
 * The pages of a section (Booking, Money, Settings), in groups. On desktop it is a list beside the page. On a phone it is
 * a page of its own, a list you drill into like iOS Settings (SectionLayout shows it), never a strip above the page.
 * `testid(key)` names each row, so desktop and phone share test ids.
 */
export function SectionNav({ label, groups, current, testid, itemTestid, href = (i) => i.href, phone }: {
  label: string; groups: SectionGroup[]; current?: string; testid: string; itemTestid(key: string): string;
  /** The link for an item (Booking carries its search along). */
  href?(i: SectionItem): string;
  /** The phone's drill-down list instead of the side list. */
  phone?: boolean;
}) {
  if (phone) {
    return (
      <nav aria-label={label} data-testid={testid} className="section-menu">
        {groups.filter((g) => g.items.length).map((g) => (
          <div key={g.head} className="grid gap-1">
            <div className="section-menu-head">{g.head}</div>
            <div className="section-menu-group">
              {g.items.map((i) => (
                <Link key={i.key} href={href(i)} data-testid={itemTestid(i.key)} aria-current={i.key === current ? "page" : undefined}
                  className={`section-menu-row${i.kid ? " kid" : ""}`}>
                  <span className="min-w-0 flex-1 truncate">{i.label}</span>
                  {i.count !== undefined && <span className="s">{i.count}</span>}
                  <Icon name="chevronRight" size={18} className="text-muted" />
                </Link>
              ))}
            </div>
          </div>
        ))}
      </nav>
    );
  }
  return (
    <nav aria-label={label} data-testid={testid} className="section-nav">
      {groups.filter((g) => g.items.length).map((g) => (
        <div key={g.head}>
          <div className="section-nav-head">{g.head}</div>
          {g.items.map((i, k) => (
            <Link key={i.key} href={href(i)} data-testid={itemTestid(i.key)} aria-current={i.key === current ? "page" : undefined}
              data-last={i.kid && !g.items[k + 1]?.kid ? "1" : undefined}
              className={`menu-item${i.kid ? " nav-kid" : ""}${i.key === current ? " bg-accent-soft text-accent" : ""}`}>
              {i.label}{i.count !== undefined && <span className="s ml-auto">{i.count}</span>}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

/**
 * A section's frame. Desktop: the nav on the left, the page beside it. Phone: just the page, and the top bar's back arrow
 * leads to the section's list; with `?menu=1` (the tab bar's Booking and Money, the menu's Settings) the list itself,
 * titled `title`.
 */
export function SectionLayout({ title, nav, children }: { title: string; nav(phone: boolean): React.ReactNode; children: React.ReactNode }) {
  // Only the two slots that read ?menu= sit in Suspense: the page itself never does, so a navigation that suspends them
  // can't remount it (and lose an open modal or a half-typed form).
  return (
    <div className="section-frame">
      <div className="hidden tablet:sticky tablet:top-6 tablet:block tablet:w-48 tablet:shrink-0 desk:w-56">
        <Suspense fallback={nav(false)}><DesktopNav nav={nav} /></Suspense>
      </div>
      <div className="min-w-0 tablet:flex-1">
        <Suspense fallback={null}><PhoneMenu title={title} nav={nav} /></Suspense>
        {/* Hidden on a phone while the section's list is up (globals.css: .section-frame:has(.section-menu-page)). */}
        <div className="section-body">{children}</div>
      </div>
    </div>
  );
}

const useMenu = () => useSearchParams().get(MENU_PARAM) === "1";

/** The side list on desktop; left out while the phone list is up, so the two never share test ids. */
function DesktopNav({ nav }: { nav(phone: boolean): React.ReactNode }) {
  return useMenu() ? null : <>{nav(false)}</>;
}

/** The section's own list page on a phone (?menu=1). On desktop `menu` changes nothing. */
function PhoneMenu({ title, nav }: { title: string; nav(phone: boolean): React.ReactNode }) {
  const menu = useMenu();
  const path = usePathname();
  // Tell Shell: on a phone the top bar is titled for the section while its list is up, and a page's back arrow leads here.
  useEffect(() => { setSectionMenu(path, menu ? title : null, title); return () => setSectionMenu(path, null, null); }, [path, menu, title]);
  return menu ? <div className="section-menu-page grid gap-4 tablet:hidden" data-testid="section-menu-page">{nav(true)}</div> : null;
}
