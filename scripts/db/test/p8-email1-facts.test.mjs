// Batch 13 Dec, item 34: email 1 (and a first social message) starts from a real saved fact, with a warning when it uses none.
// All data is made up; no model is called (a fake records the prompt); the database test is rolled back.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import "../equiv/ts-ext.mjs";

const lib = "../../../netlify/functions/lib";
let W, S, R, E;
before(async () => {
  W = await import(`${lib}/writer/write.ts`);
  S = await import(`${lib}/writer/social.ts`);
  R = await import(`${lib}/writer/rules.ts`);
  E = await import(`${lib}/writer/evidence.ts`);
});

const LEAD = { name: "Made-up Plumbing", category: "Plumber", address: "1 Made Up St, Madeupville, TX 77001",
  site_check: { checked_at: "2026-12-01", mentions_24_7: true, has_contact_form: true, details: [{ text: "Family run since 2009, tankless water heater specialists" }] } };
const PLAIN = { name: "Made-up Drains", category: "Plumber", address: "2 Made Up St, Madeupville, TX 77001", site_check: {} };
const GENERIC = "Hi there,\n\nWhen crews are out, calls go to voicemail and the caller tries the next company. We set up an assistant that answers.\n\nWould you like a 2-minute recording of an AI receptionist answering a call like yours?";

const promptFor = async (lead) => {
  let user = "";
  await W.writeEmail({ step: 1, lead, previous_steps: [], others: [] }, { rules: R.loadRules(), gemini: async (x) => { user = x.user; return { json: { subject: "calls", body: GENERIC }, model: "fake" }; } });
  return user;
};

describe("the writer's prompt", () => {
  test("names the strongest fact to open with, and joins it to the cost", async () => {
    const p = await promptFor(LEAD);
    assert.match(p, /Open with this fact[^\n]*Family run since 2009/);
    assert.match(p, /"that means"/);
    assert.doesNotMatch(p, /voicemail while crews are out/);
  });
  test("with no saved fact it opens from the trade and town, not the voicemail line", async () => {
    const p = await promptFor(PLAIN);
    assert.match(p, /open from their trade and town/);
    assert.doesNotMatch(p, /Open with this fact|voicemail while crews are out/);
  });
  test("a first social message gets the same", async () => {
    let user = "";
    await S.writeSocialPart({ channel: "facebook", type: "first", key: "message", lead: LEAD, earlier: [] }, { rules: R.loadRules(), gemini: async (x) => { user = x.user; return { json: { message: "Hi there, who takes new calls after hours?" }, model: "fake" }; } });
    assert.match(user, /Open with this fact[^\n]*Family run since 2009/);
    assert.doesNotMatch(user, /voicemail while crews are out/);
  });
});

describe("the warning", () => {
  test("an opening that uses no saved fact is flagged; one that does is not; nothing to use, no flag", () => {
    assert.deepEqual(E.factHits(GENERIC, LEAD).map((h) => [h.id, h.level]), [["no_saved_fact", "soft"]]);
    assert.deepEqual(E.factHits("Hi there,\n\nYou have been family run since 2009, so every missed call matters.", LEAD), []);
    assert.deepEqual(E.factHits("Hi there,\n\nYou offer 24/7 service, so someone has to answer at night.", LEAD), []);
    assert.deepEqual(E.factHits(GENERIC, PLAIN), []);
  });

  test("a saved email 1 gets it from the app's own checks; email 2 does not", async () => {
    const n = (await import("../equiv/new-path.mjs")).openNew("dev");
    after(() => n.close());
    const checks = await import(`${lib}/sql/emailchecks.ts`);
    await n.callWrite(async (t) => {
      await t`insert into campaigns (id, blob_key, name, niche, country, created_at, updated_at, data) values ('p8f-c', 'p8f-c', 'made-up facts', 'plumber', 'US', now(), now(), '{}')`;
      await t`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, address, created_at, data, site_check)
              values ('p8f-l', 'p8f-c', 'p8f-l', ${LEAD.name}, 'owner@p8f.test', 'owner@p8f.test', 'Plumber', ${LEAD.address}, now(), '{}', ${t.json(LEAD.site_check)})`;
      const row = { id: "p8f-e", campaign_id: "p8f-c", lead_id: "p8f-l", to_name: LEAD.name, framework: "four-step", sequence_position: 1, subject: "calls", body_text: GENERIC };
      const one = await checks.codeCheckDraft(t, row);
      assert.ok(one.reasons.some((r) => /saved fact/i.test(r)), one.reasons.join(" | "));
      assert.ok(!one.hard.some((r) => /saved fact/i.test(r)));
      const two = await checks.codeCheckDraft(t, { ...row, sequence_position: 2 });
      assert.ok(!two.reasons.some((r) => /saved fact/i.test(r)));
    });
  });
});
