// P3 run K on Neon dev, every transaction rolled back: followups.list also notices changes in `replies` and `contacts`.
// A bounce or a "no thanks" on an address that two leads share must reach the other lead's row on the next open. All data is made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "rkr-camp", SHARED = "owner@rkr-shared.test";
let n, fu, rp;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  fu = await import("../../../netlify/functions/lib/sql/followups.ts");
  rp = await import("../../../netlify/functions/lib/sql/replies.ts");
});
after(() => n?.close());

const NOW = new Date("2026-11-30T15:00:00.000Z");
const LATER = new Date("2026-11-30T18:00:00.000Z");
const list = (tx, now, p = {}) => fu.runFollowupAction(tx, "followups.list", p, { now: () => now });
const norm = (r) => r.rows.map((x) => JSON.stringify(Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))))).sort();
const row = (r, id) => r.rows.find((x) => x.lead_id === id && x.channel === "email");

async function seed(tx) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign rkr', 'plumber', 'Madeupville, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now() - interval '3 hours', now() - interval '3 hours', '{}')`;
  await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ time_zone: "America/Chicago", follow_up_gaps_email: [3, 8, 15], follow_up_gaps_social: [3, 8, 15] })})
           on conflict (key) do update set data = excluded.data`;
  // a and b share one address; c has its own
  for (const [id, addr] of [["rkr-a", SHARED], ["rkr-b", SHARED], ["rkr-c", "owner@rkr-c.test"]]) {
    await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, created_at, updated_at, stop_state, data)
             values (${id}, ${CID}, ${id}, ${`Made-up Plumbing ${id}`}, ${addr}, ${addr}, now() - interval '3 hours', now() - interval '3 hours', 'none', '{}')`;
    for (const step of [1, 2]) {
      await tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, subject, body_text, step, sequence_total, framework, status, review_status, sent_at, created_at, updated_at, data)
               values (${`${id}-e${step}`}, ${`${id}-e${step}`}, ${CID}, ${id}, ${addr}, ${addr}, 'plumbing', ${`Made-up email ${step}`}, ${step}, 2, 'four-step',
                       ${step === 1 ? "sent" : "drafted"}, 'ready', ${step === 1 ? "2026-11-04T15:00:00Z" : null}, now() - interval '3 hours', now() - interval '3 hours', '{}')`;
    }
  }
}
const recomputed = async (tx, since) => (await tx`select lead_id from follow_ups where computed_at >= ${since.toISOString()}::timestamptz and lead_id like 'rkr-%' order by lead_id`).map((r) => r.lead_id);

describe("replies and contacts reach the next list", () => {
  test("a bounce on a's address, through the real path, stops b's email row on the next open; the list equals a full rebuild", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await list(tx, NOW, { full: true });
      assert.notEqual(row(await list(tx, NOW), "rkr-b")?.bucket, "stopped", "b is live before the bounce");
      await rp.noteBounce(tx, SHARED, "2026-11-30T16:00:00Z", "bounce event");
      const inc = await list(tx, LATER);
      const full = await list(tx, LATER, { full: true });
      assert.equal(row(inc, "rkr-b")?.bucket, "stopped", "b's row follows the bounce");
      assert.equal(row(inc, "rkr-c")?.bucket === "stopped", false, "c, on another address, is untouched");
      assert.deepEqual(norm(inc), norm(full));
    });
  });

  test("an address record (bounced) added with no lead touched: both leads on the address are recalculated, the other lead is not", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await list(tx, NOW, { full: true });
      await tx`insert into contacts (blob_key, kind, email, campaign_id, value) values (${`bounced/${SHARED}`}, 'bounced', ${SHARED}, '', '2026-11-30T16:00:00Z')`;
      await list(tx, LATER);
      assert.deepEqual(await recomputed(tx, LATER), ["rkr-a", "rkr-b"]);
    });
  });

  test("a person's reply from the shared address with no lead touched: both leads on the address are recalculated", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await list(tx, NOW, { full: true });
      await tx`insert into replies (id, blob_key, campaign_id, lead_id, from_address, from_key, subject, body_text, received_at, kind, source, data)
               values ('rkr-r1', 'rkr-r1', ${CID}, null, ${SHARED}, ${SHARED}, 'Re: plumbing', 'No thanks', clock_timestamp(), 'person', 'test', '{}')`;
      await list(tx, LATER);
      assert.deepEqual(await recomputed(tx, LATER), ["rkr-a", "rkr-b"]);
    });
  });

  test("nothing changed in replies or contacts: nothing is recalculated and the marker keeps the address list", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await list(tx, NOW, { full: true });
      await tx`insert into contacts (blob_key, kind, email, campaign_id, value) values (${`bounced/${SHARED}`}, 'bounced', ${SHARED}, '', '2026-11-30T16:00:00Z')`;
      await list(tx, LATER); // sees the new address record once
      const again = new Date("2026-11-30T19:00:00.000Z");
      await list(tx, again);
      assert.deepEqual(await recomputed(tx, again), [], "the second open recalculates nobody");
    });
  });
});
