// Run K: nothing may run against the old "alcance" project (its monthly transfer allowance is nearly used; at the limit the whole
// project, production included, is suspended). The guard compares a hash of the endpoint id (host without "-pooler" and region), never the password.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { endpointHash, checkNotBlocked, BLOCKED } from "../guard.mjs";

const h = (s) => createHash("sha256").update(s).digest("hex");
const fake = (ep, pooled = false) => `postgres://u:p@${ep}${pooled ? "-pooler" : ""}.us-east-2.aws.neon.tech/db?sslmode=require`;

test("endpointHash ignores -pooler, region and credentials", () => {
  assert.equal(endpointHash(fake("ep-test-one-111111")), h("ep-test-one-111111"));
  assert.equal(endpointHash(fake("ep-test-one-111111", true)), h("ep-test-one-111111"));
});

test("a connection string whose endpoint is on the blocked list is refused, pooled or not, without echoing it", () => {
  const blocked = new Set([h("ep-old-two-222222")]);
  for (const pooled of [false, true]) {
    assert.throws(() => checkNotBlocked(fake("ep-old-two-222222", pooled), blocked), (e) => /old "alcance" project/.test(e.message) && !e.message.includes("ep-old-two") && !e.message.includes("u:p"));
  }
  assert.doesNotThrow(() => checkNotBlocked(fake("ep-new-three-333333"), blocked));
});

test("the real blocked list holds hashes only (64 hex characters), at least the old dev endpoint", () => {
  assert.ok(BLOCKED.size >= 1);
  for (const x of BLOCKED) assert.match(x, /^[0-9a-f]{64}$/);
});

test("a string that is not a postgres:// URL is refused too", () => {
  assert.throws(() => checkNotBlocked("not a url", new Set()), /connection string/);
});

test("db/local/.env must say DB_PROJECT=alcance-test, so a production string of the old project (not on the list) is refused too", async () => {
  const { checkMarker } = await import("../guard.mjs");
  assert.throws(() => checkMarker({}), /DB_PROJECT=alcance-test/);
  assert.throws(() => checkMarker({ DB_PROJECT: "alcance" }), /DB_PROJECT=alcance-test/);
  assert.doesNotThrow(() => checkMarker({ DB_PROJECT: "alcance-test" }));
});

// P4 part G (go-live): every database script can name its Neon project: `--project alcance-live` reads db/local/.env.live, whose DB_PROJECT line
// must say the same; the default stays alcance-test and db/local/.env. Tests can never run against alcance-live; the old project is never accepted.
test("--project: parsed and removed from the arguments; only alcance-test and alcance-live exist; the default is alcance-test", async () => {
  const { projectFromArgs, envFileName } = await import("../guard.mjs");
  const a = ["node", "x.mjs", "folder", "dev", "--project", "alcance-live"];
  assert.equal(projectFromArgs(a, {}), "alcance-live");
  assert.deepEqual(a, ["node", "x.mjs", "folder", "dev"], "the flag and its value are taken out, so a script's own positional arguments still work");
  assert.equal(projectFromArgs(["node", "x.mjs"], {}), "alcance-test");
  assert.equal(projectFromArgs(["node", "x.mjs", "--project=alcance-live"], {}), "alcance-live");
  assert.equal(projectFromArgs(["node", "x.mjs"], { ALCANCE_PROJECT: "alcance-live" }), "alcance-live");
  for (const bad of ["alcance", "production", "", "alcance-prod"]) assert.throws(() => projectFromArgs(["node", "x.mjs", "--project", bad], {}), /alcance-test or alcance-live/, bad);
  assert.throws(() => projectFromArgs(["node", "x.mjs", "--project"], {}), /alcance-test or alcance-live/);
  assert.equal(envFileName("alcance-test"), ".env"); assert.equal(envFileName("alcance-live"), ".env.live");
});
test("the marker in the file must equal the project asked for: a test file cannot be used as live, nor a live file as test", async () => {
  const { checkMarker } = await import("../guard.mjs");
  assert.throws(() => checkMarker({ DB_PROJECT: "alcance-test" }, "alcance-live"), /DB_PROJECT=alcance-live/);
  assert.throws(() => checkMarker({ DB_PROJECT: "alcance-live" }, "alcance-test"), /DB_PROJECT=alcance-test/);
  assert.throws(() => checkMarker({ DB_PROJECT: "alcance" }, "alcance-live"), /DB_PROJECT=alcance-live/);
  assert.doesNotThrow(() => checkMarker({ DB_PROJECT: "alcance-live" }, "alcance-live"));
});
test("a test run is refused when the project is alcance-live (node --test sets NODE_TEST_CONTEXT); a script run is not", async () => {
  const { checkTestsOnTestProject } = await import("../guard.mjs");
  assert.throws(() => checkTestsOnTestProject("alcance-live", { NODE_TEST_CONTEXT: "child-v8" }), /tests never run against alcance-live/);
  assert.doesNotThrow(() => checkTestsOnTestProject("alcance-test", { NODE_TEST_CONTEXT: "child-v8" }));
  assert.doesNotThrow(() => checkTestsOnTestProject("alcance-live", {}));
});
test("the old project's endpoint is refused whatever the project name says", async () => {
  const blocked = new Set([h("ep-old-two-222222")]);
  assert.throws(() => checkNotBlocked(fake("ep-old-two-222222"), blocked), /old "alcance" project/);
});
test("db/local/.env.live is git-ignored like db/local/.env (a public repo)", async () => {
  const { spawnSync } = await import("node:child_process");
  for (const f of ["db/local/.env", "db/local/.env.live"]) assert.equal(spawnSync("git", ["check-ignore", "-q", f]).status, 0, `${f} must be ignored`);
});
test("ALCANCE_REHEARSAL_DB (the dress rehearsal's scratch database) is only a rehearsal_<name>, only on alcance-test; the string keeps everything but the database name", async () => {
  const { rehearsalDb, withDatabase } = await import("../guard.mjs");
  assert.equal(rehearsalDb({}, "alcance-test"), null);
  assert.equal(rehearsalDb({ ALCANCE_REHEARSAL_DB: "rehearsal_20261209" }, "alcance-test"), "rehearsal_20261209");
  for (const bad of ["public", "neondb", "rehearsal_", "x; drop database neondb", "Rehearsal_A", "rehearsal_" + "a".repeat(40)]) assert.throws(() => rehearsalDb({ ALCANCE_REHEARSAL_DB: bad }, "alcance-test"), /rehearsal_/, bad);
  assert.throws(() => rehearsalDb({ ALCANCE_REHEARSAL_DB: "rehearsal_a" }, "alcance-live"), /alcance-test/);
  assert.equal(withDatabase("postgres://u:p@ep-a.us-east-2.aws.neon.tech/neondb?sslmode=require", "rehearsal_a"), "postgres://u:p@ep-a.us-east-2.aws.neon.tech/rehearsal_a?sslmode=require");
});
