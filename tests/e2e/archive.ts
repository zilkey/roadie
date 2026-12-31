import { expect, type APIRequestContext } from "@playwright/test";
import { FIRESTORE } from "./env";

/**
 * Teardown for a shared record a spec made (festivals, editions, venues): archives it straight in the emulator, the way
 * festivals.removeShared would, since only Roadie's platform admins may run that. Shared lists show every band's records, so a
 * record left behind changes what other specs see (2026-12-08: a test festival broke the Festivals tab specs).
 */
export async function archiveShared(request: APIRequestContext, collection: string, id: string) {
  const r = await request.patch(
    `http://${FIRESTORE}/v1/projects/demo-band-tracker/databases/(default)/documents/${collection}/${id}?updateMask.fieldPaths=deletedAt`,
    { headers: { authorization: "Bearer owner" }, data: { fields: { deletedAt: { timestampValue: new Date().toISOString() } } } },
  );
  expect(r.ok(), `archive ${collection}/${id}: ${await r.text()}`).toBeTruthy();
}
