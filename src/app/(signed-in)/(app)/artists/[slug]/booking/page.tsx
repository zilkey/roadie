import { redirect } from "next/navigation";
import { artistPath, ROUTES } from "@/lib/routes";

/** Booking opens on Ongoing: the full Pitch List went away (#82 Q1), campaign pages replace it. The query rides along (?menu=1: the phone's list of Booking's pages). */
export default async function Page({ params, searchParams }: PageProps<"/artists/[slug]/booking">) {
  const { slug } = await params;
  const q = new URLSearchParams(Object.entries(await searchParams).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : v === undefined ? [] : [[k, v]]))).toString();
  redirect(`${artistPath(slug, ROUTES.bookingPitches.path)}${q ? `?${q}` : ""}`);
}
