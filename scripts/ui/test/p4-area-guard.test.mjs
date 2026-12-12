// 10 Dec: `npm run test:area` refuses database test files on the Mac (they go to InstaBox), unless --local. No database is touched here:
// the refusal comes before anything runs, and the files named below are never opened.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const run = (args, env = {}) => spawnSync(process.execPath, ["scripts/db/run-suite.mjs", ...args], { cwd: root, encoding: "utf8", env: { ...process.env, ALCANCE_TEST_BOX: "", ...env }, timeout: 60_000 });

test("a database file is refused on the Mac: exit 2, nothing run, and it says to use test:box", () => {
  const r = run(["--area", "scripts/db/test/emails-sql.test.mjs"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /use: npm run test:box -- --area/i);
  assert.match(r.stderr, /Nothing was run/);
  assert.doesNotMatch(r.stdout + r.stderr, /tests \d+/, "no test result line: nothing ran");
});

test("one database file among screen files refuses the whole call", () => {
  const r = run(["--area", "scripts/ui/test/uat-activity-filter.test.mjs", "scripts/db/test/social-sql.test.mjs"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /1 of these files touch the database/);
});

test("--local lifts the refusal (a file that does not exist, so no database is touched either way)", () => {
  const r = run(["--area", "--local", "scripts/db/test/no-such-file.test.mjs"]);
  assert.doesNotMatch(r.stderr, /use: npm run test:box -- --area/i);
});

test("on the box (ALCANCE_TEST_BOX set) the same call is not refused", () => {
  const r = run(["--area", "scripts/db/test/no-such-file.test.mjs"], { ALCANCE_TEST_BOX: "1" });
  assert.doesNotMatch(r.stderr, /use: npm run test:box -- --area/i);
});

test("screen tests with no database still run on the Mac", () => {
  const r = run(["--area", "scripts/ui/test/uat-activity-filter.test.mjs"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /pass/);
});
