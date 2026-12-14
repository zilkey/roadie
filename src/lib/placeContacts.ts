import { privateOf, type NoteFields } from "@/lib/venues";

type Target = { kind: "venue" | "promoter" | "edition"; id: string };
type Named = { id: string; name: string; contactIds?: string[] };
type Lists = { venues: Named[]; promoters: Named[]; festivals: Named[]; editions: { id: string; festivalId: string }[] };
export type ContactPlace = { kind: "venues" | "promoters" | "festivals"; id: string; name: string; contactIds: string[]; roles?: NoteFields };

/** Whose contacts a pitch shows: its venue's (with their roles there), its promoter's, or for a festival year the festival's. Undefined when the place isn't in the band's lists. */
export function contactPlaceOf(b: Lists, target: Target): ContactPlace | undefined {
  if (target.kind === "venue") {
    const v = b.venues.find((x) => x.id === target.id);
    if (!v) return undefined;
    const roles = privateOf(v);
    return { kind: "venues", id: v.id, name: v.name, contactIds: roles.contactIds, roles };
  }
  const kind = target.kind === "promoter" ? "promoters" : "festivals";
  const id = target.kind === "promoter" ? target.id : b.editions.find((e) => e.id === target.id)?.festivalId;
  const d = b[kind].find((x) => x.id === id);
  return d && { kind, id: d.id, name: d.name, contactIds: d.contactIds ?? [] };
}
