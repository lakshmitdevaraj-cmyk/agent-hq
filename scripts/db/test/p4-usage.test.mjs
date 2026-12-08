// P4 part F4 (F29, migration 0032): usage counts land on the day the SERVICE resets, not the app's day.
// Gemini's day resets at midnight Pacific = 1:30 pm IST in winter. All data is made up; counts only.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import "../equiv/ts-ext.mjs";

let us, n, loadError;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  try { us = await import("../../../netlify/functions/lib/usage.ts"); } catch (e) { loadError = e; }
});
after(() => n?.close());
const need = () => { if (loadError) throw new Error(`lib/usage.ts did not load: ${loadError.message}`); };
// 8 Dec 2026, IST is UTC+5:30, Pacific is UTC-8 in December.
const IST = (h, m = 0) => new Date(Date.UTC(2026, 11, 8, h, m) - (5 * 60 + 30) * 60000);

describe("F4 the day of a count is the service's own day", () => {
  test("Gemini: 13:00 IST and 14:00 IST are different days; 13:29 and 13:31 straddle its midnight", () => {
    need();
    assert.equal(us.usageDay("gemini", IST(13, 0)), "2026-12-07", "23:30 Pacific on 7 Dec");
    assert.equal(us.usageDay("gemini", IST(14, 0)), "2026-12-08", "00:30 Pacific on 8 Dec");
    assert.equal(us.usageDay("gemini", IST(13, 29)), "2026-12-07");
    assert.equal(us.usageDay("gemini", IST(13, 31)), "2026-12-08");
  });
  test("the others use UTC (midnight UTC is 5:30 am IST); summer time moves Gemini's reset to 12:30 pm IST", () => {
    need();
    for (const s of ["apify", "agentmail", "deepseek", "neon"]) {
      assert.equal(us.usageDay(s, IST(5, 29)), "2026-12-07", s);
      assert.equal(us.usageDay(s, IST(5, 31)), "2026-12-08", s);
    }
    const summer = (h, m) => new Date(Date.UTC(2026, 6, 8, h, m) - (5 * 60 + 30) * 60000); // 8 Jul: Pacific is UTC-7
    assert.equal(us.usageDay("gemini", summer(12, 29)), "2026-07-07");
    assert.equal(us.usageDay("gemini", summer(12, 31)), "2026-07-08");
  });
  test("in the database: a Gemini call at 13:00 IST and one at 14:00 IST are counted on different days", async () => {
    need();
    await n.callWrite(async (tx) => {
      await us.countUsage(tx, "gemini", { calls: 1, bytes: 100, source: "app", now: IST(13, 0) });
      await us.countUsage(tx, "gemini", { calls: 1, bytes: 100, source: "app", now: IST(14, 0) });
      await us.countUsage(tx, "gemini", { calls: 2, bytes: 50, source: "app", now: IST(14, 5) });
      const rows = await tx`select day::text as day, sum(calls)::int as calls, sum(bytes)::int as bytes from usage_counts where service = 'gemini' and day between '2026-12-07' and '2026-12-08' group by day order by day`;
      assert.deepEqual(rows.map((r) => [r.day, r.calls, r.bytes]), [["2026-12-07", 1, 100], ["2026-12-08", 3, 150]]);
    });
  });
  test("a negative count is not stored (the table refuses it, the function clamps it)", async () => {
    need();
    await n.callWrite(async (tx) => {
      await us.countUsage(tx, "apify", { calls: -5, bytes: -1, now: IST(14, 0) });
      const [r] = await tx`select coalesce(sum(calls), 0)::int as c, coalesce(sum(bytes), 0)::int as b from usage_counts where service = 'apify' and day = '2026-12-08'`;
      assert.deepEqual([r.c, r.b], [0, 0]);
    });
  });
});

describe("F4 counting does not queue", () => {
  test("20 concurrent counted calls (own connections, committed) are not slower than 20 plain selects, and add up exactly", async () => {
    need();
    const { connect } = await import("../env.mjs");
    const sql = connect("dev", { max: 20 });
    const SRC = "test-p4-conc";
    try {
      await sql`delete from usage_counts where source = ${SRC}`;
      await Promise.all(Array.from({ length: 20 }, () => sql`select 1`)); // open all 20 connections first: opening them is not what is measured
      // The baseline is 20 plain `select 1` at the same moment on the same connections: that is what the network and driver cost for 20
      // at once (from the Mac it is far more than one round trip). A counted call that queued would take far longer than that.
      const t0b = Date.now();
      await Promise.all(Array.from({ length: 20 }, () => sql`select 1`));
      const baseline = Date.now() - t0b;
      const t0 = Date.now();
      await Promise.all(Array.from({ length: 20 }, () => sql`select usage_add('gemini', '2026-12-01'::date, 1, 10, ${SRC})`));
      const total = Date.now() - t0;
      const [r] = await sql`select sum(calls)::int c, sum(bytes)::int b, count(*)::int rows from usage_counts where source = ${SRC} and day = '2026-12-01'`;
      assert.equal(r.c, 20, "20 concurrent calls, each counted once"); assert.equal(r.b, 200);
      assert.ok(r.rows > 1, "spread over shards");
      assert.ok(total < baseline * 1.5 + 500, `20 concurrent counted calls took ${total} ms, 20 plain selects took ${baseline} ms: the counts queued`);
    } finally { await sql`delete from usage_counts where source = ${SRC}`; await sql.end(); }
  });
});
