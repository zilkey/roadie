"use client";
import { useMemo } from "react";
import { usePathname } from "next/navigation";
import { useArtist, useHref } from "@/lib/artist";
import { useCollection } from "@/lib/firestore-hooks";
import { roleIn, type User } from "@/schema";
import { SectionLayout, SectionNav } from "@/components/ui/SectionNav";

/**
 * The Money sub-nav (admins only), shaped like Booking's: MONEY (Overview, Projects and the breakdowns), then TAXES with
 * one link per admin (every admin can open every admin's worksheet). Beside the page on desktop; on a phone a list of its
 * own that the Money tab opens (SectionNav). Members get their page alone (My money, New expense).
 */
export function MoneyLayout({ children }: { children: React.ReactNode }) {
  const { role } = useArtist();
  const path = usePathname();
  const full = useHref();
  // A project's page is its spreadsheets: it takes the whole width (its ‹ Projects link goes back).
  const projectPage = path.startsWith(full("/money/projects/"));
  if (role !== "admin" || projectPage) return <>{children}</>;
  return <SectionLayout title="Money" nav={(phone) => <MoneyNav phone={phone} />}>{children}</SectionLayout>;
}

interface Item { key: string; href: string; label: string; exact?: boolean }
const MONEY: Item[] = [
  { key: "overview", href: "/money", label: "Overview", exact: true },
  { key: "projects", href: "/money/projects", label: "Projects" },
  { key: "years", href: "/money/years", label: "By year" },
  { key: "shows", href: "/money/shows", label: "By show" },
  { key: "categories", href: "/money/categories", label: "By category" },
  { key: "people", href: "/money/people", label: "By person" },
];

/** The admins of the current artist, by name: the people whose accounts money goes through. */
export function useAdmins() {
  const { artistId } = useArtist();
  const users = useCollection<User>("users");
  return useMemo(() => (users.rows ?? []).filter((u) => roleIn(u, artistId) === "admin").sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")), [users.rows, artistId]);
}

function MoneyNav({ phone }: { phone: boolean }) {
  const path = usePathname();
  const full = useHref();
  const admins = useAdmins();
  const groups = [
    { head: "Money", items: MONEY },
    { head: "Taxes", items: admins.map((u): Item => ({ key: `taxes-${u.id}`, href: `/money/taxes/${u.id}`, label: u.name ?? "Admin" })) },
  ];
  const on = (i: Item) => i.exact ? path === full(i.href) : path === full(i.href) || path.startsWith(full(i.href) + "/");
  const current = groups.flatMap((g) => g.items).find(on);
  return <SectionNav label="Money" testid="money-nav" itemTestid={(k) => `money-seg-${k}`} groups={groups} current={phone ? undefined : current?.key} phone={phone} />;
}
