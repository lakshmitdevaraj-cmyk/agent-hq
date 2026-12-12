import test from "node:test";
import assert from "node:assert/strict";
import { emailIconState } from "../../../src/lib/emailIcon.ts";
test("coloured with the address when the lead has an email", () => {
  assert.deepEqual(emailIconState("owner@madeup-test.com", false), { state: "has", label: "owner@madeup-test.com (click to copy)" });
});
test("grey when there is none (empty, blank, null)", () => {
  for (const v of [null, undefined, "", "   "]) assert.deepEqual(emailIconState(v, false), { state: "none", label: "No email address" });
});
test("red when it bounced, and the tooltip still shows the address", () => {
  assert.deepEqual(emailIconState("owner@madeup-test.com", true), { state: "bounced", label: "Bounced: owner@madeup-test.com (click to copy)" });
  assert.equal(emailIconState("", true).state, "bounced");
});
