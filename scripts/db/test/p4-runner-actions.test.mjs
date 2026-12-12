// P4 part B: the job actions in command.ts (outreach.runner.enqueue / .jobs / .resume), lib/sql/runneractions.ts.
// Every one needs the normal sign-in: through the REAL handler on alcance-test (DATA_BACKEND=sql) a call with no key or an unknown
// key is 401 and a read-only key is 403. The GitHub dispatch goes only to a job still queued, once per job, and at most 10 an hour,
// so it cannot burn Actions minutes. No real network. This file COMMITS key rows (made-up ids) and removes them in `finally`: serial.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const EXPORT = join(homedir(), "agent-hq-backups", "p1-2026-11-26");
let n, ra, rj, ac, loadError;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  try {
    ra = await import("../../../netlify/functions/lib/sql/runneractions.ts");
    rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
    ac = await import("../../../netlify/functions/lib/sql/access.ts");
  } catch (e) { loadError = e; }
});
after(() => n?.close());
const need = () => { if (loadError) throw new Error(`runner actions did not load: ${loadError.message}`); };
const refused = (p, status, code) => assert.rejects(p, (e) => { assert.equal(e.status, status, e.message); if (code) assert.equal(e.code, code); return true; });
const res = (status, body = {}) => ({ status, ok: status >= 200 && status < 300, text: async () => JSON.stringify(body), json: async () => body });
const ENV = { INSTABOX_API_KEY: "ibx-FAKE-0123456789abcdef", GITHUB_DISPATCH_TOKEN: "github_pat_FAKE_0123456789abcdef", GITHUB_REPO: "owner-x/runner-y" };
function net(rule) { const calls = []; return { calls, fetch: async (url, init = {}) => { calls.push({ url: String(url), method: init.method }); return rule(String(url)); } }; }
const down = (url) => url.endsWith("/v1/machines") ? res(200, [{ id: "m1", name: "shiftforge" }]) : url.endsWith("/exec") ? res(409, { error: "machine_cooldown" }) : res(204);
const act = (tx, action, p, deps = {}) => ra.runRunnerAction(tx, action, p, { env: {}, ...deps });
const dispatches = (f) => f.calls.filter((c) => c.url.includes("/dispatches")).length;

