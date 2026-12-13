// Batch 13 Dec, item 10: a draft saved through the connector belongs to the four-email sequence, so its follow-ups are planned
// 3, 8 and 15 days after email 1, and saving it changes nothing about the campaign. On alcance-test, every transaction rolled back.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "p8-seq-camp", LID = "p8-seq-lead";
const DAY = "2027-03-15"; // a Monday
let n, client;
let seq = 0;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  client = await import("../../../netlify/functions/lib/alcance/client.ts");
});
after(() => n?.close());

async function seed(tx) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Sequence Campaign', 'plumber', 'Madeupville, TX', 'US', 'America/Chicago', true, now(), now(), '{}')`;
  await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ time_zone: "America/Chicago", follow_up_gaps_email: [3, 8, 15], postal_address: "1 Made Up Street, Madeupville, TX 77001" })})
           on conflict (key) do update set data = excluded.data`;
  await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, address, reviews_count, created_at, data)
           values (${LID}, ${CID}, ${LID}, 'Made-up Plumbing', 'owner@p8-seq.test', 'owner@p8-seq.test', 'Plumber', '1 Made Up St, Madeupville, TX 77001', 20, now(), '{}')`;
}
const withFx = (fn) => n.callWrite(async (tx) => { await seed(tx); return fn(tx, client.alcance((f) => f(tx), { baseUrl: "https://made-up.test", ownAddresses: [], newId: () => `p8-seq-${++seq}`, agentId: "p8-agent" })); });
const draft = (c, step) => c.createDraft({ campaign_id: CID, lead_id: LID, subject: "calls", body_text: `Hi there,\n\nMade-up text for email ${step}. Would a short recording help?`, sequence_position: step });
const camp = async (tx) => (await tx`select default_framework, default_sequence_total, data from campaigns where id = ${CID}`)[0];
const planned = async (c, day) => (await c.planSend(day, CID)).items.map((i) => i.step);
const ready = (tx) => tx`update emails set review_status = 'ready', review_reasons = '[]'::jsonb, reviewed_by = 'you' where campaign_id = ${CID} and status = 'drafted'`;
const sent = (tx, step, day) => tx`update emails set status = 'sent', sent_at = ${`${day}T15:00:00Z`} where campaign_id = ${CID} and step = ${step}`;

describe("item 10: connector drafts are the four-email sequence", () => {
  test("saved as four-step 1/4 to 4/4, and History says so", () => withFx(async (tx, c) => {
    for (const s of [1, 2, 3, 4]) await draft(c, s);
    const rows = await tx`select step, framework, sequence_total from emails where campaign_id = ${CID} order by step`;
    assert.deepEqual(rows.map((r) => [r.step, r.framework, r.sequence_total]), [1, 2, 3, 4].map((s) => [s, "four-step", 4]));
    const acts = await tx`select summary from activity where details->>'campaign_id' = ${CID}`;
    assert.equal(acts.length, 4);
    assert.ok(acts.every((a) => /\(four-step step [1-4]\/4\)/.test(a.summary)), acts.map((a) => a.summary).join(" | "));
  }));

  test("the campaign's stored sequence and label are not touched", () => withFx(async (tx, c) => {
    const before = await camp(tx);
    await draft(c, 1);
    await draft(c, 1); // a rewrite
    assert.deepEqual(await camp(tx), before);
  }));

  test("follow-ups are planned on day 3, 8 and 15 after email 1, not before", () => withFx(async (tx, c) => {
    for (const s of [1, 2, 3, 4]) await draft(c, s);
    await ready(tx);
    assert.deepEqual(await planned(c, DAY), [1]);
    await sent(tx, 1, DAY);
    for (const [step, early, due] of [[2, "2027-03-17", "2027-03-18"], [3, "2027-03-22", "2027-03-23"], [4, "2027-03-29", "2027-03-30"]]) {
      assert.deepEqual(await planned(c, early), [], `step ${step} is not due on ${early}`);
      assert.deepEqual(await planned(c, due), [step]);
      await sent(tx, step, due);
    }
  }));

  test("a fifth email is refused: the sequence has four", () => withFx(async (tx, c) => {
    await assert.rejects(draft(c, 5), (e) => e.status === 400 && /four/i.test(e.message));
  }));
});
