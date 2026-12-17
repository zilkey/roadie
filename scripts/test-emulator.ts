/**
 * The emulator suite, on this checkout's own test ports (scripts/test-ports.ts).
 *   npm run test:emulator                                        every file in tests/emulator
 *   npm run test:emulator -- tests/emulator/foo.test.ts          just these files
 */
import { spawn } from "node:child_process";
import { testPorts } from "./test-ports";

const { offset, config } = testPorts();
const files = process.argv.slice(2);
const inner = `tsx --test --test-concurrency=${process.env.TEST_CONCURRENCY ?? 8} --import ./tests/emulator/setup.mjs ${files.length ? files.join(" ") : "tests/emulator/*.test.ts"}`;
const child = spawn("npx", ["firebase", "emulators:exec", "--config", config, "--only", "firestore,auth", "--project", "demo-band-tracker", inner], {
  stdio: "inherit",
  env: { ...process.env, ROADIE_NESTED_PATHS: process.env.ROADIE_NESTED_PATHS ?? "1", TEST_PORT_OFFSET: String(offset), FIREBASE_TEST_CONFIG: config },
});
child.on("close", (code) => process.exit(code ?? 1));
