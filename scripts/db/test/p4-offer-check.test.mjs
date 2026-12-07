// P4 decision: the app's normal check (codeCheckDraft, every draft whoever wrote it) also flags the wrong offer for the step
// and a follow-up that does not refer back. Flag = "Check this" (soft), never Blocked, because Settings may change the offer wording.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
let n, checks, rules;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  checks = await import("../../../netlify/functions/lib/sql/emailchecks.ts");
  rules = await import("../../../netlify/functions/lib/messagerules.ts");
});
after(() => n?.close());
const row = (step, body) => ({ id: "p4o-x", campaign_id: "p4o-c", lead_id: null, to_name: "Made-up Plumbing", framework: "four-step", step, subject: "plumbing", body_text: body });
const GOOD2 = "Hi Sam, I wrote to you last week about missed calls at Made-up Plumbing. Would you like a number you can call to hear it answer for yourself?";
const BAD2 = "Hi Sam, I wrote to you last week about missed calls at Made-up Plumbing. Would you like a short recording of it answering a call?";

describe("codeCheckDraft flags the wrong offer for the step", () => {
  test("email 2 offering a recording is flagged; the correct email 2 passes; the flag is soft (Check this)", () => n.callWrite(async (tx) => {
    const bad = await checks.codeCheckDraft(tx, row(2, BAD2));
    assert.ok(bad.hits.some((h) => h.id === "offer_step2_wrong"), "recording in email 2 flagged");
    assert.ok(bad.hits.some((h) => h.id === "offer_step2"), "missing number offer flagged");
    assert.notEqual(bad.status, "ready");
    assert.equal(bad.status === "blocked" && bad.hard.some((x) => /offer/i.test(x)), false, "offer flag alone does not block");
    const good = await checks.codeCheckDraft(tx, row(2, GOOD2));
    assert.ok(!good.hits.some((h) => /^offer_|^no_look_back/.test(h.id ?? "")), "correct email 2 has no offer or look-back flag");
  }));
  test("email 2 that does not refer back is flagged", () => n.callWrite(async (tx) => {
    const r = await checks.codeCheckDraft(tx, row(2, "Hi Sam, would you like a number you can call to hear it answer for yourself?"));
    assert.ok(r.hits.some((h) => h.id === "no_look_back"));
  }));
  test("older frameworks are not touched, and the rules version moved", () => n.callWrite(async (tx) => {
    const r = await checks.codeCheckDraft(tx, { ...row(2, BAD2), framework: "one-off" });
    assert.ok(!r.hits.some((h) => /^offer_/.test(h.id ?? "")));
    assert.ok(rules.RULES_VERSION >= 6);
  }));
});
