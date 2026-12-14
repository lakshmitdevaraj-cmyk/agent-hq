// F0 (8 Dec 2026): run-suite.mjs refuses the slow ways. The whole suite one file at a time took over 2 hours.
// Nothing here touches the database: the files it runs are two tiny made-up tests in a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// NODE_TEST_CONTEXT makes a nested `node --test` run its file inline and report nothing, so it is removed for the child.
const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; delete env.ALCANCE_TEST_BOX; // the box sets the marker; the Mac does not
const run = (...a) => spawnSync(process.execPath, ["scripts/db/run-suite.mjs", ...a], { encoding: "utf8", timeout: 60000, env });
const dir = mkdtempSync(join(tmpdir(), "suite-f0-"));
const quick = join(dir, "quick.test.mjs"), slow = join(dir, "slow.test.mjs");
writeFileSync(quick, 'import { test } from "node:test"; test("quick", () => {});');
writeFileSync(slow, 'import { test } from "node:test"; test("slow", async () => { await new Promise((r) => setTimeout(r, 30000)); });');

test("one file at a time for the whole suite is refused (--sequential, --parallel 1) and nothing runs", () => {
  for (const a of [["--sequential"], ["--parallel", "1"]]) {
    const r = run(...a);
    assert.equal(r.status, 2, a.join(" "));
    assert.match(r.stderr, /--serial/);
    assert.ok(!/Expected time/.test(r.stdout), "no test was started");
  }
});

test("test:area with no files is refused", () => {
  const r = run("--area");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /needs file names/);
});

test("the expected time is printed at the start, and a small run passes", () => {
  const r = run("--out", dir, quick);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Expected time/);
  assert.match(r.stdout, /tests 1 +pass 1/, "the file really ran");
  const full = run("--area", "--out", dir, quick);
  assert.equal(full.status, 0);
});

test("--serial is accepted when given (here on one tiny file)", () => {
  const r = run("--serial", "--out", dir, quick);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /--serial/);
});

test("a run that passes the limit is stopped with a clear message and exit 3", () => {
  const r = run("--max-minutes", "0.05", "--out", dir, slow);
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stderr, /STOPPED at 0\.05 minutes/);
  assert.match(r.stderr, /Slowest finished files/);
});

// 12 Dec final run: 43 min 44 s against a 42 minute stop, and no stop. A timer counts only the time the machine was running;
// a box that pauses loses minutes. The limit is now read off the clock. Here the clock jumps 10 minutes after half a second.
test("the limit is measured on the clock, so a paused machine is still stopped", () => {
  const jump = join(dir, "jump.mjs");
  writeFileSync(jump, "const real = Date.now, t0 = real(); Date.now = () => real() + (real() - t0 > 500 ? 600000 : 0);");
  const r = spawnSync(process.execPath, ["--import", jump, "scripts/db/run-suite.mjs", "--max-minutes", "5", "--out", dir, slow], { encoding: "utf8", timeout: 60000, env });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stderr, /STOPPED at 5 minutes/);
});

test("the whole suite refuses to run on the Mac (no InstaBox marker) and points to test:box; a few files are still allowed", () => {
  const r = run();
  assert.equal(r.status, 2);
  assert.match(r.stderr, /npm run test:box/);
  assert.match(r.stderr, /--local/);
  assert.ok(!/Expected time/.test(r.stdout), "nothing started");
  const few = run("--out", dir, quick);
  assert.equal(few.status, 0, "test:area style runs are not refused");
});

// 13 Dec final run: stopped at 60 minutes with "(none had finished)", and the totals had no "slowest files", because the runner looked for
// lines the TAP never contains. Each test process now prints its own running time when it exits.
test("a finished run lists each file's time under slowest files", () => {
  const r = run("--out", dir, quick);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /slowest files:\n\s+\d+ s\s+quick\.test\.mjs/);
});

test("a stopped run lists what finished with its time and names what did not", () => {
  const r = run("--serial", "--max-minutes", "0.1", "--out", dir, quick, slow);
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stderr, /Slowest finished files so far:\n\s+\d+ s\s+quick\.test\.mjs/);
  assert.match(r.stderr, /Not reported as finished \(1\): \S*slow\.test\.mjs/);
});
