// The lines v3.1 added are still in docs/writing-rules.md (now v3.2).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

describe("writing rules v3.1", () => {
  test("email 1 line, clinic proof line, email 4 text and the mid-way channel rule", () => {
    const rules = readFileSync("docs/writing-rules.md", "utf8");
    assert.match(rules, /v3\.2, 11 Dec/);
    for (const text of [
      "Would you like a 2-minute recording of an AI receptionist answering a call like yours?",
      "I've built a demo AI receptionist for a local business. It answers the call, takes the caller's details and books the appointment.",
      "This is my last email. Is there someone else at [Business] who handles new customer calls? A simple no is fine.",
      "A lead mid-way through a social channel finishes that channel first",
    ]) assert.ok(rules.includes(text), text);
  });
});
