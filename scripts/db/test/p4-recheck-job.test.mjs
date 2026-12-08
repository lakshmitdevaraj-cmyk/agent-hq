// P4 part C2 (F44) on alcance-test, every transaction rolled back: re-checking old drafts after a rules change is a runner job,
// never part of a list. A list shows the stored verdict and writes nothing, so it opens fast after a rules change; the job
// re-checks the stale unsent drafts in batches (resumable), writes the same verdicts the old list-time check wrote, and
// prints counts only. `outreach.emails.recheck_status` (read only) tells a page how many drafts are waiting.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "p4r-camp", OLD = 3;
const BODY = "Hello Made-up Plumbing team. I noticed your plumbing crew works around Katy. Would you like me to send a short recording of an assistant answering a call?";
const HARD_BODY = "Quick question about your plumbing crew. Would you like me to send a short recording of an assistant answering a call?";
let n, rj, rn, lg, job, em, ra, rules, loadError;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  try {
    rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
    rn = await import("../../../runner/run.ts");
    lg = await import("../../../runner/log.ts");
    job = await import("../../../runner/jobs/recheck.ts");
    em = await import("../../../netlify/functions/lib/sql/emails.ts");
    ra = await import("../../../netlify/functions/lib/sql/runneractions.ts");
    rules = await import("../../../netlify/functions/lib/messagerules.ts");
  } catch (e) { loadError = e; }
});
after(() => n?.close());
const need = () => { if (loadError) throw new Error(`modules did not load: ${loadError.message}`); };
let seq = 0;
async function seed(tx) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign p4r', 'plumber', 'Katy, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now(), now(), '{}')`;
  for (let i = 1; i <= 6; i++) await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, address, reviews_count, created_at, stop_state, data)
    values (${`p4r-l${i}`}, ${CID}, ${`p4r-l${i}`}, ${`Made-up Plumbing ${i}`}, ${`o${i}@madeup-test.com`}, ${`o${i}@madeup-test.com`}, 'Plumber', '1 Made Up St, Katy, TX 77449', 20, now(), 'none', '{}')`;
}
async function draft(tx, i, o = {}) {
  const id = o.id ?? `p4r-e${++seq}`, to = `o${i}@madeup-test.com`;
  await tx`insert into emails ${tx({ id, blob_key: `${CID}/${id}`, campaign_id: CID, lead_id: `p4r-l${i}`, to_email: to, to_key: to, to_name: "Made-up Plumbing", subject: "plumbing",
    body_text: o.body ?? BODY, body_html: "<p>x</p>", sender_name: "Made-up Sender", step: 1, sequence_total: 1, framework: "one-off", status: o.status ?? "drafted",
    review_status: o.review_status ?? "ready", reviewed_by: o.reviewed_by ?? null, review_reasons: o.reasons ? tx.json(o.reasons) : null,
    rules_version: o.version === undefined ? OLD : o.version, is_duplicate: false, created_at: new Date(Date.UTC(2026, 1, 1, 0, 0, ++seq)), updated_at: new Date("2026-02-01T00:00:00Z"), data: tx.json({}) })}`;
  return id;
}
const row = async (tx, id) => (await tx`select * from emails where id = ${id}`)[0];
const runJob = (tx, lines, batch) => rn.runOnce(tx, { by: "mac", kinds: ["recheck_drafts"], out: (s) => lines.push(s), handlers: { recheck_drafts: job.recheckDrafts({ batchSize: batch }) } });

