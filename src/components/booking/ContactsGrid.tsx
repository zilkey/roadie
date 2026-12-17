"use client";
import { useMemo, useState } from "react";
import Link from "@/lib/artist";
import type { Row } from "@/lib/firestore-hooks";
import type { Contact } from "@/schema";
import { CONTACT_ROLES, ROLE_LABEL, fmtPhone, rolesOf, type NoteFields } from "@/lib/venues";
import { ErrorBox, Icon, IconButton, ListView, PickChip, useCommand, useUndo, type ListColumn } from "@/components/ui";
import { CopyButton, hrefFor } from "@/components/booking/common";

type C = Row<Contact>;
const NOUN = { venues: "venue", promoters: "promoter", festivals: "festival", acts: "act" } as const;
const split = (v: string) => v.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);

/**
 * THE contacts list: every place that lists people (a pitch's Contacts card, the Venue details tab, a promoter, a festival, an act, the
 * show's day-of people) shows this, so they look and work the same. The kit's grid without Group by or the Columns menu: click a cell
 * to change it (name, role, email, phone: each saves through contacts.update with Undo), the arrows move, headers sort. Next to the
 * email sit a mail icon (starts an email) and a copy icon; next to the phone, a call icon and a copy icon. The trash icon at the far
 * right takes the person off this record (Undo; they stay in Contacts). On a venue small Booking and Day-of chips toggle in place.
 * The card's plus adds a person (AddContactDialog). A phone gets compact cards with the same icons.
 */
