"use client";
import { PageHeader } from "@/components/ui";
import { useProfile } from "@/lib/auth";
import { NewSetlist, SetlistsList } from "@/components/music/SetlistsList";

export default function SetlistsPage() {
  const admin = useProfile().role === "admin";
  return (
    <div className="grid gap-6" data-testid="setlists-page">
      <PageHeader title="Setlist templates" center primary={admin ? <NewSetlist /> : undefined} />
      <SetlistsList />
    </div>
  );
}
