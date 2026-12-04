// P3 run J on Neon dev, every transaction rolled back: followups.list recalculates only the leads that changed since the last
// refresh (a marker in outreach_settings, rows kept whole in follow_ups.row, migration 0026). The list and its counts must be
// exactly what a full rebuild gives. All data is made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "rjf-camp";
let n, fu;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  fu = await import("../../../netlify/functions/lib/sql/followups.ts");
});
after(() => n?.close());

const NOW = new Date("2026-11-30T15:00:00.000Z"); // Monday 30 Nov 2026, 09:00 in Chicago
const LATER = new Date("2026-11-30T18:00:00.000Z");
const NEXT_DAY = new Date("2026-12-01T15:00:00.000Z");
const list = (tx, now, p = {}) => fu.runFollowupAction(tx, "followups.list", p, { now: () => now });
const norm = (r) => r.rows.map((x) => JSON.stringify(Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))))).sort();

async function seed(tx) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign rjf', 'plumber', 'Madeupville, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now() - interval '3 hours', now() - interval '3 hours', '{}')`;
  await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ time_zone: "America/Chicago", follow_up_gaps_email: [3, 8, 15], follow_up_gaps_social: [3, 8, 15] })})
           on conflict (key) do update set data = excluded.data`;
  for (const id of ["rjf-a", "rjf-b", "rjf-c"]) {
    await tx`insert into leads (id, campaign_id, blob_key, name, created_at, updated_at, stop_state, data) values (${id}, ${CID}, ${id}, ${`Made-up Plumbing ${id}`}, now() - interval '3 hours', now() - interval '3 hours', 'none', '{}')`;
    for (const step of [1, 2, 3, 4]) {
      await tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, subject, body_text, step, sequence_total, framework, status, review_status, sent_at, created_at, updated_at, data)
               values (${`${id}-e${step}`}, ${`${id}-e${step}`}, ${CID}, ${id}, ${`owner@${id}.test`}, ${`owner@${id}.test`}, 'plumbing', ${`Made-up email ${step}`}, ${step}, 4, 'four-step',
                       ${step === 1 ? "sent" : "drafted"}, 'ready', ${step === 1 ? "2026-11-04T15:00:00Z" : null}, now() - interval '3 hours', now() - interval '3 hours', '{}')`;
    }
  }
}
const mine = (r) => r.rows.filter((x) => String(x.lead_id).startsWith("rjf-"));

describe("incremental list = full rebuild", () => {
  test("after a new lead, an edited send date, a reply and a skip, the incremental list equals a full rebuild, counts too", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await list(tx, NOW, { full: true }); // the baseline: every stored row is current
      // changes since: each bumps updated_at, as every write path does
      await tx`insert into leads (id, campaign_id, blob_key, name, created_at, updated_at, stop_state, data) values ('rjf-d', ${CID}, 'rjf-d', 'Made-up Plumbing rjf-d', now(), clock_timestamp(), 'none', '{}')`;
      await tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, subject, body_text, step, sequence_total, framework, status, review_status, sent_at, created_at, updated_at, data)
               values ('rjf-d-e1', 'rjf-d-e1', ${CID}, 'rjf-d', 'owner@rjf-d.test', 'owner@rjf-d.test', 'plumbing', 'x', 1, 4, 'four-step', 'sent', 'ready', '2026-11-20T15:00:00Z', now(), clock_timestamp(), '{}')`;
      await tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, subject, body_text, step, sequence_total, framework, status, review_status, sent_at, created_at, updated_at, data)
               values ('rjf-d-e2', 'rjf-d-e2', ${CID}, 'rjf-d', 'owner@rjf-d.test', 'owner@rjf-d.test', 'plumbing', 'x', 2, 4, 'four-step', 'drafted', 'ready', null, now(), clock_timestamp(), '{}')`;
      await tx`update emails set sent_at = '2026-11-10T15:00:00Z', updated_at = clock_timestamp() where id = 'rjf-a-e1'`;
      await tx`update leads set stop_state = 'replied', stop_reason = 'reply', updated_at = clock_timestamp() where id = 'rjf-b'`;
      await tx`insert into follow_up_state (lead_id, channel, blob_key, steps, updated_at) values ('rjf-c', 'email', 'rjf-c/email', ${tx.json({ "2": { skipped: true } })}, clock_timestamp())`;
      const inc = await list(tx, LATER);
      const full = await list(tx, LATER, { full: true });
      assert.deepEqual(norm(inc), norm(full));
      assert.deepEqual(inc.counts, full.counts);
      assert.equal(inc.today, full.today);
      assert.ok(mine(inc).length >= 4, "rows: " + JSON.stringify(mine(inc).map((x) => [x.lead_id, x.channel, x.bucket, x.step_key])));
      assert.equal(mine(inc).find((x) => x.lead_id === "rjf-b").bucket, "stopped");
      assert.ok(mine(inc).find((x) => x.lead_id === "rjf-d"), "the new lead's follow-up appeared");
    });
  });

  test("a lead nothing changed for is not recalculated; only the changed leads are", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await list(tx, NOW, { full: true });
      await tx`update emails set sent_at = '2026-11-10T15:00:00Z', updated_at = clock_timestamp() where id = 'rjf-a-e1'`;
      await list(tx, LATER);
      const fresh = (await tx`select lead_id from follow_ups where computed_at >= ${LATER.toISOString()}::timestamptz order by lead_id`).map((r) => r.lead_id);
      assert.deepEqual(fresh, ["rjf-a"], "only the changed lead was written again");
      const old = (await tx`select count(*)::int as n from follow_ups where computed_at = ${NOW.toISOString()}::timestamptz and lead_id in ('rjf-b', 'rjf-c')`)[0].n;
      assert.equal(old, 2, "the others keep their stored rows");
    });
  });

  test("nothing changed: nothing is written, the list is the same", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      const first = await list(tx, NOW, { full: true });
      const again = await list(tx, LATER);
      assert.equal((await tx`select count(*)::int as n from follow_ups where computed_at >= ${LATER.toISOString()}::timestamptz`)[0].n, 0);
      assert.deepEqual(norm(again), norm(first));
      assert.deepEqual(again.counts, first.counts);
    });
  });
});

describe("when everything is rebuilt", () => {
  test("a new day rebuilds every row (buckets and days late depend on today)", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await list(tx, NOW, { full: true });
      const inc = await list(tx, NEXT_DAY);
      const full = await list(tx, NEXT_DAY, { full: true });
      assert.deepEqual(norm(inc), norm(full));
      assert.equal(inc.today, "2026-12-01");
      assert.equal((await tx`select count(*)::int as n from follow_ups where lead_id like 'rjf-%' and computed_at = ${NEXT_DAY.toISOString()}::timestamptz`)[0].n, mine(inc).length);
    });
  });
  test("changed settings (the gaps) rebuild every row", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await list(tx, NOW, { full: true });
      await tx`update outreach_settings set data = data || ${tx.json({ follow_up_gaps_email: [5, 9, 16] })} where key = 'settings'`;
      const inc = await list(tx, LATER);
      const full = await list(tx, LATER, { full: true });
      assert.deepEqual(norm(inc), norm(full));
      assert.ok(mine(inc).some((x) => x.due_date === "2026-11-09" || x.due_date === "2026-11-10"), "the new gap (5 days after 4 Nov) is used");
    });
  });
  test("stored rows from before this change (no row) are rebuilt, not shown blank", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      const full = await list(tx, NOW, { full: true });
      await tx`update follow_ups set row = null`;
      const again = await list(tx, LATER);
      assert.deepEqual(norm(again), norm(full));
      assert.equal((await tx`select count(*)::int as n from follow_ups where row is null`)[0].n, 0);
    });
  });
  test("no marker yet (the first list after this change) is a full rebuild", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await tx`delete from outreach_settings where key = 'follow_ups_refresh'`;
      const first = await list(tx, NOW);
      const full = await list(tx, NOW, { full: true });
      assert.deepEqual(norm(first), norm(full));
    });
  });
});

describe("write paths keep their own leads current, and keep the whole row", () => {
  test("followups.update stores the worked-out row for its lead; the next list shows the skip without a rebuild", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await list(tx, NOW, { full: true });
      await fu.runFollowupAction(tx, "followups.update", { lead_id: "rjf-a", channel: "email", step_key: "2", op: "skip" }, { now: () => LATER });
      const [r] = await tx`select row from follow_ups where lead_id = 'rjf-a' and channel = 'email'`;
      assert.ok(r.row && r.row.lead_id === "rjf-a", "the row is stored whole");
      assert.equal(r.row.step_key, "3", "email 2 is skipped, so email 3 is next");
      const l = await list(tx, LATER);
      assert.equal(mine(l).find((x) => x.lead_id === "rjf-a").step_key, "3");
    });
  });
});
