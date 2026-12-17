"use client";
import { useState } from "react";
import { ErrorBox, Select, useCommand, useUndo, NativeSelect, TextInput } from "@/components/ui";
import { INCOME_LABEL, METHOD_LABEL, formatCents, parseDollars } from "@/lib/money";
import { dateInZone } from "@/lib/timezone";
import { showName } from "@/lib/shows";
import type { MoneyInModalProps } from "./modals";
import { useDoc, type Row } from "@/lib/firestore-hooks";
import type { Income } from "@/schema";
import type { MoneyDefaults } from "./modals";
import { EditAmount, EditFoot, EditInput, MethodWhenFields, ModalFoot, ModalHead, MoneyDrawer, ProjectShowFields, Toggle, TrackField, shortDate, useEditPickers, useEditSave, useProjectsAndShows, useReleaseTracks, withContext } from "./MoneyOutModal";
import { TourFields, useTourPick } from "./TourFields";
import { useProfile } from "@/lib/auth";
import { useAdmins } from "./MoneyNav";
import { useZone } from "@/lib/artist";

const KINDS = Object.entries(INCOME_LABEL) as [string, string][];

/**
 * "Owed to us" / "We got it": one income record (admins only). Opened with a `context` (modals.ts) it hides what the record
 * decides: a show hides Project and Show, a release or track hides Project and Track (a track pins the income to it).
 * With `defaults.edit` it edits one existing income record instead (IncomeEdit): each field autosaves through income.update
 * with only the changed field, and the footer has one Done.
 */
export function MoneyInModal({ open, onClose, defaults }: MoneyInModalProps) {
  return (
    <MoneyDrawer open={open} onClose={onClose} testid="money-in-modal" title="Money in">
      {defaults?.edit?.kind === "income" ? <IncomeEdit id={defaults.edit.id} context={defaults.context} onClose={onClose} /> : <InForm onClose={onClose} defaults={defaults} />}
    </MoneyDrawer>
  );
}

function InForm({ onClose, defaults: given }: { onClose(): void; defaults?: MoneyInModalProps["defaults"] }) {
  const cmd = useCommand();
  const undo = useUndo();
  const { call } = cmd;
  const error = cmd.error ?? undo.error, busy = cmd.busy || undo.busy;
  const context = given?.context;
  const defaults = withContext(given);
  const ps = useProjectsAndShows(defaults);
  const tr = useReleaseTracks(ps.projectId, defaults);
  const tp = useTourPick(context, undefined, { ps });
  const [got, setGot] = useState(false);
  const [category, setCategory] = useState("guarantee");
  const [from, setFrom] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("");
  const zone = useZone();
  const [when, setWhen] = useState(dateInZone(zone));
  const me = useProfile();
  const [gotBy, setGotBy] = useState(me.uid);

  const cents = parseDollars(amount);
  // A show's money comes from its venue (or festival, or host) unless typed otherwise: never a bare "Venue".
  const showWho = ps.show ? ps.show.venue?.name ?? ps.show.editionName ?? ps.show.hostName ?? "" : "";
  const who = from.trim() || showWho;
  const canSave = !!who && !!cents && cents > 0 && !!ps.projectId && (!got || (!!method && !!when));
  const money = cents ? formatCents(cents) : "$0.00";

  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    if (!canSave || !cents) return;
    const input = {
      amount: cents, category, from: who, projectId: ps.projectId, ...(ps.showId ? { showId: ps.showId } : {}), ...(tr.trackId ? { releaseTrackId: tr.trackId } : {}), ...tp.payload,
      // Still owed for a show: the server dates it on the show's day, so a show that hasn't happened yet waits in Expected.
      ...(got ? { date: when, method, receivedAt: when } : ps.showId ? {} : { date: dateInZone(zone) }),
    };
    if (!got) {
      // Money still owed is just recorded: a quiet "Saved" with Undo. Only money that arrived is celebrated.
      if (await undo.run("income.add", input, { done: "Saved" })) onClose();
      return;
    }
    const r = await undo.run<{ id?: string }>("income.add", input, { done: `Money in: ${money} from ${who}`, sparkle: true });
    // The server puts received money on the caller's worksheet; someone else's account is one more call.
    if (r && gotBy !== me.uid && r.id) await call("income.assign", { id: r.id, receivedBy: gotBy });
    if (r) onClose();
  }

  return (
    <form onSubmit={submit} data-testid="money-in-form">
      <ModalHead title="Money in" sub="Only admins see income" onClose={onClose} testid="mi-close" />
      <div className="grid gap-4" style={{ padding: "16px 24px" }}>
        <Toggle label="Status" value={got ? "b" : "a"} a="Owed to us" b="We got it" onChange={(v) => setGot(v === "b")} testidA="mi-owed" testidB="mi-got" />
        <div className="grid gap-4 pair">
          <label className="grid gap-1">
            <span className="lbl">What kind</span>
            <Select value={category} options={KINDS} onChange={setCategory} testid="mi-cat" />
          </label>
          <label className="grid gap-1">
            <span className="lbl">From</span>
            <TextInput type="text" value={from} onChange={(e) => setFrom(e.target.value)} placeholder={showWho || "Venue, Bandcamp, grant…"} data-testid="mi-from" />
          </label>
        </div>
        <div className="grid gap-4 pair">
          <label className="grid gap-1">
            <span className="lbl">Amount</span>
            <TextInput inputMode="decimal" placeholder="$0.00" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="mi-amount" />
          </label>
        </div>
        <ProjectShowFields s={ps} prefix="mi" context={context} />
        <TrackField t={tr} prefix="mi" context={context} />
        <TourFields t={tp} prefix="mi" />
        {got && <MethodWhenFields method={method} setMethod={setMethod} when={when} setWhen={setWhen} prefix="mi" />}
        {got && <WhoGotIt value={gotBy} onChange={setGotBy} />}
      </div>
      <ModalFoot error={error} busy={busy} canSave={canSave} onCancel={onClose} prefix="mi" />
    </form>
  );
}

