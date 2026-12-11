// UAT round 4, B3: what the row links need from the database (every write rolled back; made-up names).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { emptyWorld } from "./empty-world.mjs";

const ROLLBACK = Symbol("rollback");
let c, em, td, sql, closeDb;
async function inTx(fn) {
  try { await sql.begin(async (tx) => { await emptyWorld(tx); await fn(tx); throw ROLLBACK; }); } catch (e) { if (e !== ROLLBACK) throw e; }
}
const newId = () => "u7-" + Math.random().toString(36).slice(2, 11);

before(async () => {
  const { localVar } = await import("../env.mjs");
  process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
  const client = await import("../../../netlify/functions/lib/db/client.ts");
  sql = client.db(); closeDb = client.closeDb;
  await import("../equiv/new-path.mjs");
  c = await import("../../../netlify/functions/lib/sql/campaigns.ts");
  em = await import("../../../netlify/functions/lib/sql/emails.ts");
  td = await import("../../../netlify/functions/lib/sql/today.ts");
});
after(() => closeDb?.());

async function world(tx) {
  const cp = await c.create(tx, { name: "Sample Plumbing Campaign", query: "sample plumbers", structured_query: { location: "Pearland, Texas, USA" } }, { newId, createdBy: null });
  for (const id of ["u7-a", "u7-b"]) {
    await tx`insert into leads (id, campaign_id, name, email, email_key, category, stop_state, data) values (${id}, ${cp.id}, ${`Sample ${id}`}, null, null, 'Plumber', 'none', ${tx.json({})})`;
    await tx`insert into emails (id, blob_key, campaign_id, lead_id, subject, body_text, step, sequence_total, framework, status, created_at, updated_at, data)
      values (${`${id}-e1`}, ${`${cp.id}/${id}-e1`}, ${cp.id}, ${id}, 'sample', 'Sample body', 1, 1, 'one-off', 'drafted', now(), now(), ${tx.json({})})`;
  }
  return cp.id;
}

test("the lead panel asks for one lead's emails and gets only those", () => inTx(async (tx) => {
  const campaign_id = await world(tx);
  assert.equal((await em.list(tx, { campaign_id })).length, 2);
  assert.deepEqual((await em.list(tx, { campaign_id, lead_id: "u7-b" })).map((e) => e.lead_id), ["u7-b"]);
}));

test("a social message on Today carries its campaign's name", () => inTx(async (tx) => {
  const campaign_id = await world(tx);
  await tx`insert into social_messages ${tx({ id: "u7-a:message", record_id: "u7-a", campaign_id, lead_id: "u7-a", channel: "facebook", step_key: "message", step: 1, body: "Sample message", status: "drafted", review_status: "ready", data: tx.json({}) })}`;
  const today = await td.runTodayAction(tx, "outreach.today", {}, { ownAddresses: [] });
  assert.deepEqual(today.social.ready.map((r) => [r.lead_id, r.channel, r.campaign_name]), [["u7-a", "facebook", "Sample Plumbing Campaign"]]);
}));
