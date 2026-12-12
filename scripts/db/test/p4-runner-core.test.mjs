// P4 part A, on alcance-test, every transaction rolled back: the runner job list (lib/sql/runnerjobs.ts), the runner loop
// (runner/run.ts), the log-safety rule (runner/log.ts) and the change number (migration 0028). All data is made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

let n, rj, rn, lg, loadError;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  try {
    rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
    rn = await import("../../../runner/run.ts");
    lg = await import("../../../runner/log.ts");
  } catch (e) { loadError = e; }
});
after(() => n?.close());
const need = () => { if (loadError) throw new Error(`runner modules did not load: ${loadError.message}`); };
const refused = (p, status) => assert.rejects(p, (e) => { assert.equal(e.status, status, e.message); return true; });
const row = async (tx, id) => (await tx`select * from runner_jobs where id = ${id}`)[0];
const K = "zz_test";

describe("runner job list", () => {
  test("modules load", () => need());

  test("enqueue: queued, ids only in the payload", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await rj.enqueue(tx, { kind: K, payload: { campaign_id: "zz-c1", lead_ids: ["a1", "b-2"], from: 0, resume: true } });
      assert.equal(j.status, "queued");
      assert.equal(j.attempts, 0);
      assert.match(j.id, /^[0-9a-f-]{36}$/);
    });
  });

  test("enqueue refuses text that could be lead data, and bad kinds", async () => {
    need();
    await n.callWrite(async (tx) => {
      for (const bad of [{ email: "a b" }, { note: "Hi Sam, call me" }, { url: "https://x.test/a?b=1" }, { who: "pat@example.test" }, { ids: ["ok", "has space"] }, { Bad_Key: "ok" }, { deep: { a: { b: { c: { d: "x" } } } } }]) {
        await refused(rj.enqueue(tx, { kind: K, payload: bad }), 400);
      }
      await refused(rj.enqueue(tx, { kind: "Bad Kind", payload: {} }), 400);
      await refused(rj.enqueue(tx, { kind: K, payload: { ids: Array.from({ length: 3000 }, (_, i) => `id-${i}-aaaaaaaaaa`) } }), 400);
    });
  });

  test("claim: oldest first, one runner, none left gives null", async () => {
    need();
    await n.callWrite(async (tx) => {
      const a = await rj.enqueue(tx, { kind: K, payload: { n: 1 } });
      await tx`update runner_jobs set created_at = now() - interval '1 hour' where id = ${a.id}`;
      const b = await rj.enqueue(tx, { kind: K, payload: { n: 2 } });
      const c1 = await rj.claim(tx, { by: "mac", kinds: [K] });
      assert.equal(c1.id, a.id);
      assert.equal(c1.status, "running");
      assert.equal(c1.taken_by, "mac");
      assert.equal(c1.attempts, 1);
      assert.ok(c1.started_at && c1.heartbeat_at);
      const c2 = await rj.claim(tx, { by: "github", kinds: [K] });
      assert.equal(c2.id, b.id);
      assert.equal(await rj.claim(tx, { by: "mac", kinds: [K] }), null);
      await refused(rj.claim(tx, { by: "nobody", kinds: [K] }), 400);
    });
  });

  test("progress and finish; fail takes a short code only", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await rj.enqueue(tx, { kind: K, payload: {} });
      await rj.claim(tx, { by: "mac", kinds: [K] });
      await tx`update runner_jobs set heartbeat_at = now() - interval '5 minutes' where id = ${j.id}`;
      await rj.progress(tx, j.id, { done: 3, total: 10, note: "checking_sites" });
      const r = await row(tx, j.id);
      assert.equal(r.progress_done, 3); assert.equal(r.progress_total, 10); assert.equal(r.progress_note, "checking_sites");
      assert.ok(Date.now() - r.heartbeat_at.getTime() < 60_000, "heartbeat refreshed");
      await refused(rj.progress(tx, j.id, { done: 1, total: 2, note: "Checking Sam's site" }), 400);
      await rj.finish(tx, j.id);
      const d = await row(tx, j.id);
      assert.equal(d.status, "done"); assert.ok(d.finished_at);
      const f = await rj.enqueue(tx, { kind: K, payload: {} });
      await refused(rj.fail(tx, f.id, "Could not read pat@example.test"), 400);
      await rj.fail(tx, f.id, "site_unreachable");
      assert.equal((await row(tx, f.id)).error, "site_unreachable");
    });
  });

  test("a job left by a dead runner is taken again after 10 minutes; too many attempts fails it", async () => {
    need();
    await n.callWrite(async (tx) => {
      const fresh = await rj.enqueue(tx, { kind: K, payload: {} });
      await rj.claim(tx, { by: "mac", kinds: [K] });
      assert.equal(await rj.claim(tx, { by: "github", kinds: [K] }), null, "a running job with a fresh heartbeat is not taken");
      await tx`update runner_jobs set heartbeat_at = now() - interval '11 minutes' where id = ${fresh.id}`;
      const again = await rj.claim(tx, { by: "github", kinds: [K] });
      assert.equal(again.id, fresh.id); assert.equal(again.attempts, 2); assert.equal(again.taken_by, "github");
      await tx`update runner_jobs set heartbeat_at = now() - interval '11 minutes', attempts = 5 where id = ${fresh.id}`;
      assert.equal(await rj.claim(tx, { by: "github", kinds: [K] }), null);
      const r = await row(tx, fresh.id);
      assert.equal(r.status, "failed"); assert.equal(r.error, "too_many_attempts");
    });
  });

  test("pause: shows paused, Resume queues it, and a past reset time restarts it by itself when any job starts", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await rj.enqueue(tx, { kind: K, payload: {} });
      await rj.claim(tx, { by: "mac", kinds: [K] });
      await rj.pause(tx, j.id, { until: new Date(Date.now() + 3600_000), note: "gemini_daily_limit" });
      let r = await row(tx, j.id);
      assert.equal(r.status, "paused"); assert.equal(r.progress_note, "gemini_daily_limit");
      assert.equal(await rj.claim(tx, { by: "mac", kinds: [K] }), null, "not before the reset");
      await rj.resume(tx, j.id);
      assert.equal((await row(tx, j.id)).status, "queued");
      await rj.claim(tx, { by: "mac", kinds: [K] });
      await rj.pause(tx, j.id, { until: new Date(Date.now() + 3600_000), note: "gemini_daily_limit" });
      await tx`update runner_jobs set paused_until = now() - interval '1 minute' where id = ${j.id}`;
      await rj.enqueue(tx, { kind: K, payload: {} });                 // any job starting counts
      assert.equal((await row(tx, j.id)).status, "queued");
      await refused(rj.resume(tx, j.id), 409);                         // already queued
    });
  });

  test("list: ids and status, progress fields, no payload", async () => {
    need();
    await n.call(async () => {});
    await n.callWrite(async (tx) => {
      const j = await rj.enqueue(tx, { kind: K, payload: { campaign_id: "zz-c1" } });
      const l = await rj.list(tx, { ids: [j.id] });
      assert.equal(l.length, 1);
      assert.equal(l[0].id, j.id); assert.equal(l[0].status, "queued"); assert.ok("progress_done" in l[0] && "taken_by" in l[0]);
      assert.equal("payload" in l[0], false);
    });
  });
});

