// Batch 18 Dec, item 16: "Finished: no reply" after email 4 when nothing social is left. Made-up data only.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const ROLLBACK = Symbol("rollback");
const rollback = async (sql, fn) => { try { await sql.begin(async (t) => { await fn(t); throw ROLLBACK; }); } catch (e) { if (e !== ROLLBACK) throw e; } };

let pool, closeDb, c, tr, ctx;
before(async () => {
  const { localVar } = await import("../env.mjs");
  process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
  const client = await import("../../../netlify/functions/lib/db/client.ts");
  pool = client.db(); closeDb = client.closeDb;
  await import("../equiv/new-path.mjs");
  c = await import("../../../netlify/functions/lib/sql/campaigns.ts");
  tr = await import("../../../netlify/functions/lib/sql/tracker.ts");
  ctx = { newId: (() => { let n = 0; return () => `b18t${++n}`; })(), createdBy: null };
});
after(() => closeDb?.());

describe("item 16: finished, or social still to do", () => {
  test("labels and filters", async () => {
    await rollback(pool, async (tx) => {
      const camp = await c.create(tx, { name: "Made-up Campaign 16", query: "made-up plumbers", structured_query: { location: "Pearland, Texas, USA" } }, ctx);
      const ids = ["b18-none", "b18-unsent", "b18-fu", "b18-done"];
      for (const id of ids) {
        await tx`insert into leads (id, campaign_id, name, email, email_key, stop_state) values (${id}, ${camp.id}, ${"Made-up " + id}, ${id + "@made-up.test"}, ${id + "@made-up.test"}, 'none')`;
        await tx`insert into emails (id, campaign_id, lead_id, to_email, to_key, subject, body_text, step, framework, status, sent_at)
                 values (${"e-" + id}, ${camp.id}, ${id}, ${id + "@made-up.test"}, ${id + "@made-up.test"}, 'Made up', 'Made-up body', 4, 'four-step', 'sent', now())`;
      }
      const social = (id, status) => tx`insert into social_messages (id, lead_id, campaign_id, channel, step_key, step, status) values (${"s-" + id}, ${id}, ${camp.id}, 'facebook', 'message', 1, ${status})`;
      await social("b18-unsent", "draft");
      await social("b18-done", "sent");
      await tx`insert into follow_ups (lead_id, channel, campaign_id, step_key, position, due_date) values ('b18-fu', 'instagram', ${camp.id}, 'followup1', 2, current_date + 3)`;
      const list = async (status) => (await tr.list(tx, { campaign_id: camp.id, status })).rows;
      const label = Object.fromEntries((await list("all_good")).map((r) => [r.id, r.status_label]));
      assert.deepEqual(label, { "b18-none": "Finished: no reply", "b18-unsent": "All 4 emails sent, no reply", "b18-fu": "All 4 emails sent, no reply", "b18-done": "Finished: no reply" });
      const got = async (s) => (await list(s)).map((r) => r.id).sort();
      assert.deepEqual(await got("finished"), ["b18-done", "b18-none"]);
      assert.deepEqual(await got("all_4_no_reply"), [...ids].sort());
    });
  });
});
