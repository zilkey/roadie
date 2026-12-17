"use client";
import { createContext, useContext, useEffect } from "react";
import { Breadcrumbs, usePageLabel, type Crumb } from "./Breadcrumbs";
import { Dropdown } from "./Dropdown";
import { MoreIcon } from "./Button";

/** The phone's top bar listens: a page with its own ⋯ menu takes the bar's ⋯ (the account menu) away, so a phone never shows two. */
export const PageMenuContext = createContext<(on: boolean) => void>(() => undefined);

/**
 * The top of every page, in this order: the breadcrumbs (desktop; the path actually taken, see lib/trail), the title with
 * its status badge, the one primary action and the ⋯ menu on the right, then the meta line (date · place) under it.
 *
 * It also names the page: the phone's top bar shows `label` (or `title`, when that is plain text), and so does the crumb
 * of any page reached from here. `tab` is the page's current tab when it isn't the first, so a page reached from the
 * Setlist tab reads Deep End › Setlist › the song. `parents` are the crumbs for a visit with no trail (a shared link).
 *
 * Danger actions go in `menu`, never beside the primary action.
 */
export function PageHeader({ title, label, status, primary, menu, meta, parents, tab, testid = "page-header", center }: {
  title: React.ReactNode;
  /** The page's name as plain text, when `title` isn't. */
  label?: string;
  status?: React.ReactNode;
  /** The view's single main action (an accent Button or ButtonLink). */
  primary?: React.ReactNode;
  /** Rows for the ⋯ menu (`menu-item` buttons or links), or a ready-made menu element via `menu.element`. */
  menu?: { label: string; testid: string; listTestid?: string; items: React.ReactNode } | { element: React.ReactNode };
  meta?: React.ReactNode;
  parents?: Crumb[];
  tab?: { label: string; href: string };
  testid?: string;
  /** Actions centered on the title (a title-only header) instead of on its bottom line. */
  center?: boolean;
}) {
  const name = label ?? (typeof title === "string" ? title : undefined);
  usePageLabel(name, tab);
  const setPageMenu = useContext(PageMenuContext);
  const hasMenu = !!menu;
  useEffect(() => { if (!hasMenu) return; setPageMenu(true); return () => setPageMenu(false); }, [hasMenu, setPageMenu]);
  const more = menu && ("element" in menu ? menu.element : (
    <Dropdown label={menu.label} testid={menu.testid} listTestid={menu.listTestid} className="icon-btn text-ink" trigger={<MoreIcon />}>{menu.items}</Dropdown>
  ));
  return (
    <header className={`page-head${center ? " center" : ""}${meta ? " has-meta" : ""}`} data-testid={testid}>
      <div className="grid min-w-0 gap-1">
        <Breadcrumbs current={name} parents={parents} />
        <div className="page-titlerow flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="page-title" data-testid="page-title">{title}</h1>
          {status}
        </div>
        {meta && <p className="page-meta" data-testid="page-meta">{meta}</p>}
      </div>
      {(primary || more) && <div className="page-actions">{primary}{more}</div>}
    </header>
  );
}
