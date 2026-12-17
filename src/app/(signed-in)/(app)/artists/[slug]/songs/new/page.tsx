"use client";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { AdminOnly } from "@/components/Guard";
import { NewRedirect } from "@/components/drafts/RecordDraft";

/** The old "New song" address (Roadie's routes, links): makes the draft song (?status=writing starts it in Writing) and goes to its page. */
export default function NewSong() { return <AdminOnly><Suspense><Go /></Suspense></AdminOnly>; }
function Go() {
  const writing = useSearchParams().get("status") === "writing";
  return <NewRedirect kind="songs" extra={writing ? { writing: true } : undefined} />;
}
