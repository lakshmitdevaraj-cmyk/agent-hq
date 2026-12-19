// The lines v3.1 added are still in docs/writing-rules.md (now v3.5).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

describe("writing rules v3.1", () => {
  test("email 1 line, clinic proof line, email 4 text and the mid-way channel rule", () => {
    const rules = readFileSync("docs/writing-rules.md", "utf8");
    assert.match(rules, /v3\.5, 15 Dec/);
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

  test("v3.5 (15 Dec): emails follow the app's due dates, with no minimum gap", async () => {
    const rules = readFileSync("docs/writing-rules.md", "utf8");
    for (const text of [
      "**When (15 Dec, Lakshmi):** each email goes on the **due date the app shows**",
      "There is **no minimum gap** between two emails.",
      "| day 3 (the app's due date) |", "| day 8 (the app's due date) |", "| day 15 (the app's due date) |",
      '; "earlier this week" when email 1 went the same week',
      "(Timing is not a check: the app's due date decides, §4.)",
      "- 15 Dec: send timing follows the app's due dates, the TrackUp method.",
    ]) assert.ok(rules.includes(text), text);
    assert.ok(!/\|\s*≥3 weekdays after/.test(rules), "no old gap row left");
    await import("../equiv/ts-ext.mjs");
    const { stepRow } = await import("../../../netlify/functions/lib/writer/rules.ts");
    for (const step of [1, 2, 3, 4]) assert.match(stepRow(rules, step), new RegExp(`Email ${step}`));
  });
});
