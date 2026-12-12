// P4 part B (app side) on alcance-test, every transaction rolled back, NO real network: the wake chain in lib/runnerwake.ts.
// InstaBox first (one exec that starts the runner detached); GitHub Actions when InstaBox says no, or when a job is still queued
// after 2 minutes (checked while the job is being watched: no timer); one dispatch only. Keys never reach a record or an error.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

let n, rj, w, loadError;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  try { rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts"); w = await import("../../../netlify/functions/lib/runnerwake.ts"); } catch (e) { loadError = e; }
});
after(() => n?.close());
const need = () => { if (loadError) throw new Error(`runnerwake did not load: ${loadError.message}`); };
const IBX_KEY = "ibx-FAKE-KEY-0123456789abcdef0123456789", GH_TOKEN = "github_pat_FAKE_0123456789abcdef0123456789";
const ENV = { INSTABOX_API_KEY: IBX_KEY, GITHUB_DISPATCH_TOKEN: GH_TOKEN, GITHUB_REPO: "owner-x/runner-y" };
const res = (status, body = {}) => ({ status, ok: status >= 200 && status < 300, text: async () => JSON.stringify(body), json: async () => body });

/** A fake network: records every request, answers by a rule function. */
function net(rule) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const c = { url: String(url), method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : null };
    calls.push(c);
    const r = await rule(c);
    if (r instanceof Error) throw r;
    return r;
  };
  return { fetch, calls };
}
const goodIbx = (c) => c.url.endsWith("/v1/machines") ? res(200, [{ id: "m-1", name: "shiftforge" }]) : c.url.endsWith("/exec") ? res(200, { stdout: "launched\n", exitCode: 0 }) : c.url.includes("/dispatches") ? res(204) : res(404);
const job = async (tx) => rj.enqueue(tx, { kind: "zz_wake", payload: {} });
const wake = async (tx, id) => (await tx`select wake_state, status, created_at from runner_jobs where id = ${id}`)[0];
const age = (tx, id, mins) => tx`update runner_jobs set created_at = now() - make_interval(mins => ${mins}) where id = ${id}`;

