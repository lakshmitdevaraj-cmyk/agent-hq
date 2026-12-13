// Writing rules v3 (9 Dec): the new proof line, the offer of each step (editable in Settings > Writing), the drift check for old
// proof lines, and the writers reading Settings. Made-up business only; every transaction rolled back; the writer is a fake.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const PROOF = "I've built a demo AI receptionist for a home-service business. It answers the call, takes the caller's details and books the job.";
const V2 = "I built an assistant for my own website that answers home-service owners' questions about missed calls and books a discussion call.";
const V1 = "I built an assistant for my agency's website that answers home-service owners' questions about missed calls and books a discussion call.";
const BIZ = "Made-up Plumbing";
const E1 = `Hi there,\n\nYour crews cover the whole town. Calls that land while you are on a job often go to the next company. I help plumbers keep those calls.\n\nWould you like a 2-minute recording of an AI receptionist answering a call like yours?`;
const E2 = "Hi there,\n\nI wrote to you last week about missed calls.\n\nWould you like a number you can call to hear an AI receptionist answer for yourself?";
const E3 = `Hi there,\n\n${PROOF}\n\nWould it help if I made a short recording of it answering as ${BIZ}?`;
const E4 = "Hi there,\n\nThis is my last email. Is someone else the right person for new calls? A simple no is fine.";
const SOCIAL_FOLLOW = `Hi there, I messaged you last week about missed calls. ${PROOF} Want a short recording of it answering a call for ${BIZ}?`;

let n, O, F, R, C, W, S, checks, social;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  const lib = "../../../netlify/functions/lib";
  O = await import(`${lib}/offers.ts`);
  F = await import(`${lib}/fourstep.ts`);
  R = await import(`${lib}/messagerules.ts`);
  C = await import(`${lib}/writer/checks.ts`);
  W = await import(`${lib}/writer/write.ts`);
  S = await import(`${lib}/socialseq.ts`);
  social = await import(`${lib}/writer/social.ts`);
  checks = await import(`${lib}/sql/emailchecks.ts`);
});
after(() => n?.close());
const ids = (hits) => hits.map((h) => h.id);
const offerIds = (hits) => ids(hits).filter((i) => /^offer|no_look_back|proof-drift|call-ask/.test(i ?? ""));

describe("defaults", () => {
  test("the built-in proof line and the four offers are the v3 texts", () => {
    const inp = F.resolveInputs({}, BIZ);
    assert.equal(F.DEFAULT_PROOF, PROOF);
    assert.equal(inp.proofLine, PROOF);
    assert.equal(inp.offers.email3, "Would it help if I made a short recording of it answering as [Business]?");
    assert.equal(inp.offers.social, "Want a short recording of it answering a call for [Business]?");
    assert.equal(inp.offers.email2, "Would you like a number you can call to hear an AI receptionist answer for yourself?");
    assert.equal(inp.offers.email1, "Would you like a 2-minute recording of an AI receptionist answering a call like yours?");
  });
  test("a saved proof line that is only an old default counts as unsaved; her own words are kept", () => {
    assert.equal(F.resolveInputs({ proof_line: V2 }, BIZ).proofLine, PROOF);
    assert.equal(F.resolveInputs({ proof_line: V1 }, BIZ).proofLine, PROOF);
    assert.equal(F.resolveInputs({ proof_line: "My own words." }, BIZ).proofLine, "My own words.");
  });
});

describe("each step's offer is compared with the saved text", () => {
  const hitsOf = (step, body, offers) => C.offerHits(step, body, offers);
  test("the v3 drafts pass", () => {
    for (const [step, body] of [[1, E1], [2, E2], [3, E3], [4, E4]]) assert.deepEqual(ids(hitsOf(step, body)), [], `email ${step}`);
  });
  test("a wrong offer is flagged, and new Settings wording changes what passes", () => {
    assert.ok(ids(hitsOf(3, E2)).includes("offer_step3"));
    assert.ok(ids(hitsOf(4, E3)).includes("offer_step4"));
    const offers = { ...O.DEFAULT_OFFERS, email3: "Shall I record it answering for [Business]?" };
    assert.ok(ids(hitsOf(3, E3, offers)).includes("offer_step3"));
    assert.deepEqual(ids(hitsOf(3, `Hi there,\n\nShall I record it answering for ${BIZ}?`, offers)), []);
  });
  test("social: only the follow-up offers, with the saved text", () => {
    assert.deepEqual(ids(social.socialOfferHits("follow_up", SOCIAL_FOLLOW)), []);
    assert.ok(ids(social.socialOfferHits("follow_up", "Hi there, want a 2-minute recording of one answering a call for Made-up Plumbing?")).includes("offer_follow_up"));
    assert.ok(ids(social.socialOfferHits("last", SOCIAL_FOLLOW)).includes("offer_not_here"));
  });
});

