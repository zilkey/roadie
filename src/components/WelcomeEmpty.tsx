"use client";
import type { ReactNode } from "react";
import { SECTION_LABEL, type SectionId } from "@/schema/sections";
import { useHideSection } from "@/lib/sections";
import { StageArt } from "@/components/ui/EmptyState";
import { usePageLabel } from "@/components/ui/Breadcrumbs";

/** The stage (two lights on an empty spot, a road case in the wings): the brand's moment on an empty section. `variant` is kept for old callers. */
export function WelcomeArt(_: { variant?: 0 | 1 | 2 }) {
  return <div data-testid="welcome-art"><StageArt /></div>;
}

/**
 * What a section shows when it has no data at all: it replaces ALL the page's normal UI (search, chips, tabs, lists, add buttons).
 * `actions` are the page's primary create buttons; `children` render below the card (e.g. the open "new X" form).
 *   if (!loading && nothingAtAll) return <WelcomeEmpty section="booking" title="Welcome to Booking!" body="..." actions={<button className="btn acc">+ New venue</button>}>{form}</WelcomeEmpty>;
 */
export function WelcomeEmpty({ section, title, body, actions, children, variant, hideable = true }: {
  section: SectionId; title: string; body: ReactNode; actions?: ReactNode; children?: ReactNode; variant?: 0 | 1 | 2; hideable?: boolean;
}) {
  const hide = useHideSection(section);
  const name = SECTION_LABEL[section];
  usePageLabel(name);
  return (
    <div className="grid gap-6" data-testid={`welcome-${section}`}>
      <div className="empty-state gap-4 px-6 pt-8 pb-16">
        <WelcomeArt variant={variant} />
        <h1 className="page-title" data-testid="page-title">{title}</h1>
        <p className="max-w-md text-muted">{body}</p>
        {actions && <div className="flex flex-wrap justify-center gap-2">{actions}</div>}
        {hideable && (
          <div className="grid justify-items-center gap-2 pt-2">
            <button type="button" className="btn ghost" data-testid={`hide-${section}`} disabled={hide.busy} onClick={hide.run}>I don&apos;t need to manage {name.toLowerCase()} right now</button>
            <span className="s max-w-xs">I&apos;ll hide {name} for you — you can always get it back by asking Roadie or from the More menu.</span>
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
