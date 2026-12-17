"use client";
import { AdminOnly } from "@/components/Guard";
import { NewRedirect } from "@/components/drafts/RecordDraft";

/** The old "New release" address: makes the draft release and goes to its page. */
export default function NewRelease() { return <AdminOnly><NewRedirect kind="releases" /></AdminOnly>; }
