"use client";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { AdminOnly } from "@/components/Guard";
import { NewRedirect } from "@/components/drafts/RecordDraft";

/** The old "Create Tour" address: makes the draft tour and goes to its page, carrying ?pitchIds= (the pitches picked on the Pitch List). */
export default function NewTour() { return <AdminOnly><Suspense><Go /></Suspense></AdminOnly>; }
function Go() {
  const ids = useSearchParams().get("pitchIds");
  return <NewRedirect kind="tours" query={ids ? `&pitchIds=${encodeURIComponent(ids)}` : ""} />;
}
