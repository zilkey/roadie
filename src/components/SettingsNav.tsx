"use client";
import { usePathname } from "next/navigation";
import { useArtist, useHref } from "@/lib/artist";
import { SectionLayout, SectionNav } from "@/components/ui/SectionNav";
import { useCollection } from "@/lib/firestore-hooks";
import type { Musician } from "@/schema";
import { usePlatformAdmin } from "@/lib/sharedEdit";

const GROUPS = [
  { head: "Artist settings", items: [{ key: "general", href: "/admin/artist", label: "General" }, { key: "lineups", href: "/admin/lineups", label: "Lineups" }, { key: "people", href: "/admin/people", label: "People" }, { key: "fields", href: "/admin/fields", label: "Custom fields" }, { key: "venue-types", href: "/admin/venue-types", label: "Venue types" }, { key: "checklists", href: "/admin/checklists", label: "Checklist templates" }, { key: "money", href: "/admin/money", label: "Money" }] },
  { head: "Admin", items: [{ key: "google", href: "/admin/google", label: "Google" }, { key: "integrations", href: "/admin/mcp", label: "Integrations" }, { key: "activity", href: "/admin/history", label: "Activity" }] },
] as const;

/** The artist-settings sub-nav: General, Lineups, People, Custom fields, Venue types, Checklist templates, Money under ARTIST SETTINGS; Google, Integrations, Activity (and Platform, for Roadie's platform admins) under ADMIN. Counts show once loaded. Beside the page on desktop, a drill-down list on a phone. */
export function SettingsNav({ phone }: { phone?: boolean }) {
  const path = usePathname();
  const full = useHref();
  const { doc } = useArtist();
  const musicians = useCollection<Musician>("musicians");
  const platformAdmin = usePlatformAdmin();
  const counts: Record<string, number | undefined> = {
    lineups: doc?.configurations.length,
    people: musicians.rows?.filter((m) => m.active).length,
    fields: doc ? (doc.showFields?.length ?? 0) + (doc.songFields?.length ?? 0) : undefined,
  };
  const on = (href: string) => path === full(href) || path.startsWith(full(href) + "/");
  const groups = GROUPS.map((g) => ({ head: g.head, items: [...g.items, ...(g.head === "Admin" && platformAdmin ? [{ key: "platform", href: "/admin/platform", label: "Platform" }] : [])].map((i) => ({ ...i, count: counts[i.key] })) }));
  const current = groups.flatMap((g) => g.items).find((i) => on(i.href));
  return <SectionNav label="Artist settings" testid="settings-nav" itemTestid={(k) => `settings-nav-${k}`} groups={groups} current={phone ? undefined : current?.key} phone={phone} />;
}

/** Every /admin/* page: the settings nav beside it on desktop; on a phone, the page alone (its back arrow leads to the list). */
export function SettingsLayout({ children }: { children: React.ReactNode }) {
  return <SectionLayout title="Settings" nav={(phone) => <SettingsNav phone={phone} />}>{children}</SectionLayout>;
}