describe("the proof line and old proof lines", () => {
  const ctx = { proofLine: PROOF, businessName: BIZ, channel: "email", earlierChars: [400, 300] };
  test("the new proof line raises nothing in email 3 or the social follow-up", () => {
    assert.deepEqual(R.checkStep("email3", E3, { ...ctx, freeAsset: "x" }).filter((h) => h.id !== "no-asset-ask").map((h) => h.id), []);
    assert.deepEqual(R.checkStep("social_follow_up", SOCIAL_FOLLOW, { channel: "facebook", proofLine: PROOF, freeAsset: "x", earlierChars: [500] }).map((h) => h.id), []);
  });
  test("website chatbot wording is Check this, not Blocked", () => {
    for (const old of [V1, V2]) {
      const hits = R.checkStep("email3", E3.replace(PROOF, old), { ...ctx, freeAsset: "x" });
      assert.ok(ids(hits).includes("proof-drift"), old);
      assert.equal(R.statusOf(hits).status, "check", `${old}: ${JSON.stringify(ids(hits))}`);
    }
  });
  test("the rules version moved", () => assert.ok(R.RULES_VERSION >= 11));
});

describe("the writers use Settings", () => {
  test("backup email writer: Settings offer and proof line are in the request", async () => {
    const asked = [];
    const gemini = async ({ user }) => { asked.push(user); return { json: { subject: "calls", body: E3 }, model: "fake" }; };
    const inputs = F.resolveInputs({ offer_email3: "Would it help if I made a short recording of it answering as [Business]?" }, BIZ);
    await W.writeEmail({ step: 3, lead: { name: BIZ }, previous_steps: [], others: [] }, { gemini, rules: "no table here", inputs });
    assert.ok(asked[0].includes(PROOF));
    assert.ok(asked[0].includes(`Would it help if I made a short recording of it answering as ${BIZ}?`));
    assert.equal(asked.length, 1, "a good draft is not sent back");
  });
  test("social prompts offer the Settings follow-up text", () => {
    const inp = F.resolveInputs({ offer_social: "Fancy hearing it answer for [Business]?" }, BIZ);
    const p = S.socialSeqUserPrompt("facebook", { name: BIZ, greeting: "Hi there", city: "", trade: "plumbing", details: [], facts: [] }, inp, "x");
    assert.match(p, /FREE THING \(offered in the follow-up\): Fancy hearing it answer for Made-up Plumbing\?/);
    assert.doesNotMatch(S.socialSeqSystemPrompt(""), /2-minute recording/);
  });
  test("docs/writing-rules.md is v3 and carries the same texts", () => {
    const rules = readFileSync("docs/writing-rules.md", "utf8");
    assert.match(rules, /v3\.4, 13 Dec/);
    assert.ok(rules.includes("Would you like a number you can call to hear an AI receptionist answer for yourself?"));
    assert.ok(rules.includes(PROOF));
    assert.ok(rules.includes("Want a short recording of it answering a call for [Business]?"));
    // v3.4 quotes the old website line only as retired or as a lesson.
    for (const line of rules.split("\n").filter((l) => l.includes("my own website"))) assert.match(line, /Old text to replace|retired|^- 9 Dec/);
  });
});

describe("re-check of unsent drafts", () => {
  test("a Ready draft with the old proof line becomes Check this once", () => n.callWrite(async (tx) => {
    await tx`insert into campaigns (id, blob_key, name, niche, country, created_at, updated_at, data) values ('p5w-c', 'p5w-c', 'made-up v3', 'plumber', 'US', now(), now(), '{}')`;
    await tx`insert into emails (id, blob_key, campaign_id, to_name, to_email, subject, body_text, status, framework, step, review_status, rules_version, sequence_total, created_at, updated_at, data)
             values ('p5w-e', 'p5w-c/p5w-e', 'p5w-c', ${BIZ}, 'x@example.test', 'calls', ${E3.replace(PROOF, V2)}, 'drafted', 'four-step', 3, 'ready', 10, 4, now(), now(), '{}')`;
    const rows = (await tx`select *, step as sequence_position from emails where id = 'p5w-e'`).map((r) => ({ ...r }));
    await checks.recheckStaleDrafts(tx, rows);
    const [e] = await tx`select review_status, rules_version from emails where id = 'p5w-e'`;
    assert.equal(e.review_status, "check");
    assert.equal(e.rules_version, R.RULES_VERSION);
  }));
});
