// P4 part F4 on Neon dev, every transaction rolled back: outreach.usage.read (a read action) and outreach.usage.set_limit (master only).
// Counts and limits only. All data is made up. A real fetch is refused (a paid endpoint is never called to read usage).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
let n, ra, ac, realFetch, fetched;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  ra = await import("../../../netlify/functions/lib/sql/runneractions.ts");
  ac = await import("../../../netlify/functions/lib/sql/access.ts");
  realFetch = globalThis.fetch; fetched = [];
  globalThis.fetch = async (input) => { fetched.push(String(input?.url ?? input)); throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
});
after(() => { globalThis.fetch = realFetch; return n?.close(); });
const NOW = new Date("2026-12-08T10:00:00Z"); // 8 Dec 2026 02:00 Pacific
const read = (tx) => ra.runRunnerAction(tx, "outreach.usage.read", {}, { now: () => NOW });
const set = (tx, p) => ra.runRunnerAction(tx, "outreach.usage.set_limit", p, { now: () => NOW });
const add = (tx, service, day, calls, bytes = 0) => tx`select usage_add(${service}, ${day}::date, ${calls}, ${bytes}, 'p4u-test')`;

describe("F4 usage actions", () => {
  test("access: reading is a read action; saving a limit needs the master key", () => {
    assert.equal(ac.actionClass("outreach.usage.read"), "read");
    assert.equal(ac.actionClass("outreach.usage.set_limit"), "master");
    assert.ok(ra.RUNNER_ACTIONS.includes("outreach.usage.read") && ra.RUNNER_ACTIONS.includes("outreach.usage.set_limit"));
  });
  test("read: today's count on each service's own day, the billing month's count, eight rows, and no outside call without an Apify key", async () => {
    await n.callWrite(async (tx) => {
      await tx`delete from usage_counts`; // this transaction only (rolled back): the made-up counts below are all that exists
      await add(tx, "gemini", "2026-12-07", 4); await add(tx, "gemini", "2026-12-08", 10); await add(tx, "gemini", "2026-12-08", 5);
      await add(tx, "apify", "2026-11-20", 3); await add(tx, "apify", "2026-12-02", 2); await add(tx, "apify", "2026-10-31", 50);
      await set(tx, { service: "gemini", limit: 12 });
      await set(tx, { service: "apify", limit: 20, billing_day: 15 });
      const r = await read(tx);
      const row = (k) => r.rows.find((x) => x.key === k);
      assert.equal(r.rows.length, 8); assert.ok(!r.rows.some((x) => x.key === "deepseek"));
      assert.deepEqual([row("gemini").used, row("gemini").limit, row("gemini").level], [15, 12, "red"], "Gemini's 8 Dec (Pacific) day only");
      assert.equal(row("apify").used, 5, "billing month 15 Nov to 14 Dec: 3 + 2, not the 50 of 31 Oct");
      assert.equal(row("apify").resets_on, "2026-12-15");
      assert.equal(row("neon").link_text, "check on the site");
      assert.equal(fetched.length, 0, "reading usage calls no outside service");
    });
  });
  test("Apify read: with a key the card shows Apify's own USD used and cap (one GET, token in a header, never in the URL); a failed read falls back to our count", async () => {
    await n.callWrite(async (tx) => {
      await tx`delete from usage_counts`;
      await add(tx, "apify", "2026-12-02", 2);
      const seen = [];
      // shape checked against the real answer on 9 Dec 2026 (data.monthlyUsageCycle.endAt, data.limits.maxMonthlyUsageUsd, data.current.monthlyUsageUsd)
      const body = { data: { monthlyUsageCycle: { startAt: "2026-11-20T00:00:00.000Z", endAt: "2026-12-20T23:59:59.999Z" }, limits: { maxMonthlyUsageUsd: 5 }, current: { monthlyUsageUsd: 1.25 } } };
      const good = async (u, init) => { seen.push([String(u), init]); return new Response(JSON.stringify(body), { status: 200 }); };
      const key = "TEST-ONLY-not-an-apify-key-1";
      const was = (await tx`select data from service_config where service = 'apify'`)[0];
      await tx`delete from service_config where service = 'apify'`;
      // no key saved: no call at all, the plan defaults ($5 a month, the 24th)
      let r = await ra.runRunnerAction(tx, "outreach.usage.read", {}, { now: () => NOW, fetch: good });
      assert.equal(seen.length, 0); assert.equal(r.rows.find((x) => x.key === "apify").unit, "USD this month");
      await tx`insert into service_config (service, updated_at, data) values ('apify', now(), ${tx.json({ key })})`;
      r = await ra.runRunnerAction(tx, "outreach.usage.read", {}, { now: () => NOW, fetch: good });
      const a = r.rows.find((x) => x.key === "apify");
      assert.deepEqual([a.used, a.limit, a.unit, a.resets_on], [1.25, 5, "USD this month", "2026-12-21"]);
      assert.equal(seen.length, 1); assert.equal(seen[0][0], "https://api.apify.com/v2/users/me/limits");
      assert.ok(!seen[0][0].includes(key), "the token is not in the URL"); assert.equal(seen[0][1].headers.Authorization, `Bearer ${key}`);
      assert.equal(String(seen[0][1].method ?? "GET").toUpperCase(), "GET");
      for (const bad of [async () => new Response("no", { status: 401 }), async () => { throw new Error("down"); }, async () => new Response("{}", { status: 200 }), async () => new Response(JSON.stringify({ data: { limits: {}, current: {} } }), { status: 200 })]) {
        const f = await ra.runRunnerAction(tx, "outreach.usage.read", {}, { now: () => NOW, fetch: bad });
        const x = f.rows.find((y) => y.key === "apify");
        assert.deepEqual([x.used, x.unit, x.limit, x.resets_on], [null, "USD this month", 5, "2026-12-24"], "a failed or odd read never breaks the card: the plan defaults show");
        assert.ok(!JSON.stringify(f).includes(key), "the token is never in the answer");
      }
      void was;
    });
  });
  test("set_limit: saves a limit and a billing day, clears with null, refuses unknown services and bad numbers", async () => {
    await n.callWrite(async (tx) => {
      await set(tx, { service: "agentmail", limit: 3000 });
      assert.equal((await read(tx)).rows.find((x) => x.key === "agentmail").limit, 3000);
      await set(tx, { service: "agentmail", limit: null });
      const a = (await read(tx)).rows.find((x) => x.key === "agentmail");
      assert.deepEqual([a.limit, a.limit_is_default], [100, true], "back to the published Free default");
      await set(tx, { service: "agentmail_month", limit: 2500 });
      assert.equal((await read(tx)).rows.find((x) => x.key === "agentmail_month").limit, 2500);
      for (const bad of [{ service: "nosuch", limit: 1 }, { service: "gemini", limit: -1 }, { service: "gemini", limit: "many" }, { service: "apify", billing_day: 0 }, { service: "apify", billing_day: 29 }, {}]) {
        await assert.rejects(set(tx, bad), (e) => e.status === 400, JSON.stringify(bad));
      }
    });
  });
  test("counting hooks: Gemini counts every request (a retry too), Apify counts a started run, no key and no network involved", async () => {
    const { realGemini } = await import("../../../netlify/functions/lib/writer/gemini.ts");
    const { realApify } = await import("../../../runner/apify.ts");
    let g = 0, a = 0;
    const bad = async () => new Response("down", { status: 503 });
    const gem = realGemini({ GEMINI_API_KEY: "test" }, bad, { sleep: async () => {}, retries: 2, onCall: () => { g++; } });
    await assert.rejects(gem({ system: "s", user: "u" }));
    assert.equal(g, 3, "1 try + 2 retries = 3 requests against the quota");
    const ok = async () => new Response(JSON.stringify({ data: { id: "run1" } }), { status: 201 });
    const ap = realApify({ APIFY_TOKEN: "test" }, ok, { onStart: () => { a++; } });
    await ap.start({});
    assert.equal(a, 1);
    const refused = async () => new Response("no", { status: 402 });
    await assert.rejects(realApify({ APIFY_TOKEN: "test" }, refused, { onStart: () => { a++; } }).start({}));
    assert.equal(a, 1, "a refused start is not a run");
  });
});
