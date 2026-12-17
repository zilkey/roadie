/**
 * Which test ports this checkout may use. Every runner that starts emulators or a test server (scripts/e2e.ts,
 * scripts/test-emulator.ts) asks here first, so a worktree can't run its tests on another checkout's ports.
 *
 * - The main checkout uses offset 10 and firebase.test.json, unless TEST_PORT_OFFSET says otherwise; an offset
 *   that a worktree has claimed is refused.
 * - A worktree uses its own claim from `npm run worktree:ports -- claim` (the `emulators` file in the main checkout)
 *   and firebase.worktree.json. With no TEST_PORT_OFFSET set, the claim is used; a different offset or config is
 *   refused, and so is a worktree with no claim. So the prefix `npm run worktree:ports -- env` prints is optional.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const WORKTREE_CONFIG = "firebase.worktree.json";
export const MAIN_CONFIG = "firebase.test.json";
export const MAIN_OFFSET = 10;

export interface Claim { offset: number; session: string; branch: string; worktree: string; claimed: string }

export function checkouts() {
  const git = (args: string) => execSync(`git ${args}`, { encoding: "utf8" }).trim();
  const worktree = git("rev-parse --show-toplevel");
  const mainCheckout = path.dirname(path.resolve(worktree, git("rev-parse --git-common-dir")));
  return { worktree, mainCheckout, claimsFile: path.join(mainCheckout, "emulators") };
}

export function parseClaims(text: string): Claim[] {
  return text.split("\n").filter((l) => l.trim() && !l.startsWith("#")).map((l) => {
    const [offset, session, branch, wt, claimed] = l.trim().split(/\s+/);
    return { offset: Number(offset), session, branch, worktree: wt, claimed };
  });
}

export function readClaims(file: string): Claim[] {
  return fs.existsSync(file) ? parseClaims(fs.readFileSync(file, "utf8")) : [];
}

/** The offset and Firebase config to test with, or an error saying why not. Pure, for tests/unit/test-ports.test.ts. */
export function decidePorts(i: { worktree: string; mainCheckout: string; claims: Claim[]; offset?: string; config?: string }): { offset: number; config: string } | { error: string } {
  const asked = i.offset !== undefined && i.offset !== "" ? Number(i.offset) : undefined;
  if (i.worktree === i.mainCheckout) {
    const offset = asked ?? MAIN_OFFSET;
    const owner = i.claims.find((c) => c.offset === offset);
    if (owner) return { error: `TEST_PORT_OFFSET=${offset} is claimed by ${owner.worktree}; the main checkout tests on offset ${MAIN_OFFSET}` };
    return { offset, config: i.config || MAIN_CONFIG };
  }
  const mine = i.claims.find((c) => c.worktree === i.worktree);
  if (!mine) return { error: `this worktree (${i.worktree}) has no test ports: run \`npm run worktree:ports -- claim <session-id>\` first` };
  if (asked !== undefined && asked !== mine.offset) return { error: `TEST_PORT_OFFSET=${asked} isn't this worktree's: its claim is ${mine.offset}. Unset it, or use \`npm run worktree:ports -- env\`` };
  if (i.config && i.config !== WORKTREE_CONFIG) return { error: `FIREBASE_TEST_CONFIG=${i.config} isn't this worktree's: use ${WORKTREE_CONFIG}` };
  return { offset: mine.offset, config: WORKTREE_CONFIG };
}

/** decidePorts for this checkout and environment; exits with the reason when the ports aren't this checkout's. */
export function testPorts(): { offset: number; config: string } {
  const { worktree, mainCheckout, claimsFile } = checkouts();
  const d = decidePorts({ worktree, mainCheckout, claims: readClaims(claimsFile), offset: process.env.TEST_PORT_OFFSET, config: process.env.FIREBASE_TEST_CONFIG });
  if ("error" in d) { console.error(`Refusing to run tests: ${d.error}`); process.exit(1); }
  if (d.config === WORKTREE_CONFIG) {
    const cfgPath = path.join(worktree, WORKTREE_CONFIG);
    const port = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, "utf8")).emulators?.firestore?.port : undefined;
    if (port !== 8280 + d.offset) { console.error(`Refusing to run tests: ${WORKTREE_CONFIG} doesn't match offset ${d.offset}; run \`npm run worktree:ports -- claim <session-id>\` again`); process.exit(1); }
  }
  return d;
}