describe("change number", () => {
  test("a write bumps it, a read does not", async () => {
    need();
    await n.callWrite(async (tx) => {
      const a = await rj.changeNumber(tx);
      assert.equal(await rj.changeNumber(tx), a);
      await rj.enqueue(tx, { kind: K, payload: {} });
      const b = await rj.changeNumber(tx);
      assert.ok(b > a, `${b} > ${a}`);
      assert.equal(typeof b, "number");
    });
  });
});

describe("runner loop", () => {
  const sink = () => { const lines = []; return { lines, out: (s) => lines.push(s) }; };

  test("runs a job, writes progress, marks it done, prints ids and counts only", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await rj.enqueue(tx, { kind: K, payload: { count: 3 } });
      const s = sink();
      const handlers = { [K]: async (ctx) => { for (let i = 1; i <= ctx.payload.count; i++) await ctx.progress({ done: i, total: 3, note: "working" }); } };
      const res = await rn.runOnce(tx, { by: "mac", handlers, kinds: [K], out: s.out });
      assert.equal(res.ran, true); assert.equal(res.status, "done");
      const r = await row(tx, j.id);
      assert.equal(r.status, "done"); assert.equal(r.progress_done, 3);
      for (const l of s.lines) assert.deepEqual(lg.leaks(l), [], l);
      assert.ok(s.lines.some((l) => l.includes(j.id)));
    });
  });

  test("a handler that throws with an email in its message: job failed with a code, nothing leaked in the output", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await rj.enqueue(tx, { kind: K, payload: {} });
      const s = sink();
      const handlers = { [K]: async () => { throw new Error("could not reach https://shop.test/x?token=abc123 for pat@example.test (Sam Lee) key sk-abcdefghijklmnopqrstuvwx1234"); } };
      const res = await rn.runOnce(tx, { by: "github", handlers, kinds: [K], out: s.out });
      assert.equal(res.status, "failed");
      const r = await row(tx, j.id);
      assert.equal(r.status, "failed"); assert.equal(r.error, "handler_failed");
      const all = s.lines.join("\n");
      for (const bad of ["pat@", "example.test", "Sam", "token=", "sk-abc", "shop.test"]) assert.equal(all.includes(bad), false, bad);
      assert.deepEqual(lg.leaks(all), []);
    });
  });

  test("a handler error with its own code keeps the code; an unknown kind fails as unknown_kind", async () => {
    need();
    await n.callWrite(async (tx) => {
      const a = await rj.enqueue(tx, { kind: K, payload: {} });
      const s = sink();
      await rn.runOnce(tx, { by: "mac", kinds: [K], out: s.out, handlers: { [K]: async () => { throw Object.assign(new Error("x"), { code: "site_unreachable" }); } } });
      assert.equal((await row(tx, a.id)).error, "site_unreachable");
      const b = await rj.enqueue(tx, { kind: K, payload: {} });
      await rn.runOnce(tx, { by: "mac", kinds: [K], out: s.out, handlers: {} });
      assert.equal((await row(tx, b.id)).error, "unknown_kind");
    });
  });

  test("a handler that hits the daily limit pauses the job instead of failing it", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await rj.enqueue(tx, { kind: K, payload: {} });
      const until = new Date(Date.now() + 6 * 3600_000);
      const res = await rn.runOnce(tx, { by: "mac", kinds: [K], out: () => {}, handlers: { [K]: async () => { throw new rn.PauseJob(until, "gemini_daily_limit"); } } });
      assert.equal(res.status, "paused");
      const r = await row(tx, j.id);
      assert.equal(r.status, "paused"); assert.equal(r.paused_until.toISOString(), until.toISOString());
    });
  });

  test("until-empty takes every queued job, then stops; nothing queued prints one line", async () => {
    need();
    await n.callWrite(async (tx) => {
      for (let i = 0; i < 3; i++) await rj.enqueue(tx, { kind: K, payload: { i } });
      const s = sink();
      const res = await rn.runUntilEmpty(tx, { by: "mac", kinds: [K], out: s.out, handlers: { [K]: async () => {} } });
      assert.equal(res.ran, 3);
      assert.equal((await rn.runOnce(tx, { by: "mac", kinds: [K], out: s.out, handlers: {} })).ran, false);
      assert.ok(s.lines.every((l) => lg.leaks(l).length === 0));
    });
  });
});

