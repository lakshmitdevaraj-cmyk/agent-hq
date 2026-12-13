// UAT 1 (10 Dec): the free body checks name every item on Lakshmi's list: an "I noticed" opener, a rating or reviews in an email, "your assistant",
// the wrong offer for the step, email 1 too long, a follow-up that does not refer back. All soft ("Check this"), never Blocked. Made-up text only.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
    const r = await checks.codeCheckDraft(tx, row(2, "Hi there, a new angle on missed calls. Would you like a number you can call to hear an AI receptionist answer for yourself?"));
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

describe("the social writer prompt follows writing-rules v3, and a Gemini-shaped answer is checked", () => {
  const PROOF = "I've built a demo AI receptionist for a home-service business. It answers the call, takes the caller's details and books the job.";
  const inp = { freeAsset1: "2-minute recording", freeAsset2: "", proofLine: PROOF, namedSources: "", offers: { email1: "2-minute recording", email2: "", email3: "", social: "Want a short recording of it answering a call for [Business]?" } };
  let sq;
  before(async () => { sq = await import("../../../netlify/functions/lib/socialseq.ts"); });
  const GOOD = {
    first: "Hi there, Made-up Plumbing has been serving Katy for years, and a crew that busy is often out on a job when the phone rings. The call goes to voicemail, the caller tries the next company on the list, and that job is gone for good before you even see the missed call. Does that happen to you?",
    follow_up: "Hi there, I messaged you last week about missed calls. " + PROOF + " Want a short recording of it answering a call for Made-up Plumbing?",
    last: "Hi there, this is my last message. Who handles new customer calls? A simple no is fine.",
  };
  test("the prompt says what the rules say", () => {
    const p = sq.socialSeqSystemPrompt(readFileSync("docs/writing-rules.md", "utf8"));
    for (const t of [/NEVER state their rating/, /NEVER open with or use "I noticed"/, /the offer, word for word/, /A simple no is fine\./, /who handles new customer calls/, /refers back/]) assert.match(p, t);
    assert.doesNotMatch(p, /State their rating or review count only/);
    assert.doesNotMatch(p, /never "my own website"/);
    // v3.4 names the old proof lines only to say they are retired.
    for (const line of p.split("\n").filter((l) => /my agency/.test(l))) assert.match(line, /Old text to replace|retired/);
  });
  test("a Gemini-shaped answer that states a rating (and says I noticed) is flagged", () => {
    const bad = { ...GOOD, message: "Hi there, I noticed Made-up Plumbing has a 5.0 rating from 85 Google reviews. When the crew is out the phone goes to voicemail. Does that happen to you?" };
    const out = sq.checkSocialSeq("facebook", { message: bad.message, follow_up: bad.follow_up, last: bad.last }, inp);
    const ids = out.find((c) => c.key === "message").hits.map((h) => h.id);
    assert.ok(ids.includes("rating-mentioned") && ids.includes("noticed-opener"), ids.join(","));
    assert.notEqual(out.find((c) => c.key === "message").status, "ready");
  });
  test("a Gemini-shaped answer that follows the rules passes with no findings", () => {
    const out = sq.checkSocialSeq("facebook", { message: GOOD.first, follow_up: GOOD.follow_up, last: GOOD.last }, inp);
    for (const c of out) assert.deepEqual(c.hits.map((h) => h.id), [], `${c.key}: ${c.hits.map((h) => h.id).join(",")}`);
  });
  test("a draft that still says 'my agency's website' is flagged once Settings holds the v3 proof line, in a follow-up and in an email", async () => {
    const OLD = "Hi there, I messaged you last week about missed calls. I built an assistant for my agency's website that answers home-service owners' questions about missed calls and books a discussion call. Want a 2-minute recording of one answering a call for Made-up Plumbing?";
    const f = sq.checkSocialSeq("facebook", { message: GOOD.first, follow_up: OLD, last: GOOD.last }, inp).find((c) => c.key === "follow_up");
    assert.ok(f.hits.some((h) => h.id === "proof-drift") && f.status === "check", f.hits.map((h) => h.id).join(","));
    const e = rules.checkStep("email3", OLD, { channel: "email", proofLine: PROOF, freeAsset: inp.freeAsset1 });
    assert.ok(e.some((h) => h.id === "proof-drift"));
    assert.ok(!sq.checkSocialSeq("facebook", { message: GOOD.first, follow_up: GOOD.follow_up, last: GOOD.last }, inp).some((c) => c.hits.some((h) => h.id === "proof-drift")));
  });
});
