/** Small counters for what strangers send (the website's forms, the fan page): one doc per artist and day, gone after two days. */
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { firestore } from "./admin";
import { USAGE } from "./usage";

/** Add one to a counter doc's field and answer the new value. Counters expire (TTL on usage.expiresAt). */
export async function bump(id: string, field: string, now: Date): Promise<number> {
  const ref = firestore().collection(USAGE).doc(id);
  return firestore().runTransaction(async (tx) => {
    const n = Number(((await tx.get(ref)).data() ?? {})[field] ?? 0) + 1;
    tx.set(ref, { [field]: FieldValue.increment(1), updatedAt: Timestamp.fromDate(now), expiresAt: Timestamp.fromMillis(now.getTime() + 2 * 86_400_000) }, { merge: true });
    return n;
  });
}

export const dayId = (artistId: string, now: Date) => `siteForms_${artistId}_${now.toISOString().slice(0, 10)}`;

/** Signups passed to Kit per artist a day, the website's and the fan page's together: past it they are saved and wait (fans.retryKit). */
export const KIT_SIGNUPS_DAY = 200;
