// P4 (migration 0031) on alcance-test, every transaction rolled back: the change number moves only when rows REALLY changed.
// Opening Follow-ups twice, a job claim with nothing queued or paused, and updates that change nothing leave it where it was;
// a real insert, update or delete moves it. All data is made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "p4c-camp";
let n, fu, rj;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  fu = await import("../../../netlify/functions/lib/sql/followups.ts");
  rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
});
after(() => n?.close());
const NOW = new Date("2026-11-30T15:00:00.000Z");
const list = (tx) => fu.runFollowupAction(tx, "followups.list", {}, { now: () => NOW });

async function seed(tx) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign p4c', 'plumber', 'Madeupville, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now() - interval '3 hours', now() - interval '3 hours', '{}')`;
  await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ time_zone: "America/Chicago", follow_up_gaps_email: [3, 8, 15], follow_up_gaps_social: [3, 8, 15] })})
           on conflict (key) do update set data = excluded.data`;
  for (const id of ["p4c-a", "p4c-b"]) {
    await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, created_at, updated_at, stop_state, data)
             values (${id}, ${CID}, ${id}, ${`Made-up Plumbing ${id}`}, ${`${id}@p4c.test`}, ${`${id}@p4c.test`}, now() - interval '3 hours', now() - interval '3 hours', 'none', '{}')`;
    await tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, subject, body_text, step, sequence_total, framework, status, review_status, sent_at, created_at, updated_at, data)
             values (${`${id}-e1`}, ${`${id}-e1`}, ${CID}, ${id}, ${`${id}@p4c.test`}, ${`${id}@p4c.test`}, 'plumbing', 'Made-up email', 1, 2, 'four-step', 'sent', 'ready', '2026-11-04T15:00:00Z', now() - interval '3 hours', now() - interval '3 hours', '{}')`;
  }
}

describe("the change number moves only on a real change", () => {
  test("opening Follow-ups twice does not move it (the refresh marker is bookkeeping)", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      const a = await rj.changeNumber(tx);
      await list(tx);
      const b = await rj.changeNumber(tx);
      await list(tx);
      const c = await rj.changeNumber(tx);
      assert.equal(b, a, "first open (full rebuild)");
      assert.equal(c, a, "second open");
      const [m] = await tx`select 1 from outreach_settings where key = 'follow_ups_refresh'`;
      assert.ok(m, "the marker really was written");
    });
  });

  test("claiming with nothing queued or paused, and waking nothing, does not move it", async () => {
    await n.callWrite(async (tx) => {
      const a = await rj.changeNumber(tx);
      assert.equal(await rj.claim(tx, { by: "mac", kinds: ["zz_p4c_none"] }), null);
      assert.equal(await rj.claim(tx, { by: "mac", kinds: ["zz_p4c_none"] }), null);
      assert.equal(await rj.changeNumber(tx), a);
    });
  });

  test("an update that changes nothing, or touches no row, does not move it; a real update, insert and delete do", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      const a = await rj.changeNumber(tx);
      await tx`update leads set name = name where id = 'p4c-a'`;
      await tx`update leads set name = 'x' where id = 'no-such-lead'`;
      await tx`update emails set status = status where lead_id = 'p4c-a'`;
      await tx`delete from emails where id = 'no-such-email'`;
      await tx`insert into outreach_settings (key, data) values ('follow_ups_refresh', '{}') on conflict (key) do update set data = '{"at":"x"}'`;
      assert.equal(await rj.changeNumber(tx), a, "nothing really changed");
      await tx`update leads set name = 'Made-up Plumbing renamed' where id = 'p4c-a'`;
      const b = await rj.changeNumber(tx);
      assert.ok(b > a, "update");
      await tx`insert into leads (id, campaign_id, blob_key, name, created_at, updated_at, stop_state, data) values ('p4c-c', ${CID}, 'p4c-c', 'Made-up c', now(), now(), 'none', '{}')`;
      const c = await rj.changeNumber(tx);
      assert.ok(c > b, "insert");
      await tx`delete from leads where id = 'p4c-c'`;
      assert.ok((await rj.changeNumber(tx)) > c, "delete");
      const d = await rj.changeNumber(tx);
      await tx`update outreach_settings set data = data || '{"p4c":1}' where key = 'settings'`;
      assert.ok((await rj.changeNumber(tx)) > d, "a real Settings change still counts");
    });
  });

  test("adding a job moves it once; taking it (a real change of the row) moves it; an unchanged progress write does not", async () => {
    await n.callWrite(async (tx) => {
      const a = await rj.changeNumber(tx);
      const j = await rj.enqueue(tx, { kind: "zz_p4c", payload: {} });
      const b = await rj.changeNumber(tx);
      assert.ok(b > a);
      await rj.claim(tx, { by: "mac", kinds: ["zz_p4c"] });
      assert.ok((await rj.changeNumber(tx)) > b);
      await tx`update runner_jobs set status = status where id = ${j.id}`;
      const c = await rj.changeNumber(tx);
      await tx`update runner_jobs set status = status where id = ${j.id}`;
      assert.equal(await rj.changeNumber(tx), c);
    });
  });
});
