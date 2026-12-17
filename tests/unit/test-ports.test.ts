import { test } from "node:test";
import assert from "node:assert/strict";
import { decidePorts, parseClaims } from "../../scripts/test-ports";

const claims = parseClaims([
  "# offset  session  branch  worktree  claimed",
  "20  s1  feat-a  /w/roadie-a  2026-12-01",
  "50  s2  feat-b  /w/roadie-b  2026-12-02",
  "40  s3  feat-b  /w/roadie-b#dev-stack-on-3140  2026-12-02",
].join("\n"));
const main = "/w/roadie";

test("a worktree tests on its own claim, with or without the prefix", () => {
  assert.deepEqual(decidePorts({ worktree: "/w/roadie-b", mainCheckout: main, claims }), { offset: 50, config: "firebase.worktree.json" });
  assert.deepEqual(decidePorts({ worktree: "/w/roadie-b", mainCheckout: main, claims, offset: "50", config: "firebase.worktree.json" }), { offset: 50, config: "firebase.worktree.json" });
});

test("a worktree is refused another checkout's ports, the main checkout's config, or no claim at all", () => {
  assert.match((decidePorts({ worktree: "/w/roadie-b", mainCheckout: main, claims, offset: "10" }) as { error: string }).error, /isn't this worktree's: its claim is 50/);
  assert.match((decidePorts({ worktree: "/w/roadie-b", mainCheckout: main, claims, offset: "40" }) as { error: string }).error, /claim is 50/);
  assert.match((decidePorts({ worktree: "/w/roadie-b", mainCheckout: main, claims, config: "firebase.test.json" }) as { error: string }).error, /use firebase.worktree.json/);
  assert.match((decidePorts({ worktree: "/w/roadie-c", mainCheckout: main, claims }) as { error: string }).error, /no test ports/);
});

test("the main checkout tests on offset 10 and can't take a worktree's claim", () => {
  assert.deepEqual(decidePorts({ worktree: main, mainCheckout: main, claims }), { offset: 10, config: "firebase.test.json" });
  assert.match((decidePorts({ worktree: main, mainCheckout: main, claims, offset: "20" }) as { error: string }).error, /claimed by \/w\/roadie-a/);
});