describe("heartbeat", () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  test("a handler stuck in one long call with no progress still keeps its heartbeat fresh", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await rj.enqueue(tx, { kind: K, payload: {} });
      let fresh, txNow;
      const res = await rn.runOnce(tx, { by: "mac", kinds: [K], out: () => {}, heartbeatMs: 300, handlers: { [K]: async (ctx) => {
        await tx`update runner_jobs set heartbeat_at = now() - make_interval(mins => 9) where id = ${ctx.job.id}`;   // looks dead
        await sleep(3000);                                  // one long outside call, no progress written
        [{ h: fresh, n: txNow }] = await tx`select heartbeat_at as h, now() as n from runner_jobs where id = ${j.id}`;
      } } });
      assert.equal(res.status, "done");
      assert.ok(txNow.getTime() - fresh.getTime() < 60_000, "heartbeat was written again while the handler was only waiting");
      assert.equal(await rj.claim(tx, { by: "github", kinds: [K] }), null);
    });
  });

  test("the default beat is well inside the 10-minute limit (3 minutes at most)", () => { need(); assert.ok(rn.HEARTBEAT_MS <= 3 * 60_000 && rn.HEARTBEAT_MS > 0); assert.ok(rj.STALE_MINUTES >= 10); });

  test("if another runner took the job over, this one stops writing to it and does not finish it (no real timing: the beat is fired by hand)", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await rj.enqueue(tx, { kind: K, payload: {} });
      let fire = null, stopped = false;
      const res = await rn.runOnce(tx, { by: "mac", kinds: [K], out: () => {}, schedule: (tick) => { fire = tick; return () => { stopped = true; }; }, handlers: { [K]: async (ctx) => {
        await tx`update runner_jobs set attempts = attempts + 1, taken_by = 'github' where id = ${ctx.job.id}`;   // a takeover
        await fire();                                                                                              // this runner's beat now finds the job is not its own
      } } });
      assert.equal(res.status, "lost");
      assert.ok(stopped, "the beat was stopped");
      const r = await row(tx, j.id);
      assert.equal(r.status, "running"); assert.equal(r.taken_by, "github");
    });
  });

  test("a beat fired by hand writes the heartbeat while the job is this runner's", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await rj.enqueue(tx, { kind: K, payload: {} });
      let fire = null, before, after;
      await rn.runOnce(tx, { by: "mac", kinds: [K], out: () => {}, schedule: (tick) => { fire = tick; return () => {}; }, handlers: { [K]: async (ctx) => {
        await tx`update runner_jobs set heartbeat_at = now() - make_interval(mins => 9) where id = ${ctx.job.id}`;
        [{ h: before }] = await tx`select extract(epoch from now() - heartbeat_at)::int as h from runner_jobs where id = ${j.id}`;
        await fire();
        [{ h: after }] = await tx`select extract(epoch from now() - heartbeat_at)::int as h from runner_jobs where id = ${j.id}`;
      } } });
      assert.ok(before >= 8 * 60 && after < 60, `fresh again after one beat (${before} -> ${after} s)`);
    });
  });
});

