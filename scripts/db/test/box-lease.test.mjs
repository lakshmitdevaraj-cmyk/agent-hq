// InstaBox pauses a machine 30 minutes after the last API call, even with a suite running on it (13 Dec final run). test:box takes an
// "activity lease" before it starts anything. Fake InstaBox here: no network, no database, no key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { startWithLease, releaseIfDone, taskFor, TTL_SECONDS } from "../boxlease.mjs";

const NOW = Date.parse("2026-12-14T03:00:00Z");
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const box = (o = {}) => ({ id: "m_made_up", maxRunMinutes: 120, runStartedAt: ago(5), ...o });
function fake({ put = [200], machine = box() } = {}) {
  const calls = [];
  const request = async (method, path, body) => {
    calls.push([method, path, body]);
    if (method === "PUT") return { status: put.length > 1 ? put.shift() : put[0], text: "" };
    if (method === "GET") return { status: 200, text: JSON.stringify([machine]) };
    return { status: 200, text: "" };
  };
  return { calls, request };
}
const LEASE = "/v1/machines/m_made_up/activity-leases/suite-1";
const go = (f, o = {}) => { const started = []; return { started, run: startWithLease({ request: f.request, id: "m_made_up", task: "suite-1", needMinutes: 70, now: () => NOW, wait: async () => {}, start: async () => { started.push(f.calls.length); return "ran"; }, ...o }) }; };

test("the lease is taken for an hour before the run starts", async () => {
  const f = fake(), { started, run } = go(f);
  assert.equal(await run, "ran");
  assert.equal(TTL_SECONDS, 3600);
  assert.deepEqual(f.calls[0], ["PUT", LEASE, { ttlSeconds: 3600 }]);
  assert.equal(started.length, 1);
  assert.ok(started[0] >= 1, "after the lease");
  assert.ok(!f.calls.some(([m]) => m === "DELETE"), "kept while the run goes on");
});

test("a refused lease starts nothing", async () => {
  const f = fake({ put: [403] }), { started, run } = go(f);
  await assert.rejects(run, /did not give the lease \(403\).*nothing was started/);
  assert.equal(started.length, 0);
});

test("a machine still waking (409) is asked again", async () => {
  const f = fake({ put: [409, 200] }), { started, run } = go(f);
  await run;
  assert.equal(f.calls.filter(([m]) => m === "PUT").length, 2);
  assert.equal(started.length, 1);
});

test("too little of the 120 minutes left: the lease is given back and nothing starts", async () => {
  const f = fake({ machine: box({ runStartedAt: ago(60) }) }), { started, run } = go(f);
  await assert.rejects(run, /only 60 minutes.*nothing was started/);
  assert.equal(started.length, 0);
  assert.deepEqual(f.calls.at(-1).slice(0, 2), ["DELETE", LEASE]);
});

test("no run limit, or enough left for a short run, is fine", async () => {
  await go(fake({ machine: box({ maxRunMinutes: -1, runStartedAt: ago(600) }) })).run;
  await go(fake({ machine: box({ runStartedAt: ago(60) }) }), { needMinutes: 30 }).run;
});

test("reading a finished log releases that run's lease; a running one is left alone", async () => {
  for (const [text, done] of [["run-suite: 151 files.\n", false], ["total 44 min 1 s, tests 3, pass 3, fail 0; logs in /x", true], ["\nrun-suite: STOPPED at 60 minutes (the whole suite", true]]) {
    const f = fake();
    assert.equal(await releaseIfDone({ request: f.request, id: "m_made_up", log: "suite-1.log", text }), done, text);
    assert.deepEqual(f.calls.map((c) => c.slice(0, 2)), done ? [["DELETE", LEASE]] : []);
  }
  assert.equal(taskFor("suite-1.log"), "suite-1");
});
