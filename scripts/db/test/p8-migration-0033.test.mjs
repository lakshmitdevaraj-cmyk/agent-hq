// Migration 0033 (batch 13 Dec, item 14): a job may be taken by the Netlify fallback, and a job may keep a little state
// (ids only, to resume). On alcance-test, every transaction rolled back.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

let n, rj;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
});
after(() => n?.close());
const K = "zz_test";

describe("0033: netlify as a worker", () => {
  test("netlify may claim a job, and the job's state starts empty and keeps what is written", async () => {
    await n.callWrite(async (tx) => {
      await rj.enqueue(tx, { kind: K, payload: { n: 1 } });
      const c = await rj.claim(tx, { by: "netlify", kinds: [K] });
      assert.equal(c.taken_by, "netlify");
      const [r] = await tx`select state from runner_jobs where id = ${c.id}`;
      assert.deepEqual(r.state, {});
      await tx`update runner_jobs set state = ${tx.json({ apify_run_id: "abc123" })} where id = ${c.id}`;
      assert.equal((await tx`select state->>'apify_run_id' as v from runner_jobs where id = ${c.id}`)[0].v, "abc123");
    });
  });
  test("an unknown worker is still refused, by the code and by the table", async () => {
    await n.callWrite(async (tx) => {
      await assert.rejects(rj.claim(tx, { by: "heroku", kinds: [K] }), (e) => e.status === 400);
      const j = await rj.enqueue(tx, { kind: K, payload: { n: 2 } });
      await assert.rejects(tx.savepoint((sp) => sp`update runner_jobs set taken_by = 'heroku' where id = ${j.id}`), /check constraint/);
    });
  });
});
