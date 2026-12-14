// The lines v3.1 added are still in docs/writing-rules.md (now v3.4).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

describe("writing rules v3.1", () => {
  test("email 1 line, clinic proof line, email 4 text and the mid-way channel rule", () => {
    const rules = readFileSync("docs/writing-rules.md", "utf8");
    assert.match(rules, /v3\.4, 13 Dec/);
    for (const text of [
      "Would you like a 2-minute recording of an AI receptionist answering a call like yours?",
      "I've built a demo AI receptionist for a local business. It answers the call, takes the caller's details and books the appointment.",
      "This is my last email.<br><br>Is there someone else at [Business] who handles new customer calls? A simple no is fine.",
      "a lead mid-way through Instagram/Facebook messages finishes that channel first",
    ]) assert.ok(rules.includes(text), text);
  });

  test("v3.4 keeps the rules only the app's writers need, and the proof line is still found", async () => {
    const rules = readFileSync("docs/writing-rules.md", "utf8");
    assert.match(rules, /### How each social message is written/);
    assert.match(rules, /saved in the app under Settings > Writing/);
    await import("../equiv/ts-ext.mjs");
    const { proofLine } = await import("../../../netlify/functions/lib/writer/rules.ts");
    assert.equal(proofLine(rules), "I've built a demo AI receptionist for a home-service business. It answers the call, takes the caller's details and books the job.");
  });
});
