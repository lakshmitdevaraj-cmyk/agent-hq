// Sunday batch A2 and A3: one runner start takes every queued job (with caps), and takes the Apify / Gemini keys from
// Settings (service_config) when the environment has none. alcance-test, every transaction rolled back, keys are made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

let n, rj, rn, lg, keys, loadError;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  try {
    rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
    rn = await import("../../../runner/run.ts");
    lg = await import("../../../runner/log.ts");
    keys = await import("../../../runner/keys.ts");
  } catch (e) { loadError = e; }
});
after(() => n?.close());
const need = () => { if (loadError) throw new Error(`runner modules did not load: ${loadError.message}`); };
const K = "zz_drain";
const sink = () => { const lines = []; return { lines, out: (s) => lines.push(s) }; };
const count = async (tx, status) => (await tx`select count(*)::int as n from runner_jobs where kind = ${K} and status = ${status}`)[0].n;
const APIFY = "apify_api_FAKEfromSettings0123456789", GEMINI = "AIzaFAKEfromSettings0123456789abcdef";
const saveKeys = async (tx) => {
  for (const [service, key] of [["apify", APIFY], ["gemini", GEMINI]]) {
    await tx`insert into service_config (service, updated_at, data) values (${service}, now(), ${tx.json({ key })})
             on conflict (service) do update set data = excluded.data`;
  }
};

describe("A2: one start drains the queue", () => {
  test("a job queued while another runs is taken in the same start", async () => {
    need();
    await n.callWrite(async (tx) => {
      await rj.enqueue(tx, { kind: K, payload: {} });
      let first = true;
      const res = await rn.drain(tx, { by: "instabox", kinds: [K], out: () => {}, handlers: { [K]: async () => { if (first) { first = false; await rj.enqueue(tx, { kind: K, payload: {} }); } } } });
      assert.equal(res.ran, 2);
      assert.equal(await count(tx, "done"), 2);
    });
  });

  test("the caps: 25 jobs and 20 minutes, with no new job started after either", async () => {
    need();
    assert.equal(rn.MAX_JOBS, 25);
    assert.equal(rn.MAX_RUN_MS, 20 * 60_000);
    await n.callWrite(async (tx) => {
      for (let i = 0; i < 4; i++) await rj.enqueue(tx, { kind: K, payload: {} });
      const s = sink();
      const h = { [K]: async () => {} };
      assert.equal((await rn.drain(tx, { by: "mac", kinds: [K], out: s.out, handlers: h, maxJobs: 2 })).ran, 2);
      assert.equal(await count(tx, "queued"), 2);
      let t = 0;
      const slow = { [K]: async () => { t += 15 * 60_000; } };
      assert.equal((await rn.drain(tx, { by: "mac", kinds: [K], out: s.out, handlers: slow, now: () => t })).ran, 2, "0 and 15 minutes start, 30 would not");
      await rj.enqueue(tx, { kind: K, payload: {} });
      await rj.enqueue(tx, { kind: K, payload: {} });
      t = 0;
      const slower = { [K]: async () => { t += 21 * 60_000; } };
      assert.equal((await rn.drain(tx, { by: "mac", kinds: [K], out: s.out, handlers: slower, now: () => t })).ran, 1);
      assert.equal(await count(tx, "queued"), 1);
      assert.ok(s.lines.every((l) => lg.leaks(l).length === 0));
    });
  });

  test("a failed job does not stop the drain", async () => {
    need();
    await n.callWrite(async (tx) => {
      await rj.enqueue(tx, { kind: K, payload: { boom: true } });
      await rj.enqueue(tx, { kind: K, payload: {} });
      const res = await rn.drain(tx, { by: "github", kinds: [K], out: () => {}, handlers: { [K]: async (ctx) => { if (ctx.payload.boom) throw new Error("x"); } } });
      assert.equal(res.ran, 2);
      assert.equal(await count(tx, "failed"), 1);
    });
  });
});

describe("A3: keys from Settings", () => {
  test("nothing in the environment (or an empty value): both keys come from service_config", async () => {
    need();
    await n.callWrite(async (tx) => {
      await saveKeys(tx);
      for (const env of [{}, { APIFY_TOKEN: "", GEMINI_API_KEY: "" }]) {
        await keys.loadServiceKeys(tx, env);
        assert.equal(env.APIFY_TOKEN, APIFY);
        assert.equal(env.GEMINI_API_KEY, GEMINI);
      }
    });
  });

  test("the environment wins when set", async () => {
    need();
    await n.callWrite(async (tx) => {
      await saveKeys(tx);
      const env = { APIFY_TOKEN: "own-apify" };
      await keys.loadServiceKeys(tx, env);
      assert.equal(env.APIFY_TOKEN, "own-apify");
      assert.equal(env.GEMINI_API_KEY, GEMINI);
    });
  });

  test("no key saved: nothing is set; a database that cannot be read does not stop the runner", async () => {
    need();
    await n.callWrite(async (tx) => {
      await tx`delete from service_config where service in ('apify', 'gemini')`;
      const env = {};
      await keys.loadServiceKeys(tx, env);
      assert.deepEqual(env, {});
    });
    const env = {};
    await keys.loadServiceKeys(() => Promise.reject(new Error(`boom ${APIFY}`)), env);
    assert.deepEqual(env, {});
  });

  test("a runner start gives the job the saved keys, and no key reaches a log line or the job record", async () => {
    need();
    await n.callWrite(async (tx) => {
      await saveKeys(tx);
      const j = await rj.enqueue(tx, { kind: K, payload: {} });
      const s = sink(), env = {};
      let seen;
      await rn.startRun(tx, { by: "instabox", kinds: [K], out: s.out, env, handlers: { [K]: async () => { seen = [env.APIFY_TOKEN, env.GEMINI_API_KEY]; throw new Error(`refused ${env.APIFY_TOKEN} ${env.GEMINI_API_KEY}`); } } });
      assert.deepEqual(seen, [APIFY, GEMINI]);
      const [row] = await tx`select * from runner_jobs where id = ${j.id}`;
      const all = s.lines.join("") + JSON.stringify(row);
      for (const bad of [APIFY, GEMINI, "FAKEfromSettings"]) assert.equal(all.includes(bad), false);
      assert.deepEqual(lg.leaks(s.lines.join("")), []);
    });
  });
});