describe("log safety rule", () => {
  test("the scanner catches each kind of leak (the bad case is refused)", () => {
    need();
    for (const bad of ["sent to pat@example.test", "GET https://x.test/p?token=1", "key sk-abcdefghijklmnopqrstuvwx1234", "AIzaSyA1234567890abcdefghijklmnopqrstuv", "apify_api_abcdefghijklmnopqrstuvwxyz12", "Hi Sam, I noticed your site is slow today"]) {
      assert.ok(lg.leaks(bad).length > 0, bad);
    }
    for (const ok of ["job 0b1f7c0e-1c1e-4d52-9a55-2c5d6f6f3f10 site_check done 12/40 in 8123 ms", "job x kind zz_test status failed code site_unreachable"]) assert.deepEqual(lg.leaks(ok), [], ok);
  });

  test("logEvent only prints allowed fields with safe values; anything else is replaced, never printed", () => {
    need();
    const lines = [];
    lg.logEvent((s) => lines.push(s), "job_failed", { job: "0b1f7c0e-1c1e-4d52-9a55-2c5d6f6f3f10", kind: "zz_test", code: "site_unreachable", ms: 12, email: "pat@example.test", note: "Hi Sam", url: "https://x.test/?a=1", count: "pat@example.test" });
    const t = lines.join("");
    assert.deepEqual(lg.leaks(t), []);
    for (const bad of ["pat@", "Sam", "x.test"]) assert.equal(t.includes(bad), false, bad);
    assert.ok(t.includes("site_unreachable") && t.includes("zz_test"));
  });
});
