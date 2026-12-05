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
