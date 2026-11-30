/**
 * How every prod script authenticates: the roadie-prod-iab service-account key, never whoever is logged in to gcloud or the
 * Firebase CLI on this machine (those are often other projects' accounts, or an expired login: "invalid_rapt").
 *
 * Order: GOOGLE_CREDENTIALS_JSON (cloud sessions), GOOGLE_APPLICATION_CREDENTIALS if it points at a file, then
 * .secrets/roadie-prod-iab-firebase-adminsdk-*.json.
 *
 * The one thing the key can't do is grant roles to itself. That needs the project owner, OWNER, running gcloud in its own
 * config folder (OWNER_GCLOUD) so the machine's other gcloud and Firebase logins are untouched.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const OWNER = "jeff@zilkey.com";
export const OWNER_GCLOUD = "CLOUDSDK_CONFIG=$HOME/.config/gcloud-roadie gcloud";

/** The key file to use, and a cleanup for a temporary copy. */
export function keyFile(): { file: string; done(): void } {
  const json = process.env.GOOGLE_CREDENTIALS_JSON;
  if (json) {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "roadie-key-")), "key.json");
    fs.writeFileSync(file, json, { mode: 0o600 });
    return { file, done: () => fs.rmSync(path.dirname(file), { recursive: true, force: true }) };
  }
  const set = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (set && fs.existsSync(set)) return { file: path.resolve(set), done: () => {} };
  const dir = ".secrets";
  const found = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^roadie-prod-iab-firebase-adminsdk-.*\.json$/.test(f)) : [];
  if (!found.length) throw new Error("No key: set GOOGLE_CREDENTIALS_JSON, or put the service account key in .secrets/roadie-prod-iab-firebase-adminsdk-*.json.");
  return { file: path.resolve(dir, found[0]), done: () => {} };
}

export const PROD_PROJECT = "roadie-prod-iab";

/**
 * For a script that talks to prod through firebase-admin or google-auth (Application Default Credentials): point
 * GOOGLE_APPLICATION_CREDENTIALS at the key from keyFile(), so the script never falls back to this machine's gcloud login.
 * Applies only when no emulator host is set and GCLOUD_PROJECT is roadie-prod-iab; `defaultProject` also sets GCLOUD_PROJECT
 * to it when unset (for read-only scripts like the backup). Elsewhere it does nothing. Call it before the first Firestore call.
 */
export function useProdKey(opts: { defaultProject?: boolean } = {}): void {
  if (process.env.FIRESTORE_EMULATOR_HOST) return;
  if (opts.defaultProject && !process.env.GCLOUD_PROJECT) process.env.GCLOUD_PROJECT = PROD_PROJECT;
  if (process.env.GCLOUD_PROJECT !== PROD_PROJECT) return;
  const key = keyFile();
  process.env.GOOGLE_APPLICATION_CREDENTIALS = key.file;
  process.once("exit", key.done);
}
