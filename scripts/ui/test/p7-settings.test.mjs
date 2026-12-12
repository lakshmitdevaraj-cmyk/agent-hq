// Sunday batch B1 and B2 (no database, no network): the words Settings shows after a passing key Test, and the
// "Change signing secret" action on the AgentMail card.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const c = await import("../../../src/lib/connections.ts");
const src = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");

test("B1: a passing test says when it passed; a failed or missing one says nothing", () => {
  const at = "2026-03-10T12:00:00.000Z";
  assert.equal(c.testPassedText({ ok: true, at }), `Test passed at ${new Date(at).toLocaleString()}`);
  for (const t of [{ ok: false, at, message: "Refused" }, undefined, null, { ok: true }, { ok: true, at: "not a date" }]) assert.equal(c.testPassedText(t), null);
});

test("B1: the key card shows that line", () => {
  assert.match(src("src/pages/Settings.tsx"), /testPassedText\(svc\?\.last_test\)/);
});

test("B2: changing the secret asks first, and the card offers it only when a secret is saved", () => {
  assert.match(c.signingSecretAsk, /signing secret/i);
  assert.match(c.signingSecretAsk, /\?$/);
  const card = src("src/pages/settings/Connections.tsx");
  assert.match(card, /Change signing secret/);
  assert.match(card, /hook\.status\?\.signed|hook\.status\.signed/);
  assert.match(card, /window\.confirm\(signingSecretAsk\)/);
});

test("B2: the secret field is a password field that starts empty and is never filled from the server", () => {
  const card = src("src/pages/settings/Connections.tsx");
  const fields = card.split("\n").filter((l) => l.includes("<Input ") && /secret/i.test(l));
  assert.ok(fields.length >= 1, "a signing secret field");
  for (const f of fields) assert.match(f, /type="password"/);
  assert.doesNotMatch(card, /signing_secret/);
});
