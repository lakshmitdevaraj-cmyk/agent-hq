// UAT 1 (10 Dec): the free body checks name every item on Lakshmi's list: an "I noticed" opener, a rating or reviews in an email, "your assistant",
// the wrong offer for the step, email 1 too long, a follow-up that does not refer back. All soft ("Check this"), never Blocked. Made-up text only.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
let n, checks, rules;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  checks = await import("../../../netlify/functions/lib/sql/emailchecks.ts");
  rules = await import("../../../netlify/functions/lib/messagerules.ts");
});
after(() => n?.close());
const row = (step, body) => ({ id: "p4bc-x", campaign_id: "p4bc-c", lead_id: null, to_name: "Made-up Plumbing", framework: "four-step", step, subject: "plumbing", body_text: body });
const ALL_BAD = "Hello team. I noticed your 4.8 star rating from 200 reviews. Would your assistant answer your calls? Would you like a number you can call to hear it? " + "Missed calls cost jobs when the crew is out. ".repeat(10);
const CLEAN1 = "Hi there, when the crew is out on a job at Made-up Plumbing, who picks up the phone? Callers try the next company. Would you like a short recording of an assistant answering a call like yours?";

describe("the free body checks flag every item on the list", () => {
  test("one draft with all of them: each is named, none blocks, and it is not Ready", () => n.callWrite(async (tx) => {
    const r = await checks.codeCheckDraft(tx, row(1, ALL_BAD));
    const ids = new Set(r.hits.map((h) => h.id));
    for (const id of ["noticed-opener", "rating-in-email", "your-assistant", "too-long", "offer_step1_wrong"]) assert.ok(ids.has(id), `${id} flagged, got ${[...ids].join(", ")}`);
    assert.equal(r.hard.length, 0, "all of them are soft: Check this, not Blocked");
    assert.equal(r.status, "check");
  }));
  test("a follow-up that does not refer back is flagged (email 2)", () => n.callWrite(async (tx) => {
    const r = await checks.codeCheckDraft(tx, row(2, "Hi there, a new angle on missed calls. Would you like a number you can call to hear it answer for yourself?"));
    assert.ok(r.hits.some((h) => h.id === "no_look_back"));
  }));
  test("a clean email 1 has none of the new flags", () => n.callWrite(async (tx) => {
    const r = await checks.codeCheckDraft(tx, row(1, CLEAN1));
    assert.ok(!r.hits.some((h) => ["noticed-opener", "rating-in-email", "your-assistant", "offer_step1_wrong"].includes(h.id)), r.hits.map((h) => h.id).join(", "));
  }));
  test("a social message: 'I noticed' is flagged, a rating is not (the social rules put it in the first message), and the rules version moved", () => {
    const ids = (t) => rules.checkStep("social_first", t, { channel: "facebook" }).map((h) => h.id);
    assert.ok(ids("I noticed your plumbing crew covers Katy. Who answers when the crew is out?").includes("noticed-opener"));
    assert.ok(!ids("Your 4.8 star rating from 200 reviews says callers trust you. Who answers when the crew is out?").includes("rating-in-email"));
    assert.ok(rules.RULES_VERSION >= 8);
  });
});
