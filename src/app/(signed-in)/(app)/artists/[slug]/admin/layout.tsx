"use client";
import { AdminOnly } from "@/components/Guard";
import { SettingsLayout } from "@/components/SettingsNav";

/** Every /admin/* page sits in the artist-settings frame: the settings nav beside the page on desktop, a drill-down list on a phone. Each page carries its own title. */
export default function AdminLayout({ children }: LayoutProps<"/artists/[slug]/admin">) {
  return <AdminOnly><SettingsLayout>{children}</SettingsLayout></AdminOnly>;
}
