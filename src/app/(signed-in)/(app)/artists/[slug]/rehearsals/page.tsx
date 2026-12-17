"use client";
import { PageHeader } from "@/components/ui";
import { useProfile } from "@/lib/auth";
import { DraftsStrip, NewRecordButton } from "@/components/drafts/RecordDraft";
import { RehearsalsList } from "@/components/music/RehearsalsList";

export default function RehearsalsPage() {
  const admin = useProfile().role === "admin";
  return (
    <div className="grid gap-6" data-testid="rehearsals-page">
      <PageHeader title="Rehearsals" center
        primary={admin ? <NewRecordButton kind="rehearsals" testid="log-rehearsal" /> : undefined} />
      {admin && <DraftsStrip kind="rehearsals" />}
      <RehearsalsList />
    </div>
  );
}
