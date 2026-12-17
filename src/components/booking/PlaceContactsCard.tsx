"use client";
import { useState } from "react";
import { PlusButton } from "@/components/InlineValue";
import { AddContactDialog } from "@/components/booking/AddContactDialog";
import { DetailCard } from "@/components/booking/DetailCards";
import { useBooking } from "@/components/booking/common";
import { ContactsGrid } from "@/components/booking/ContactsGrid";
import { isActive } from "@/lib/booking";
import { contactPlaceOf } from "@/lib/placeContacts";

/**
 * Who to write to or call about a pitch (Ingrid, 2026-12-14): the Contacts card of the pitch's place, the same people, buttons and plus as
 * on the place's own page. A festival year's contacts are its festival's. On the Pitch tab it sits above Email; `detail` is the card on a
 * festival year's details tab. An unfinished new person waits behind the plus: unlike the place's page, this one doesn't open the dialog itself.
 */
export function PlaceContactsCard({ target, detail = false }: { target: { kind: "venue" | "promoter" | "edition"; id: string }; detail?: boolean }) {
  const b = useBooking();
  const [adding, setAdding] = useState(false);
  const place = contactPlaceOf(b, target);
  if (b.loading || !place) return null;
  const { kind, id, name, contactIds, roles } = place;
  const pitchId = b.pitches.find((p) => p.target.kind === target.kind && p.target.id === target.id && isActive(p.status))?.id;
  const plus = <PlusButton label="Add a contact" testid="contact-add" onClick={() => setAdding(true)} />;
  const body = (
    <>
      <ContactsGrid kind={kind} parentId={id} contactIds={contactIds} contacts={b.contacts} roles={roles} pitchId={pitchId} />
      <AddContactDialog kind={kind} parentId={id} parentName={name} open={adding} onClose={() => setAdding(false)} />
    </>
  );
  if (detail) return <DetailCard wide private title="Contacts" testid="place-contacts" headerExtra={plus}>{body}</DetailCard>;
  return (
    <section className="card" data-span="all" data-testid="place-contacts">
      <div className="card-head"><h2>Contacts</h2>{plus}</div>
      {body}
    </section>
  );
}