function IncomeEdit({ id, context, onClose }: { id: string; context?: MoneyDefaults["context"]; onClose(): void }) {
  const { doc } = useDoc<Income>("income", id);
  return doc ? <IncomeEditBody x={doc} context={context} onClose={onClose} /> : <div style={{ padding: 24 }} data-testid="mi-edit-loading">Loading…</div>;
}

function IncomeEditBody({ x, context, onClose }: { x: Row<Income>; context?: MoneyDefaults["context"]; onClose(): void }) {
  const { save, status, error, undoRunId, bad, setBad } = useEditSave("income.update", x.id);
  const { s, t, tp } = useEditPickers(x, context, save);
  const assign = useCommand();
  return (
    <div data-testid="money-in-edit">
      <ModalHead title="Money in" sub="Changes save as you go" onClose={onClose} testid="mi-close" />
      <div className="grid gap-4" style={{ padding: "16px 24px" }}>
        <div className="grid gap-4 pair">
          <label className="grid gap-1">
            <span className="lbl">What kind</span>
            <Select value={x.category} options={KINDS} onChange={(category) => void save({ category }, "the kind")} testid="mi-cat" />
          </label>
          <EditInput label="From" value={x.from} testid="mi-from" onCommit={(v) => { if (!v.trim()) { setBad("From can't be empty."); return false; } setBad(null); void save({ from: v.trim() }, "who it is from"); return true; }} />
        </div>
        <div className="grid gap-4 pair"><EditAmount cents={x.amount} setBad={setBad} testid="mi-amount" onSave={(amount) => void save({ amount }, "the amount")} /></div>
        <ProjectShowFields s={s} prefix="mi" context={context} />
        <TrackField t={t} prefix="mi" context={context} />
        <TourFields t={tp} prefix="mi" />
        {x.receivedAt && (
          <div className="grid gap-4 pair">
            <label className="grid gap-1">
              <span className="lbl">How</span>
              <NativeSelect value={x.method ?? ""} onChange={(e) => { if (e.target.value) void save({ method: e.target.value }, "how"); }} data-testid="mi-method">
                <option value="">Pick one</option>
                {Object.entries(METHOD_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </NativeSelect>
            </label>
            <EditInput label="When" type="date" value={x.receivedAt} testid="mi-when" onCommit={(v) => { if (!v) return false; void save({ receivedAt: v }, "the date"); return true; }} />
          </div>
        )}
        {x.receivedAt && <WhoGotIt value={x.receivedBy ?? ""} onChange={(v) => void assign.call("income.assign", { id: x.id, receivedBy: v || null })} />}
        <ErrorBox error={assign.error} />
      </div>
      <EditFoot prefix="mi" status={status} error={error} undoRunId={undoRunId} bad={bad} onClose={onClose} />
    </div>
  );
}

/** Whose account received money landed in: it goes on their tax worksheet (Money › Taxes). */
function WhoGotIt({ value, onChange }: { value: string; onChange(uid: string): void }) {
  const admins = useAdmins();
  return (
    <label className="grid gap-1">
      <span className="lbl">Who got it</span>
      <NativeSelect value={value} onChange={(e) => onChange(e.target.value)} data-testid="mi-got-by">
        {!value && <option value="">Nobody yet</option>}
        {admins.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </NativeSelect>
      <span className="s">It goes on their taxes.</span>
    </label>
  );
}
