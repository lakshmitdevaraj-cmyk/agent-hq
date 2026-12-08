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
  test("read: today's count on each service's own day, the billing month's count, eight rows, and no outside call", async () => {
    await n.callWrite(async (tx) => {
      await tx`delete from usage_counts`; // this transaction only (rolled back): the made-up counts below are all that exists
      await add(tx, "gemini", "2026-12-07", 4); await add(tx, "gemini", "2026-12-08", 10); await add(tx, "gemini", "2026-12-08", 5);
      await add(tx, "apify", "2026-11-20", 3); await add(tx, "apify", "2026-12-02", 2); await add(tx, "apify", "2026-10-31", 50);
      await set(tx, { service: "gemini", limit: 12 });
      await set(tx, { service: "apify", limit: 20, billing_day: 15 });
      const r = await read(tx);
      const row = (k) => r.rows.find((x) => x.key === k);
      assert.equal(r.rows.length, 8);
      assert.deepEqual([row("gemini").used, row("gemini").limit, row("gemini").level], [15, 12, "red"], "Gemini's 8 Dec (Pacific) day only");
      assert.equal(row("apify").used, 5, "billing month 15 Nov to 14 Dec: 3 + 2, not the 50 of 31 Oct");
      assert.equal(row("apify").resets_on, "2026-12-15");
      assert.equal(row("neon").link_text, "check on the site");
      assert.equal(fetched.length, 0, "reading usage calls no outside service");
    });
  });
  test("set_limit: saves a limit and a billing day, clears with null, refuses unknown services and bad numbers", async () => {
    await n.callWrite(async (tx) => {
      await set(tx, { service: "agentmail", limit: 3000 });
      assert.equal((await read(tx)).rows.find((x) => x.key === "agentmail").limit, 3000);
      await set(tx, { service: "agentmail", limit: null });
      const a = (await read(tx)).rows.find((x) => x.key === "agentmail");
      assert.deepEqual([a.limit, a.limit_is_default], [100, true], "back to the published Free default");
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
