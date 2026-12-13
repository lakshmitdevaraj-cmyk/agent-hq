// Batch 13 Dec, item 10: the repair of connector drafts saved as one-off (scripts/db/fix-connector-oneoff.mjs).
// On alcance-test, every transaction rolled back. All data is made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { fix, counts } from "../fix-connector-oneoff.mjs";

let n;
before(async () => { n = (await import("../equiv/new-path.mjs")).openNew("dev"); });
after(() => n?.close());

const A = "p8-fix-a", B = "p8-fix-b"; // A was drafted as a sequence by the connector; B is a genuine one-off campaign
async function seed(tx) {
  for (const id of [A, B]) {
    await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_framework, default_sequence_total, created_at, updated_at, data)
             values (${id}, ${id}, 'Made-up Campaign', 'plumber', 'Madeupville, TX', 'US', 'America/Chicago', true, 'one-off', 1, now(), now(), '{}')`;
    await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, address, reviews_count, created_at, data)
             values (${`${id}-l`}, ${id}, ${`${id}-l`}, 'Made-up Plumbing', ${`owner@${id}.test`}, ${`owner@${id}.test`}, 'Plumber', '1 Made Up St, Madeupville, TX 77001', 20, now(), '{}')`;
  }
  const mail = (camp, step, status, by) => tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, to_name, subject, body_text, step, sequence_total, framework, status, review_status, review_reasons, written_by, source, sent_at, created_at, updated_at, data)
    values (${`${camp}-e${step}`}, ${`${camp}/e${step}`}, ${camp}, ${`${camp}-l`}, ${`owner@${camp}.test`}, ${`owner@${camp}.test`}, 'Made-up Plumbing', 'calls', 'Hi there, made-up text.', ${step}, ${step}, 'one-off', ${status}, 'ready', '[]'::jsonb, ${by}, ${by === "claude" ? "agent_drafted" : "hand_written"}, ${status === "sent" ? "2027-03-15T15:00:00Z" : null}, now(), now(), '{}')`;
  await mail(A, 1, "sent", "claude");
  await mail(A, 2, "drafted", "claude");
  await mail(B, 1, "drafted", "claude");
}
const withFx = (fn) => n.callWrite(async (tx) => { await seed(tx); return fn(tx); });
const mine = (r) => r.rows.filter((x) => x.campaign_id.startsWith("p8-fix-")).map((x) => x.id);
const state = async (tx) => ({
  emails: (await tx`select id, framework, sequence_total from emails where campaign_id in (${A}, ${B}) order by id`).map((e) => `${e.id}:${e.framework}:${e.sequence_total}`),
  campaigns: (await tx`select id, default_framework, default_sequence_total from campaigns where id in (${A}, ${B}) order by id`).map((c) => `${c.id}:${c.default_framework}:${c.default_sequence_total}`),
});

describe("repairing connector drafts saved as one-off", () => {
  test("a dry run names them and changes nothing", () => withFx(async (tx) => {
    const before = await state(tx);
    const r = await fix(tx);
    assert.deepEqual(mine(r), [`${A}-e1`, `${A}-e2`], "the sequence's drafts and sent email, not the single one-off");
    assert.ok(r.campaigns.some((c) => c.id === A) && !r.campaigns.some((c) => c.id === B));
    assert.deepEqual(await state(tx), before);
    assert.ok(counts(r.rows).includes(`${A} step 1 sent: 1`));
    assert.ok(!counts(r.rows).join(" ").includes("@"), "no addresses");
  }));

  test("apply fixes them and the campaign, so email 2 is planned on day 3", () => withFx(async (tx) => {
    const day = async () => (await tx`select plan_send('2027-03-18'::date, '{}'::text[], ${A}) as p`)[0].p.items.map((i) => i.email_id);
    assert.deepEqual(await day(), [], "before: the follow-up is never planned");
    await fix(tx, { apply: true });
    assert.deepEqual(await state(tx), {
      emails: [`${A}-e1:four-step:4`, `${A}-e2:four-step:4`, `${B}-e1:one-off:1`],
      campaigns: [`${A}:four-step:4`, `${B}:one-off:1`],
    });
    assert.deepEqual(await day(), [`${A}-e2`]);
    assert.equal((await fix(tx)).rows.filter((x) => x.campaign_id === A).length, 0, "running it again finds nothing");
  }));
});
