// P3 run I (S0/S5): Follow-ups search and Check back rows. Made-up data.
import test from "node:test";
import assert from "node:assert/strict";
const f = await import("../../../src/lib/followups.ts");
const row = { business: "x", name: "Sample Plumbing Co", campaign_name: "Katy Roofers", step_label: "Email 2" };
test("matches business, campaign and step, anywhere, any case, extra spaces ignored", () => {
  for (const q of ["plumb", "  SAMPLE   plumbing ", "katy", "email 2", ""]) assert.equal(f.matchesFollowUp(row, q), true, q);
  for (const q of ["zzz", "email 3"]) assert.equal(f.matchesFollowUp(row, q), false, q);
});
test("a Check back row is recognised", () => {
  assert.equal(f.isCheckBack({ step_key: "check_back" }), true);
  assert.equal(f.isCheckBack({ check_back: true }), true);
  assert.equal(f.isCheckBack({ step_key: "message" }), false);
});
