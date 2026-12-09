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
    for (const id of ["noticed-opener", "rating-mentioned", "your-assistant", "too-long", "offer_step1_wrong"]) assert.ok(ids.has(id), `${id} flagged, got ${[...ids].join(", ")}`);
    assert.equal(r.hard.length, 0, "all of them are soft: Check this, not Blocked");
    assert.equal(r.status, "check");
  }));
  test("a follow-up that does not refer back is flagged (email 2)", () => n.callWrite(async (tx) => {
    const r = await checks.codeCheckDraft(tx, row(2, "Hi there, a new angle on missed calls. Would you like a number you can call to hear it answer for yourself?"));
    assert.ok(r.hits.some((h) => h.id === "no_look_back"));
  }));
  test("a clean email 1 has none of the new flags", () => n.callWrite(async (tx) => {
    const r = await checks.codeCheckDraft(tx, row(1, CLEAN1));
    assert.ok(!r.hits.some((h) => ["noticed-opener", "rating-mentioned", "your-assistant", "offer_step1_wrong"].includes(h.id)), r.hits.map((h) => h.id).join(", "));
  }));
  test("a social message gets the same checks: 'I noticed', a rating or reviews, 'your assistant', a follow-up that does not refer back, a new offer in the last message", () => {
    const ids = (kind, t) => rules.checkStep(kind, t, { channel: "facebook", freeAsset1: "a short recording" }).map((h) => h.id);
    assert.ok(ids("social_first", "I noticed your plumbing crew covers Katy. Who answers when the crew is out?").includes("noticed-opener"));
    assert.ok(ids("social_first", "Your 5.0 rating from 85 Google reviews says callers trust you. Who answers when the crew is out?").includes("rating-mentioned"), "a rating in a social message is flagged now");
    assert.ok(ids("social_first", "Who answers when your assistant is busy and the crew is out?").includes("your-assistant"));
    assert.ok(!ids("social_first", "Who answers when the crew is out on a job?").some((x) => ["noticed-opener", "rating-mentioned", "your-assistant"].includes(x)), "a clean one has none");
    assert.ok(ids("social_follow_up", "A new angle: callers try the next company. Would you like a short recording?").includes("no_look_back"));
    assert.ok(!ids("social_follow_up", "I messaged you last week about missed calls. Would you like a short recording?").includes("no_look_back"));
    assert.ok(ids("social_last", "This is my last message. Would you like a short recording of an assistant answering? Who is the right person?").includes("new-offer"));
    assert.ok(rules.RULES_VERSION >= 8);
  });
});
