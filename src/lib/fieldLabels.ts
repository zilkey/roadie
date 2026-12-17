/** The words a toast uses for a field name ("Saved next step", not "Saved nextStep"). */
const LABELS: Record<string, string> = {
  nextStep: "next step", pitchedAs: "lineup", personnel: "who's on it", assigneeId: "who's handling it", dates: "possible dates",
  billedAs: "lineup", loadInNotes: "load-in notes", promoterIds: "promoters", contactIds: "contacts", venueIds: "venues",
  submissionForm: "submission form", howToPitch: "how to pitch", typicalMonth: "usual month", appOpens: "applications open", appDeadline: "application deadline",
  startDate: "start date", endDate: "end date", ticketUrl: "ticket link", timeZone: "time zone", soundProvider: "sound", dayOfContact: "day-of contact",
  address: "address", sound: "sound", times: "times", needs: "needs", ages: "ages", kind: "kind",
};

/** "nextStep" -> "next step"; unknown camelCase keys become lower-case words, with a trailing Id/Ids dropped. */
export function fieldLabel(key: string): string {
  if (LABELS[key]) return LABELS[key];
  const words = key.replace(/(Ids?)$/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().trim();
  return words || key;
}

/** "next step, lineup" for a patch's keys. */
export const fieldLabels = (keys: readonly string[]) => [...new Set(keys.map(fieldLabel))].join(", ");
