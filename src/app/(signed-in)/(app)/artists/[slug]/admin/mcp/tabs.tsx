"use client";
import { Suspense } from "react";
import { AdminOnly } from "@/components/Guard";
import { PageHeader, TabBar, useTabParam } from "@/components/ui";
import { MetaCard } from "@/components/posts/MetaCard";
import { SocialCard } from "@/components/posts/SocialCard";

type Tab = "users" | "developers";

/**
 * Settings › Integrations: the band's Instagram, Facebook, YouTube and TikTok (for Posts), then connecting Roadie to Claude. Both Claude tabs
 * arrive already rendered on the server; `developers` is only passed when the app runs on localhost. The tab is ?tab=.
 */
export function McpTabs({ users, developers }: { users: React.ReactNode; developers?: React.ReactNode }) {
  return <Suspense fallback={null}><Body users={users} developers={developers} /></Suspense>;
}

function Body({ users, developers }: { users: React.ReactNode; developers?: React.ReactNode }) {
  const [tab, setTab] = useTabParam<Tab>(["users", "developers"]);
  return (
    <AdminOnly>
      <div className="grid gap-6">
        <PageHeader title="Integrations" meta="Post to the band's social media, and connect Roadie to Claude." />
        <MetaCard />
        <SocialCard />
        <div className="grid gap-1">
          <h2 className="font-display text-xl font-extrabold" data-testid="mcp-title">Connect Roadie to Claude</h2>
          <p className="s m-0">Ask Claude about your shows, pitches, songs and dates, and let it do the busywork for you.</p>
        </div>
        {developers ? <TabBar<Tab> testid="mcp-tab" label="Connect Roadie to Claude" value={tab} onChange={setTab} options={[["users", "Users"], ["developers", "Developers"]]} /> : null}
        {developers && tab === "developers" ? developers : users}
      </div>
    </AdminOnly>
  );
}