describe("job actions (module)", () => {
  test("module loads; classes: enqueue is send, jobs and resume are drafts, none is read, none is public", () => {
    need();
    assert.equal(ac.actionClass("outreach.runner.enqueue"), "send");
    assert.equal(ac.actionClass("outreach.runner.jobs"), "drafts");
    assert.equal(ac.actionClass("outreach.runner.resume"), "drafts");
    for (const a of ["outreach.runner.enqueue", "outreach.runner.jobs", "outreach.runner.resume"]) {
      for (const scope of ["read"]) assert.equal(ac.scopeRefusal({ kind: "agent", agent_id: "a", sign_in_name: "x", scope }, a, {})?.code, "scope", `${a} refused to a read-only key`);
    }
    assert.equal(ac.scopeRefusal({ kind: "agent", agent_id: "a", sign_in_name: "x", scope: "drafts" }, "outreach.runner.enqueue", {})?.code, "scope", "a drafts key cannot add a job");
    assert.equal(ac.scopeRefusal({ kind: "agent", agent_id: "a", sign_in_name: "x", scope: "send" }, "outreach.runner.enqueue", {}), null);
  });

  test("enqueue: only known kinds, ids-only payload; adds the job and wakes a runner; the same job twice is the same job", async () => {
    need();
    await n.callWrite(async (tx) => {
      await refused(act(tx, "outreach.runner.enqueue", { kind: "drop_table", payload: {} }), 400, "unknown_kind");
      await refused(act(tx, "outreach.runner.enqueue", { kind: "ping", payload: { who: "pat@example.test" } }), 400, "payload_not_ids");
      const f = net(down);
      const a = await act(tx, "outreach.runner.enqueue", { kind: "ping", payload: { steps: 2 } }, { env: ENV, fetch: f.fetch });
      assert.equal(a.job.status, "queued"); assert.equal(a.job.kind, "ping");
      assert.equal(a.wake.instabox, "failed"); assert.equal(a.wake.github, "dispatched");
      const b = await act(tx, "outreach.runner.enqueue", { kind: "ping", payload: { steps: 2 } }, { env: ENV, fetch: f.fetch });
      assert.equal(b.job.id, a.job.id); assert.equal(b.duplicate, true);
      assert.equal(dispatches(f), 1, "no second wake for the same job");
    });
  });

  test("enqueue refuses past 50 waiting jobs (a loop cannot fill the list)", async () => {
    need();
    await n.callWrite(async (tx) => {
      await tx`delete from runner_jobs`;
      for (let i = 0; i < 50; i++) await rj.enqueue(tx, { kind: "ping", payload: { i } });
      await refused(act(tx, "outreach.runner.enqueue", { kind: "ping", payload: { i: 99 } }), 429, "too_many_jobs");
    });
  });

  test("jobs: lists by id with progress and no payload, and sends the GitHub backup only for a job still queued after 2 minutes", async () => {
    need();
    await n.callWrite(async (tx) => {
      const f = net(down);
      const a = await rj.enqueue(tx, { kind: "ping", payload: {} });
      const young = await act(tx, "outreach.runner.jobs", { ids: [a.id] }, { env: ENV, fetch: f.fetch });
      assert.equal(young.jobs.length, 1); assert.equal("payload" in young.jobs[0], false); assert.equal(dispatches(f), 0);
      await tx`update runner_jobs set created_at = now() - interval '3 minutes' where id = ${a.id}`;
      await act(tx, "outreach.runner.jobs", { ids: [a.id] }, { env: ENV, fetch: f.fetch });
      assert.equal(dispatches(f), 1);
      for (let i = 0; i < 5; i++) await act(tx, "outreach.runner.jobs", { ids: [a.id] }, { env: ENV, fetch: f.fetch });
      assert.equal(dispatches(f), 1, "watching a job a hundred times still dispatches once");
      await refused(act(tx, "outreach.runner.jobs", { ids: ["not-an-id"] }), 400);
      await refused(act(tx, "outreach.runner.jobs", { ids: Array.from({ length: 60 }, () => a.id) }), 400);
    });
  });

  test("the dispatch cannot be used to burn minutes: never for a running or finished job, never twice, a failed one is not repeated, at most 10 an hour", async () => {
    need();
    await n.callWrite(async (tx) => {
      await tx`delete from runner_jobs`;
      const f = net((url) => url.includes("/dispatches") ? res(500) : down(url));
      const run = await rj.enqueue(tx, { kind: "ping", payload: { s: "running" } });
      await rj.claim(tx, { by: "mac" });
      const done = await rj.enqueue(tx, { kind: "ping", payload: { s: "done" } });
      await rj.claim(tx, { by: "mac" }); await rj.finish(tx, done.id);
      await tx`update runner_jobs set created_at = now() - interval '30 minutes'`;
      await act(tx, "outreach.runner.jobs", { ids: [run.id, done.id] }, { env: ENV, fetch: f.fetch });
      assert.equal(dispatches(f), 0, "only a queued job");
      const q1 = await rj.enqueue(tx, { kind: "ping", payload: { s: "q1" } });
      await tx`update runner_jobs set created_at = now() - interval '30 minutes' where id = ${q1.id}`;
      await act(tx, "outreach.runner.jobs", { ids: [q1.id] }, { env: ENV, fetch: f.fetch });
      assert.equal(dispatches(f), 1);
      await tx`update runner_jobs set wake_state = jsonb_set(wake_state, '{github,at}', to_jsonb(now() - interval '90 minutes')) where id = ${q1.id}`;
      await act(tx, "outreach.runner.jobs", { ids: [q1.id] }, { env: ENV, fetch: f.fetch });
      assert.equal(dispatches(f), 1, "a failed dispatch is not tried again (once per job)");
      const ids = [];
      for (let i = 0; i < 14; i++) { const j = await rj.enqueue(tx, { kind: "ping", payload: { s: `many${i}` } }); ids.push(j.id); }
      await tx`update runner_jobs set created_at = now() - interval '30 minutes' where id = any(${ids}::uuid[])`;
      await act(tx, "outreach.runner.jobs", { ids: ids.slice(0, 25) }, { env: ENV, fetch: f.fetch });
      const inTheHour = dispatches(f) - 1;                  // q1's dispatch was moved to 90 minutes ago above, so it is outside this hour
      assert.equal(inTheHour, 10, `${inTheHour} dispatches in the hour, the cap is 10`);
    });
  });

  test("resume: a paused job goes back to queued; a job that is not paused is 409", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await rj.enqueue(tx, { kind: "ping", payload: {} });
      await refused(act(tx, "outreach.runner.resume", { id: j.id }), 409, "not_paused");
      await rj.claim(tx, { by: "mac", kinds: ["ping"] });
      await rj.pause(tx, j.id, { until: new Date(Date.now() + 3600_000), note: "gemini_daily_limit" });
      const r = await act(tx, "outreach.runner.resume", { id: j.id });
      assert.equal(r.job.status, "queued");
      await refused(act(tx, "outreach.runner.resume", { id: "nope" }), 400);
    });
  });
});

