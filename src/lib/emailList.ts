/** The Email list page's types and pure logic: what Kit's list looks like here, search, and a column's choices. No server or browser imports. */

export type PersonState = "inactive" | "active" | "cancelled" | "bounced" | "complained";
export interface Person { id: number; email: string; firstName: string; state: PersonState; addedAt: string | null; fields: Record<string, string>; unsubscribedBy?: { name: string | null; at: string } | null }
export interface ListColumn { key: string; label: string }
export type EmailList = { connected: false } | { connected: true; columns: ListColumn[]; people: Person[]; waiting: number };

export const STATE_LABEL: Record<PersonState, string> = { active: "Subscribed", inactive: "Not confirmed", cancelled: "Unsubscribed", bounced: "Bounced", complained: "Marked as spam" };

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Every word typed is somewhere in the person's row: address, name, any column, status. */
export function matchesSearch(p: Person, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const row = fold([p.email, p.firstName, ...Object.values(p.fields), STATE_LABEL[p.state]].join(" "));
  return words.every((w) => row.includes(w));
}

/** A column that is really a short list (Yes / No / Maybe): the values used so far, most used first. Empty for free text such as notes or zips. */
export function choicesOf(values: readonly string[]): string[] {
  const n = new Map<string, number>();
  for (const v of values) if (v) n.set(v, (n.get(v) ?? 0) + 1);
  const used = [...n.values()].reduce((a, b) => a + b, 0);
  if (!n.size || n.size > 8 || used < n.size * 3) return [];
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
}

/** A column wide enough for its name and almost all of its values, in pixels. */
export function widthFor(label: string, values: readonly string[]): number {
  const lengths = values.map((v) => v.length).sort((a, b) => a - b);
  const most = lengths[Math.floor((lengths.length - 1) * 0.95)] ?? 0;
  return Math.round(Math.min(240, Math.max(90, Math.max(most, label.length) * 7.5 + 28)));
}