export function ContactsGrid({ kind, parentId, contactIds, contacts, roles, canEdit = true, pitchId, emptyText = "No one yet." }: {
  kind: "venues" | "promoters" | "festivals" | "acts"; parentId: string; contactIds: string[]; contacts: Row<Contact>[];
  roles?: Pick<NoteFields, "bookingContactIds" | "dayOfContactIds">; canEdit?: boolean;
  /** The active pitch for this place, if any: Email then logs the mail on it. */
  pitchId?: string;
  /** What the empty list says (the same compact in-card box everywhere). */
  emptyText?: string;
}) {
  const { call, error, busy } = useCommand();
  const undo = useUndo();
  const noun = NOUN[kind];
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  const text: Record<string, (c: C) => string> = {
    name: (c) => c.name, title: (c) => c.title ?? "", emails: (c) => c.emails.join(", "), phones: (c) => c.phones.join(", "),
    roles: (c) => (roles ? rolesOf(roles, c.id).map((r) => ROLE_LABEL[r]).join(", ") : ""),
  };
  const rows = useMemo(() => {
    const mine = contactIds.map((id) => contacts.find((c) => c.id === id)).filter((c): c is C => !!c);
    if (!sort) return mine;
    const get = text[sort.key];
    return [...mine].sort((a, b) => get(a).localeCompare(get(b), undefined, { sensitivity: "base", numeric: true }) * (sort.dir === "asc" ? 1 : -1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactIds, contacts, sort, roles]);
  const sorter = (key: string) => ({ dir: sort?.key === key ? sort.dir : null, onSort: () => setSort(sort?.key !== key ? { key, dir: "asc" } : sort.dir === "asc" ? { key, dir: "desc" } : null), testid: `sort-${key}` });

  const emailHref = (c: C) => `/booking/email/new?target=${kind.slice(0, -1)}:${parentId}&to=${c.id}${pitchId ? `&pitch=${pitchId}` : ""}`;
  const edit = (read: (c: C) => string, patch: (v: string) => Record<string, unknown>, clearable = true): ListColumn<C>["edit"] => canEdit ? {
    kind: "text", clearable, value: read,
    save: (c, v) => (v.trim() === read(c) || (!clearable && !v.trim()) ? null : { cmd: "contacts.update", input: { id: c.id, patch: patch(v) } }),
  } : undefined;
  const roleChips = (c: C) => {
    const has = roles ? rolesOf(roles, c.id) : [];
    return canEdit
      ? <span className="contact-roles flex gap-1" role="group" aria-label={`${c.name}'s roles`}>
          {CONTACT_ROLES.map((r) => (
            <PickChip key={r} on={has.includes(r)} testid={`contact-role-${r}`}
              onToggle={() => { if (!busy) void call("contacts.setRoles", { contactId: c.id, venueId: parentId, roles: has.includes(r) ? has.filter((x) => x !== r) : [...has, r] }); }}>{ROLE_LABEL[r]}</PickChip>
          ))}
        </span>
      : <span className="flex gap-2">{has.map((r) => <span key={r} className="chip a" data-testid={`contact-role-${r}`}>{ROLE_LABEL[r]}</span>)}</span>;
  };
  const icon = (name: "mail" | "phone" | "trash", size = 16) => <Icon name={name} size={size} />;
  const mailIcons = (c: C) => c.emails[0] ? (
    <span className="cg-icons">
      <Link href={emailHref(c)} className="icon-btn sm" aria-label={`Email ${c.name}`} title={`Email ${c.name}`} data-testid={`contact-email-${c.name}`}>{icon("mail")}</Link>
      <CopyButton icon text={c.emails[0]} label={`Copy ${c.name}'s email`} testid="copy-email" />
    </span>
  ) : null;
  const phoneIcons = (c: C) => c.phones[0] ? (
    <span className="cg-icons">
      <a href={`tel:${c.phones[0]}`} className="icon-btn sm" aria-label={`Call ${c.name}`} title={`Call ${c.name}`} data-testid={`contact-call-${c.name}`}>{icon("phone")}</a>
      <CopyButton icon text={c.phones[0]} label={`Copy ${c.name}'s phone`} testid="copy-phone" />
    </span>
  ) : null;
  const trash = (c: C) => canEdit ? (
    <IconButton label={`Remove ${c.name} from this ${noun}`} className="sm danger" disabled={undo.busy || busy} testid={`contact-remove-${c.name}`}
      onClick={() => void undo.run("contacts.detach", { contactId: c.id, kind, id: parentId }, { done: `${c.name} taken off this ${noun}` })}>{icon("trash")}</IconButton>
  ) : null;
  const columns: ListColumn<C>[] = [
    { key: "name", header: "Name", priority: "title", width: 120, text: text.name, sort: sorter("name"),
      cell: (c) => <Link href={hrefFor("contact", c.id)} className="font-semibold text-[var(--accent-text)] hover:underline" data-testid={`contact-link-${c.name}`}>{c.name}</Link>,
      edit: edit((c) => c.name, (v) => ({ name: v.trim() }), false) },
    { key: "title", header: "Role", priority: 1, width: 96, text: text.title, sort: sorter("title"), cell: (c) => c.title || <span className="dash">—</span>,
      edit: edit((c) => c.title ?? "", (v) => ({ title: v.trim() || null })) },
    { key: "emails", header: "Email", priority: 2, width: 210, text: text.emails, sort: sorter("emails"),
      cell: (c) => c.emails.length ? <span className="cg-cell"><span className="cg-text" title={c.emails.join(", ")}>{c.emails.join(", ")}</span>{mailIcons(c)}</span> : <span className="dash">—</span>,
      gridCell: (c) => <span className="cg-cell"><span className="cg-text" title={c.emails.join(", ")}>{c.emails.join(", ")}</span>{mailIcons(c)}</span>,
      edit: edit((c) => c.emails.join(", "), (v) => ({ emails: split(v) })) },
    { key: "phones", header: "Phone", priority: "detail", width: 140, text: text.phones, sort: sorter("phones"),
      cell: (c) => c.phones.length ? <span className="cg-cell"><span className="cg-text">{c.phones.map(fmtPhone).join(", ")}</span>{phoneIcons(c)}</span> : <span className="dash">—</span>,
      gridCell: (c) => <span className="cg-cell"><span className="cg-text">{c.phones.map(fmtPhone).join(", ")}</span>{phoneIcons(c)}</span>,
      edit: edit((c) => c.phones.join(", "), (v) => ({ phones: split(v) })) },
    ...(roles ? [{ key: "roles", header: "Roles", priority: "detail", width: 150, text: text.roles, sort: sorter("roles"), cell: roleChips } satisfies ListColumn<C>] : []),
    ...(canEdit ? [{ key: "act", header: "", label: "Remove", priority: "detail", hideInCard: true, fixed: true, last: true, width: 36, cell: trash } satisfies ListColumn<C>] : []),
  ];
  return (
    <div className="contact-grid grid gap-2" data-testid="contacts-panel">
      <ErrorBox error={undo.error} />
      <ErrorBox error={error} />
      <ListView<C> pageKey="place-contacts" tools={false} fixedView="grid" label="Contacts" rows={rows} columns={columns} rowKey={(c) => c.id} rowTestid={(c) => `contact-${c.name}`} rowName={(c) => c.name}
        empty={<div className="empty" data-testid="contacts-empty">{emptyText}</div>}
        card={(c) => (
          <div className="grid gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2"><Link href={hrefFor("contact", c.id)} className="font-semibold text-[var(--accent-text)]">{c.name}</Link>{c.title && <span className="s">{c.title}</span>}</span>
              {trash(c)}
            </div>
            {c.emails.length > 0 && <span className="cg-cell"><span className="cg-text" title={c.emails.join(", ")}>{c.emails.join(", ")}</span>{mailIcons(c)}</span>}
            {c.phones.length > 0 && <span className="cg-cell"><span className="cg-text">{c.phones.map(fmtPhone).join(", ")}</span>{phoneIcons(c)}</span>}
            {roles && roleChips(c)}
          </div>
        )} />
    </div>
  );
}