describe("through the real handler on alcance-test (DATA_BACKEND=sql)", () => {
  test("no key and an unknown key are 401, a read-only and a drafts key cannot add a job (403), nothing is added; a send key can", { skip: !existsSync(join(EXPORT, "manifest.json")) && "P1 export folder not found" }, async () => {
    need();
    const { openOld } = await import("../equiv/old-path.mjs");
    const { localVar } = await import("../env.mjs");
    const sql = await import("../../../netlify/functions/lib/db/client.ts");
    const stamp = Date.now(), keys = { read: `akey_madeupread${stamp}`, drafts: `akey_madeupdrafts${stamp}`, send: `akey_madeupsend${stamp}` };
    const ids = ["p4a-read", "p4a-drafts", "p4a-send"];
    process.env.DATA_BACKEND = "sql";
    process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
    for (const k of ["INSTABOX_API_KEY", "GITHUB_DISPATCH_TOKEN", "GITHUB_REPO"]) delete process.env[k];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
    const db = sql.db();
    try {
      await db`delete from runner_jobs`;
      await db`insert into access_keys (id, key_hash, key_hint, kind, agent_id, scope) values
        (${ids[0]}, ${ac.hashKey(keys.read)}, 'read', 'agent', 'p4a-agent', 'read'),
        (${ids[1]}, ${ac.hashKey(keys.drafts)}, 'drft', 'agent', 'p4a-agent', 'drafts'),
        (${ids[2]}, ${ac.hashKey(keys.send)}, 'send', 'agent', 'p4a-agent', 'send')`;
      const old = await openOld(EXPORT, { allowDb: true });
      const call = (key, action, params = {}) => old.raw({ httpMethod: "POST", path: "/.netlify/functions/command", headers: key ? { "x-api-key": key } : {}, body: JSON.stringify({ action, params }) });
      const add = { kind: "ping", payload: { steps: 1 } };
      for (const [action, params] of [["outreach.runner.enqueue", add], ["outreach.runner.jobs", { ids: [] }], ["outreach.runner.resume", { id: "00000000-0000-0000-0000-000000000000" }]]) {
        assert.equal((await call(null, action, params)).status, 401, `${action} with no key`);
        assert.equal((await call("akey_madeup-unknown", action, params)).status, 401, `${action} with an unknown key`);
        assert.equal((await call(keys.read, action, params)).status, 403, `${action} with a read-only key`);
      }
      assert.equal((await call(keys.drafts, "outreach.runner.enqueue", add)).status, 403, "a drafts key cannot add a job");
      assert.equal((await db`select count(*)::int as c from runner_jobs`)[0].c, 0, "none of the refused calls added a job");
      const ok = await call(keys.send, "outreach.runner.enqueue", add);
      assert.equal(ok.status, 200, JSON.stringify(ok.body).slice(0, 200));
      assert.equal(ok.body.job?.status ?? ok.body.data?.job?.status, "queued");
      console.log("handler on alcance-test: no key 401, unknown key 401, read-only 403, drafts key adding a job 403; send key adding a job 200");
    } finally {
      await db`delete from runner_jobs`;
      await db`delete from access_keys where id = any(${ids})`;
      globalThis.fetch = realFetch;
      delete process.env.DATA_BACKEND; delete process.env.DATABASE_URL;
      await sql.closeDb();
    }
  });
});
