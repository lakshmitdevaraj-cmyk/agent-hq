// P4 part F1c on Neon dev, every transaction rolled back: a message Lakshmi logs by hand (outreach.social.record_hand) counts in the
// follow-ups list like an app send does, and deleting it takes it back. All data is made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "p4h-camp", LID = "p4h-lead";
let n, fu, so, loadError;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  try { fu = await import("../../../netlify/functions/lib/sql/followups.ts"); so = await import("../../../netlify/functions/lib/sql/social.ts"); } catch (e) { loadError = e; }
});
after(() => n?.close());
const NOW = new Date("2026-11-20T15:00:00.000Z");
let idn = 0;
const sdeps = () => ({ newId: () => `p4h-id-${++idn}`, now: () => NOW });
const list = async (tx) => (await fu.runFollowupAction(tx, "followups.list", { full: true }, { now: () => NOW })).rows?.filter((r) => r.lead_id === LID) ?? [];

async function seed(tx, emailOneSent) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign p4h', 'plumber', 'Madeupville, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now(), now(), '{}')`;
  await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ time_zone: "America/Chicago", follow_up_gaps_email: [3, 8, 15], follow_up_gaps_social: [3, 8, 15], postal_address: "1 Made Up Street" })})
           on conflict (key) do update set data = excluded.data`;
  await tx`insert into leads (id, campaign_id, blob_key, name, created_at, stop_state, do_not_contact, excluded, data) values (${LID}, ${CID}, ${LID}, 'Made-up Plumbing p4h', now(), 'none', false, false, '{}')`;
  for (const step of [1, 2, 3, 4]) {
    await tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, subject, body_text, step, sequence_total, framework, status, review_status, sent_at, created_at, updated_at, data)
             values (${`p4h-e${step}`}, ${`p4h-e${step}`}, ${CID}, ${LID}, 'owner@p4h.test', 'owner@p4h.test', 'plumbing', ${`Made-up email ${step}`}, ${step}, 4, 'four-step',
                     ${step === 1 && emailOneSent ? "sent" : "drafted"}, 'ready', ${step === 1 && emailOneSent ? emailOneSent : null}, now(), now(), '{}')`;
  }
}
const hand = (tx, on, o = {}) => so.runSocialAction(tx, "outreach.social.record_hand", { campaign_id: CID, lead_id: LID, channel: "email", text: "Made-up message I sent from my own mail.", sent_on: on, ...o }, sdeps());

describe("F1c hand-logged touches in follow-ups", () => {
  test("modules load", () => { if (loadError) throw loadError; });

  test("email 1 sent by hand: the follow-up for email 2 appears, and deleting the touch takes it away", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx, null);
      assert.equal((await list(tx)).length, 0, "nothing is due before anything was sent");
      const r = await hand(tx, "2026-11-10");
      const rows = await list(tx);
      assert.equal(rows.length, 1, JSON.stringify(rows.map((x) => [x.step_key, x.due_date])));
      assert.equal(rows[0].step_key, "2"); assert.equal(rows[0].due_date, "2026-11-13");
      await so.runSocialAction(tx, "outreach.touch.delete", { lead_id: LID, touch_id: r.touch_id }, sdeps());
      assert.equal((await list(tx)).length, 0, "the touch is gone, so is the follow-up");
    });
  });

  test("a later hand-logged message moves the due date of the next email", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx, "2026-11-02T15:00:00Z");
      assert.equal((await list(tx))[0].due_date, "2026-11-05");
      await hand(tx, "2026-11-10");
      assert.equal((await list(tx))[0].due_date, "2026-11-13");
    });
  });
});

// F24: Copy / Mark as sent on a social message warns while the lead's emails are still running (it never blocks).
describe("F24 emails_running on the lead's contact state", () => {
  const state = (tx) => so.runSocialAction(tx, "outreach.lead.touches", { campaign_id: CID, lead_id: LID }, sdeps());
  test("drafted or sending emails, or an email follow-up still to come: running", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx, null);
      assert.equal((await state(tx)).emails_running, true, "emails are drafted");
      await tx`update emails set status = 'sent', sent_at = '2026-11-02T15:00:00Z' where lead_id = ${LID} and step = 1`;
      await tx`update emails set status = 'drafted' where lead_id = ${LID} and step > 1`;
      assert.equal((await state(tx)).emails_running, true, "email 1 is out and the next steps are drafted");
    });
  });
  test("nothing left to send: not running (the warning is gone and social may go)", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx, "2026-11-02T15:00:00Z");
      await tx`update emails set status = 'sent', sent_at = '2026-11-02T15:00:00Z' where lead_id = ${LID}`;
      await tx`delete from follow_ups where lead_id = ${LID}`;
      assert.equal((await state(tx)).emails_running, false);
    });
  });
  test("a stopped lead (replied, do not contact) is not running; a lead with no emails is not running", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx, null);
      await tx`update leads set stop_state = 'replied' where id = ${LID}`;
      assert.equal((await state(tx)).emails_running, false);
    });
    await n.callWrite(async (tx) => {
      await seed(tx, null);
      await tx`delete from emails where lead_id = ${LID}`;
      assert.equal((await state(tx)).emails_running, false);
    });
  });
});