describe("F44: re-check old drafts after a rules change", () => {
  test("modules load", () => need());

  test("a list shows the stored verdict and writes nothing (opens fast after a rules change)", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      const bad = await draft(tx, 1, { body: HARD_BODY, review_status: "ready" });
      const before = await row(tx, bad);
      const list = await em.list(tx, { campaign_id: CID });
      const shown = list.find((e) => e.id === bad);
      assert.equal(shown.review_status, "ready", "the stored verdict, not a fresh one");
      assert.deepEqual(await row(tx, bad), before, "the list changed nothing");
    });
  });

  test("the job re-checks stale unsent drafts in batches: hard hit blocked, clean one stamped, a code-check block the new rules lift goes to Check this; current and sent rows untouched", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      const bad = await draft(tx, 1, { body: HARD_BODY, review_status: "ready" });
      const clean = await draft(tx, 2, { review_status: "check", version: null });
      const lifted = await draft(tx, 3, { review_status: "blocked", reviewed_by: "code checks", reasons: ["old rule hit"] });
      const current = await draft(tx, 4, { body: HARD_BODY, review_status: "ready", version: rules.RULES_VERSION });
      const sent = await draft(tx, 5, { body: HARD_BODY, status: "sent", review_status: "ready" });
      const keep = [await row(tx, current), await row(tx, sent)];
      await tx`delete from runner_jobs where kind = 'recheck_drafts' and status = 'queued'`;   // this transaction only: a job someone else queued must not be the one runOnce claims
      const j = await rj.enqueue(tx, { kind: "recheck_drafts", payload: { campaign_id: CID } });
      const lines = [];
      const res = await runJob(tx, lines, 2);                       // 3 stale rows, batches of 2
      assert.equal(res.status, "done");
      const jr = (await tx`select * from runner_jobs where id = ${j.id}`)[0];
      assert.equal(jr.progress_total, 3); assert.equal(jr.progress_done, 3);
      const b = await row(tx, bad);
      assert.deepEqual([b.review_status, b.reviewed_by, b.rules_version], ["blocked", "code checks", rules.RULES_VERSION]);
      assert.equal((await row(tx, clean)).rules_version, rules.RULES_VERSION);
      assert.equal((await row(tx, clean)).review_status, "check");
      const l = await row(tx, lifted);
      assert.deepEqual([l.review_status, l.reviewed_by, l.rules_version], ["check", null, rules.RULES_VERSION]);
      assert.deepEqual([await row(tx, current), await row(tx, sent)], keep);
      for (const x of lines) assert.deepEqual(lg.leaks(x), [], x);
    });
  });

  test("repeatable: a second job finds nothing to do (a job with no campaign id walks every campaign; not run here, alcance-test holds hundreds of imported drafts)", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      await draft(tx, 1); await draft(tx, 2);
      await tx`delete from runner_jobs where kind = 'recheck_drafts' and status = 'queued'`;   // this transaction only (rolled back)
      const first = await rj.enqueue(tx, { kind: "recheck_drafts", payload: { campaign_id: CID } });
      const res = await runJob(tx, [], 1);
      assert.equal(res.status, "done");
      assert.equal((await tx`select count(*)::int c from emails where campaign_id = ${CID} and rules_version is distinct from ${rules.RULES_VERSION}`)[0].c, 0);
      const second = await rj.enqueue(tx, { kind: "recheck_drafts", payload: { campaign_id: CID } });
      await runJob(tx, [], 1);
      assert.equal((await tx`select progress_total from runner_jobs where id = ${second.id}`)[0].progress_total, 0);
      assert.ok(first.id);
    });
  });

  test("recheck_status (read only): how many drafts wait, and whether a job is already queued or running", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      await draft(tx, 1); await draft(tx, 2); await draft(tx, 3, { version: rules.RULES_VERSION });
      const a = await ra.runRunnerAction(tx, "outreach.emails.recheck_status", { campaign_id: CID }, { env: {} });
      assert.equal(a.stale, 2); assert.equal(a.job, null);
      await rj.enqueue(tx, { kind: "recheck_drafts", payload: { campaign_id: CID } });
      const b = await ra.runRunnerAction(tx, "outreach.emails.recheck_status", { campaign_id: CID }, { env: {} });
      assert.equal(b.job.status, "queued");
    });
  });

  test("the status action is a read action; recheck_drafts is an allowed kind", async () => {
    need();
    const ac = await import("../../../netlify/functions/lib/sql/access.ts");
    assert.equal(ac.actionClass("outreach.emails.recheck_status"), "read");
    assert.ok(ra.RUNNER_KINDS.includes("recheck_drafts"));
  });
});
