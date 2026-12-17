"use client";
import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { useArtistRouter } from "@/lib/artist";

/** The old Photos address: Photos is now a tab of Social media (/posts?tab=photos). Other parameters (?draft=) come along. */
export default function PhotosRedirect() { return <Suspense><Go /></Suspense>; }

function Go() {
  const router = useArtistRouter();
  const sp = useSearchParams();
  useEffect(() => {
    const q = new URLSearchParams(sp.toString());
    q.set("tab", "photos");
    router.replace(`/posts?${q.toString()}`);
  }, [router, sp]);
  return null;
}
