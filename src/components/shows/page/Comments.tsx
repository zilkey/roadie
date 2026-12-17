"use client";
import { useState } from "react";
import { useCollection } from "@/lib/firestore-hooks";
import { useProfile } from "@/lib/auth";
import { useCommand, useUndo, ErrorBox, Segmented } from "@/components/ui";
import { fmtLong } from "@/lib/shows";
import { dateInZone } from "@/lib/timezone";
import type { Comment } from "@/schema/pitches";
import { useBand, type ShowRow } from "../common";
import { AutoGrowTextarea, ShowCard, initials } from "./kit";
import { useZone } from "@/lib/artist";

type Stamp = { toDate(): Date; toMillis(): number };
const ms = (t: unknown) => (t as Stamp | undefined)?.toMillis?.() ?? 0;
const dayOf = (t: unknown, zone: string) => { const d = (t as Stamp | undefined)?.toDate?.(); return d ? fmtLong(dateInZone(zone, d)) : ""; };

/** Comments: always at the bottom of every tab. Admins read all; members read only the ones for the band. */
export function Comments({ show, admin }: { show: ShowRow; admin: boolean }) {
  const zone = useZone();
  const { uid } = useProfile();
  const { musicians } = useBand();
  const rows = useCollection<Comment>(`shows/${show.id}/comments`, { where: admin ? [] : [["audience", "==", "band"]] }).rows;
  const comments = (rows ?? []).slice().sort((a, b) => ms(a.createdAt) - ms(b.createdAt));
  const nameOf = (authorId: string) => musicians.find((m) => m.userId === authorId)?.name ?? "Someone";

  const post = useCommand();
  const [draft, setDraft] = useState("");
  const [audience, setAudience] = useState<Audience>("admins");
  const [editing, setEditing] = useState<string | null>(null);

  async function send() {
    const body = draft.trim();
    if (!body) return;
    if (await post.call("shows.comment", { id: show.id, body, ...(admin ? { audience } : {}) })) { setDraft(""); setAudience("admins"); }
  }

  return (
    <ShowCard title="Comments" testid="comments" aside={<span className="s" data-testid="comments-count">{comments.length}</span>}>
      {comments.map((c) => c.id === editing
        ? <EditRow key={c.id} showId={show.id} c={c} name={nameOf(c.authorId)} admin={admin} onDone={() => setEditing(null)} />
        : (
          <div key={c.id} className="flex gap-3" data-testid="comment" data-id={c.id}>
            <span className="avatar" aria-hidden>{initials(nameOf(c.authorId))}</span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="s"><b>{nameOf(c.authorId)}</b> · {dayOf(c.createdAt, zone)}{!c.audience && <> · <span data-testid="comment-from-pitch">From the pitch</span></>}{admin && c.audience !== "band" && <> · <span data-testid="comment-private">Private</span></>}{c.edited && <> · <span data-testid="comment-edited">edited</span></>}</span>
              <span className="whitespace-pre-line break-words" data-testid="comment-body">{c.body}</span>
              {(c.authorId === uid || admin) && <div><button type="button" className="card-edit" style={{ padding: 0 }} onClick={() => setEditing(c.id)} data-testid="comment-edit">Edit</button></div>}
            </div>
          </div>
        ))}
      <div className="flex flex-col gap-2">
        <label htmlFor={`comment-new-${show.id}`} className="sr-only">Add a comment</label>
        <AutoGrowTextarea id={`comment-new-${show.id}`} placeholder="Write a comment…" value={draft} onChange={setDraft} data-testid="comment-input" />
        <ErrorBox error={post.error} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          {admin ? <AudienceSeg value={audience} onChange={setAudience} testid="comment-audience" /> : <span />}
          <button type="button" className="btn acc" disabled={!draft.trim() || post.busy} onClick={() => void send()} data-testid="comment-post">Post</button>
        </div>
      </div>
    </ShowCard>
  );
}

type Audience = "admins" | "band";

/** Who reads an admin's comment: Private (admins only, the default) or the whole band. */
function AudienceSeg({ value, onChange, testid }: { value: Audience; onChange(a: Audience): void; testid: string }) {
  return <Segmented label="Who can see it" value={value} onChange={onChange} testid={testid}
    options={[{ value: "admins", label: "Private", testid: `${testid}-private` }, { value: "band", label: "All band members", testid: `${testid}-band` }]} />;
}

function EditRow({ showId, c, name, admin, onDone }: { showId: string; c: Comment & { id: string }; name: string; admin: boolean; onDone(): void }) {
  const zone = useZone();
  const cmd = useCommand();
  const undo = useUndo();
  const [body, setBody] = useState(c.body);
  // Carried over from the pitch (no audience) reads as Private.
  const [audience, setAudience] = useState<Audience>(c.audience === "band" ? "band" : "admins");
  async function save() {
    if (!body.trim()) return;
    const audienceChanged = admin && audience !== (c.audience === "band" ? "band" : "admins");
    if (await cmd.call("shows.editComment", { id: showId, commentId: c.id, body: body.trim(), ...(audienceChanged ? { audience } : {}) })) onDone();
  }
  async function remove() {
    if (await undo.run("shows.removeComment", { id: showId, commentId: c.id }, { done: "Comment deleted" })) onDone();
  }
  return (
    <div className="flex gap-3 rounded-card p-3" style={{ background: "var(--accent-soft)" }} data-testid="comment-editing">
      <span className="avatar" aria-hidden>{initials(name)}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="s"><b>{name}</b> · {dayOf(c.createdAt, zone)} · editing</span>
        <label htmlFor={`comment-edit-${c.id}`} className="sr-only">Edit comment</label>
        <AutoGrowTextarea id={`comment-edit-${c.id}`} value={body} onChange={setBody} data-testid="comment-edit-input" />
        {admin && <AudienceSeg value={audience} onChange={setAudience} testid="comment-edit-audience" />}
        <ErrorBox error={cmd.error ?? undo.error} />
        <div className="flex items-center justify-between gap-2">
          <button type="button" className="link" style={{ color: "var(--danger)", minHeight: 44 }} disabled={cmd.busy} onClick={() => void remove()} data-testid="comment-delete">Delete</button>
          <div className="flex gap-2">
            <button type="button" className="btn ghost" disabled={cmd.busy} onClick={onDone} data-testid="comment-cancel">Cancel</button>
            <button type="button" className="btn acc" disabled={cmd.busy || !body.trim()} onClick={() => void save()} data-testid="comment-save">Save</button>
          </div>
        </div>
      </div>
    </div>
  );
}