describe("wake chain, app side", () => {
  test("module loads", () => need());

  test("InstaBox answers: one machine lookup, one exec that starts the runner detached; GitHub is not called", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await job(tx);
      const f = net(goodIbx);
      const r = await w.startRunner(tx, j.id, { fetch: f.fetch, env: ENV });
      assert.equal(r.instabox, "started"); assert.equal(r.github, undefined);
      const exec = f.calls.find((c) => c.url.endsWith("/exec"));
      assert.ok(exec.url.startsWith("https://api.instabox.sh/v1/machines/m-1/"));
      assert.equal(exec.method, "POST");
      assert.equal(exec.headers["X-API-Key"], IBX_KEY);
      assert.match(exec.body.cmd, /nohup/); assert.match(exec.body.cmd, /runner\/local\.mjs --by instabox/); assert.match(exec.body.cmd, /&\s*echo launched/);
      assert.equal(f.calls.some((c) => c.url.includes("github")), false);
      assert.equal((await wake(tx, j.id)).wake_state.instabox.ok, true);
    });
  });

  test("any 4xx/5xx (incl. 409 machine_cooldown) or a network error means 'not started': GitHub is dispatched at once", async () => {
    need();
    for (const rule of [
      (c) => c.url.endsWith("/exec") ? res(409, { error: "machine_cooldown" }) : goodIbx(c),
      (c) => c.url.endsWith("/exec") ? res(500) : goodIbx(c),
      (c) => c.url.endsWith("/exec") ? res(429) : goodIbx(c),
      (c) => c.url.endsWith("/v1/machines") ? res(401) : goodIbx(c),
      (c) => c.url.endsWith("/exec") ? new Error("socket hang up") : goodIbx(c),
    ]) {
      await n.callWrite(async (tx) => {
        const j = await job(tx);
        const f = net(rule);
        const r = await w.startRunner(tx, j.id, { fetch: f.fetch, env: ENV });
        assert.equal(r.instabox, "failed"); assert.equal(r.github, "dispatched");
        const d = f.calls.find((c) => c.url.includes("/dispatches"));
        assert.equal(d.url, "https://api.github.com/repos/owner-x/runner-y/actions/workflows/runner.yml/dispatches");
        assert.equal(d.headers.Authorization, `Bearer ${GH_TOKEN}`);
        assert.equal(d.body.inputs.by, "github");
        const ws = (await wake(tx, j.id)).wake_state;
        assert.equal(ws.instabox.ok, false); assert.equal(ws.github.ok, true);
      });
    }
  });

  test("no InstaBox key: GitHub straight away; no keys at all: both recorded as not configured, nothing thrown", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await job(tx);
      const f = net(goodIbx);
      const r = await w.startRunner(tx, j.id, { fetch: f.fetch, env: { GITHUB_DISPATCH_TOKEN: GH_TOKEN, GITHUB_REPO: "owner-x/runner-y" } });
      assert.equal(r.instabox, "not_configured"); assert.equal(r.github, "dispatched");
      const k = await job(tx);
      const f2 = net(goodIbx);
      const r2 = await w.startRunner(tx, k.id, { fetch: f2.fetch, env: {} });
      assert.equal(r2.instabox, "not_configured"); assert.equal(r2.github, "not_configured"); assert.equal(f2.calls.length, 0);
    });
  });

  test("the backup: a job queued under 2 minutes is left alone; at 2 minutes GitHub is dispatched, once; a running job never", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await job(tx);
      const f = net(goodIbx);
      await w.startRunner(tx, j.id, { fetch: f.fetch, env: ENV });
      f.calls.length = 0;
      await age(tx, j.id, 1);
      assert.deepEqual(await w.watchJobs(tx, [j.id], { fetch: f.fetch, env: ENV }), { dispatched: 0 });
      assert.equal(f.calls.length, 0);
      await age(tx, j.id, 3);
      assert.deepEqual(await w.watchJobs(tx, [j.id], { fetch: f.fetch, env: ENV }), { dispatched: 1 });
      assert.equal(f.calls.filter((c) => c.url.includes("/dispatches")).length, 1);
      assert.deepEqual(await w.watchJobs(tx, [j.id], { fetch: f.fetch, env: ENV }), { dispatched: 0 });
      assert.equal(f.calls.filter((c) => c.url.includes("/dispatches")).length, 1, "never twice");
      await rj.finish(tx, j.id);
      const k = await job(tx);
      await rj.claim(tx, { by: "mac", kinds: ["zz_wake"] });
      await age(tx, k.id, 30);
      assert.deepEqual(await w.watchJobs(tx, [k.id], { fetch: f.fetch, env: ENV }), { dispatched: 0 });
    });
  });

  test("the workflow file name can be set (the test repo's file has another name than runner.yml); a bad name is ignored", async () => {
    need();
    for (const [file, expected] of [["runner-check.yml", "runner-check.yml"], ["../x/evil.yml", "runner.yml"], ["runner.sh", "runner.yml"]]) {
      await n.callWrite(async (tx) => {
        const j = await job(tx);
        const f = net((c) => c.url.endsWith("/exec") ? res(500) : goodIbx(c));
        await w.startRunner(tx, j.id, { fetch: f.fetch, env: { ...ENV, GITHUB_WORKFLOW_FILE: file } });
        assert.ok(f.calls.find((c) => c.url.includes("/dispatches")).url.endsWith(`/workflows/${expected}/dispatches`), file);
      });
    }
  });

  test("a failed dispatch is recorded and never repeated (it may have gone through); the answer carries no key", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await job(tx);
      const f = net((c) => c.url.includes("/dispatches") ? res(422, { message: `bad token ${GH_TOKEN}` }) : goodIbx(c));
      await age(tx, j.id, 5);
      assert.deepEqual(await w.watchJobs(tx, [j.id], { fetch: f.fetch, env: ENV }), { dispatched: 1 });
      const ws = (await wake(tx, j.id)).wake_state;
      assert.equal(ws.github.ok, false); assert.equal(ws.github.status, 422);
      assert.equal(JSON.stringify(ws).includes(GH_TOKEN), false);
      await tx`update runner_jobs set wake_state = jsonb_set(wake_state, '{github,at}', to_jsonb(now() - interval '3 hours')) where id = ${j.id}`;
      assert.deepEqual(await w.watchJobs(tx, [j.id], { fetch: f.fetch, env: ENV }), { dispatched: 0 }, "once per job, however long ago");
    });
  });

  test("no key in any record or any thrown error; the app does not wait for InstaBox (a call that never answers does not block)", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await job(tx);
      const f = net((c) => c.url.endsWith("/exec") ? new Error(`boom ${IBX_KEY}`) : goodIbx(c));
      await w.startRunner(tx, j.id, { fetch: f.fetch, env: ENV });
      const all = JSON.stringify((await wake(tx, j.id)).wake_state);
      assert.equal(all.includes(IBX_KEY), false); assert.equal(all.includes(GH_TOKEN), false);
      const k = await job(tx);
      let released;
      const hang = net(() => new Promise((r) => { released = r; }));
      const t0 = Date.now();
      w.startRunnerNoWait(tx, k.id, { fetch: hang.fetch, env: ENV });
      assert.ok(Date.now() - t0 < 50, "returned at once");
      released?.(res(200, []));
    });
  });
});
