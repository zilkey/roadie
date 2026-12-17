"use client";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { AdminOnly } from "@/components/Guard";
import { NewRedirect } from "@/components/drafts/RecordDraft";

/** The old "New show" address (links, Roadie's routes): makes the draft show (from ?pitch=, if given) and goes to its page. */
export default function Page() { return <AdminOnly><Suspense><Go /></Suspense></AdminOnly>; }
function Go() {
  const pitch = useSearchParams().get("pitch") ?? undefined;
  return <NewRedirect kind="shows" extra={pitch ? { pitchId: pitch } : undefined} />;
}
