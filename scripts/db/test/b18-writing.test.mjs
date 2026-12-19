// Batch 18 Dec, items 25 and 26: pure checks (no database, no network). All names are made up.
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";

let F, M, E;
before(async () => {
  await import("../equiv/ts-ext.mjs");
  F = await import("../../../netlify/functions/lib/fourstep.ts");
  M = await import("../../../netlify/functions/lib/messagerules.ts");
  E = await import("../../../netlify/functions/lib/writer/evidence.ts");
});

const SPA = "I've built a demo AI receptionist for a local business. It answers the call, takes the caller's details and books the appointment.";
const REMODEL = "I've built a demo AI receptionist for a home-service business. It answers the call, takes the caller's details and books the estimate visit.";
const drift = (lead, line) => {
  const inp = F.forLead(F.resolveInputs({}, lead.name), lead);
  return M.checkStep("email3", `Hi there,\n\n${line}\n\nWould it help if I made a short recording of it answering as ${lead.name}?`, { channel: "email", proofLine: inp.proofLine }).some((h) => h.id === "proof-drift");
};
const spa = { name: "Made-up Glow Med Spa", category: "Medical spa" }, remodeler = { name: "Made-up Kitchens", category: "Kitchen remodeler" }, plumber = { name: "Made-up Plumbing", category: "Plumber" };

describe("item 25: a proof line per trade", () => {
  test("each trade's approved line passes", () => {
    assert.equal(drift(spa, SPA), false);
    assert.equal(drift(remodeler, REMODEL), false);
    assert.equal(drift(plumber, F.DEFAULT_PROOF), false);
  });
  test("another trade's line is still flagged", () => {
    assert.equal(drift(plumber, SPA), true);
    assert.equal(drift(spa, REMODEL), true);
  });
  test("a saved line wins, a pool and spa contractor is not a med spa", () => {
    assert.equal(F.forLead(F.resolveInputs({ proof_line_clinic: "My own clinic words." }, ""), spa).proofLine, "My own clinic words.");
    assert.equal(F.tradeKind({ name: "Made-up Pools and Spas", category: "Swimming pool contractor" }), null);
    assert.equal(F.tradeKind({ name: "Made-up Bath Co", category: "Bathroom remodeler" }), "remodeler");
  });
  test("the writer is told the remodeler's email 1 and email 4 words", () => {
    assert.match(F.tradeLines(remodeler, 1), /book the estimate visit/);
    assert.match(F.tradeLines(remodeler, 4), /who handles new estimate requests\? A simple no is fine\./);
    assert.equal(F.tradeLines(plumber, 1), "");
  });
});

describe("item 26: facts saved on the lead count as used", () => {
  const lead = { name: "Made-up Plumbing", site_check: { mentions_24_7: true, facts: [{ key: "x", value: true, evidence: { url: "https://made-up.test", text: "Financing through GreenSky" } }] }, saved_facts: ["Family run since 1987, third generation"] };
  test("a saved fact or a site check fact is enough", () => {
    assert.deepEqual(E.factHits("Your third generation family shop is busy.", lead), []);
    assert.deepEqual(E.factHits("You offer financing, so people call to ask.", lead), []);
  });
  test("an invented fact is still flagged", () => {
    assert.equal(E.factHits("Your award winning showroom is busy.", lead)[0]?.id, "no_saved_fact");
  });
});
