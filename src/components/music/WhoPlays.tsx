"use client";
import { useEffect, useState } from "react";
import { bandMembers, canonical, removedInstruments } from "@/lib/parts";
import { sameInstrument } from "@/schema/people";
import type { SongPart } from "@/schema/songs";

interface Member { id: string; name: string; instruments: string[]; active?: boolean; archivedAt?: unknown }

/**
 * The song's "Who plays" card: one row per band member with a toggle chip per instrument they play, plus the exclusive
 * "Not playing" ([]) and "Not set" (no entry). Each change saves the whole list at once (onSave), keeping the parts of
 * musicians that aren't shown (archived or unknown). Members get read-only text.
 */
export function WhoPlays({ musicians, parts, admin, onSave }: { musicians: readonly Member[]; parts: readonly SongPart[]; admin: boolean; onSave(parts: SongPart[]): void }) {
  // A change shows at once; once the saved song catches up, the song's parts show again.
  const [mine, setMine] = useState<SongPart[] | null>(null);
  useEffect(() => setMine(null), [parts]);
  const list = mine ?? parts;
  // A person with no part yet reads as their instruments in plain text (a new song starts that way); "Set part" opens the toggles.
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const band = bandMembers(musicians);
  if (!band.length) return null;

  const set = (m: Member, instruments: string[] | null) => {
    const next = [...list.filter((p) => p.musicianId !== m.id), ...(instruments ? [{ musicianId: m.id, instruments }] : [])];
    // Keep the stored order: replace in place when there was an entry.
    const at = list.findIndex((p) => p.musicianId === m.id);
    const ordered = instruments && at >= 0 ? list.map((p) => (p.musicianId === m.id ? { musicianId: m.id, instruments } : p)) : next;
    setMine(ordered);
    onSave(ordered);
  };

  if (!admin) {
    const bits = band.flatMap((m) => {
      const p = list.find((x) => x.musicianId === m.id);
      return p && p.instruments.length ? [`${m.name}: ${p.instruments.join(" + ")}`] : [];
    });
    if (!bits.length) return null;
    return (
      <dl className="card sf-box sf-wide" data-testid="who-plays">
        <div className="sf-row"><dt className="lbl">Who plays</dt><dd data-testid="who-plays-summary">{bits.join(" · ")}</dd></div>
      </dl>
    );
  }

  return (
    <dl className="card sf-box sf-wide" data-testid="who-plays">
      {band.map((m) => {
        const p = list.find((x) => x.musicianId === m.id);
        const on = p ? p.instruments : [];
        const removed = p ? removedInstruments(m, p.instruments) : [];
        const toggle = (inst: string) => {
          const cur = p ? (canonical(m, p.instruments) ?? []) : [];
          const has = cur.some((x) => sameInstrument(x, inst));
          const next = has ? cur.filter((x) => !sameInstrument(x, inst)) : [...cur, inst];
          // Keep removed names as they are (dropped only by clicking them).
          const keep = removed;
          const all = [...next, ...keep];
          set(m, all.length ? all : null);
        };
        return (
          <div key={m.id} className="sf-row" data-testid="who-plays-row" data-musician={m.name}>
            <dt className="lbl">{m.name}</dt>
            <dd>
              {!p && !opened.has(m.id) ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="s" data-testid="who-plays-unset-text">{m.instruments.join(" · ") || "No instruments"}</span>
                  <button type="button" className="btn quiet sm" data-testid="who-plays-set" onClick={() => setOpened(new Set([...opened, m.id]))}>Set part</button>
                </div>
              ) : (
              <div className="flex flex-wrap gap-2">
                {m.instruments.map((inst) => (
                  <button key={inst} type="button" className="pick" data-testid="who-plays-chip" aria-pressed={on.some((x) => sameInstrument(x, inst))} onClick={() => toggle(inst)}>{inst}</button>
                ))}
                {removed.map((inst) => (
                  <button key={`removed-${inst}`} type="button" className="pick" data-testid="who-plays-chip" aria-pressed="true" title="This musician no longer plays it. Click to drop it."
                    style={{ opacity: 0.55, textDecoration: "line-through" }}
                    onClick={() => { const rest = (p?.instruments ?? []).filter((x) => x !== inst); set(m, rest.length ? rest : null); }}>{inst} (removed)</button>
                ))}
                <button type="button" className="pick" data-testid="who-plays-none" aria-pressed={!!p && p.instruments.length === 0} onClick={() => set(m, [])}>Not playing</button>
                <button type="button" className="pick" data-testid="who-plays-unset" aria-pressed={!p} onClick={() => set(m, null)}>Not set</button>
              </div>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
