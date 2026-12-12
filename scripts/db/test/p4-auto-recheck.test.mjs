// The campaign page re-checks stale drafts by itself: one status read, at most one recheck_drafts job, followed only while it runs,
// then the list reloads. Fake API and fake clock: no network, no waiting.
import { describe, test, before } from "node:test";
import assert from "node:assert/strict";
let M;
before(async () => { M = await import("../../../src/lib/autoRecheck.ts"); });
const mk = (script) => {
  const log = [], states = [];
  let waited = 0, done = 0;
  const call = async (a, p) => { log.push(a); return script(a, p, log); };
  return { log, states, call, o: (extra = {}) => ({ campaignId: `c${Math.random()}`, call, onState: (s) => states.push(s), onDone: () => { done++; }, wait: async (ms) => { waited += ms; }, cancelled: () => false, ...extra }), get waited() { return waited; }, get done() { return done; } };
};
describe("auto re-check on page open", () => {
  test("nothing stale: one read, no job, no polling", async () => {
    const t = mk((a) => ({ stale: 0, job: null }));
    await M.autoRecheck(t.o());
    assert.deepEqual(t.log, ["outreach.emails.recheck_status"]);
    assert.equal(t.done, 0);
  });
  test("nothing stale: the same campaign is not asked again for 10 minutes (moving between pages makes no call), then it is", async () => {
    let t = 0;
    const a = mk((x) => ({ stale: 0, job: null }));
    const o = a.o({ campaignId: "same-look", now: () => t });
    await M.autoRecheck(o); await M.autoRecheck(o);
    assert.equal(a.log.length, 1);
    t = M.LOOK_EVERY_MS + 1; await M.autoRecheck(o);
    assert.equal(a.log.length, 2);
  });
  test("12 stale: adds ONE recheck_drafts job, shows progress, reloads the list when done", async () => {
    let polls = 0, enqueued = null;
    const t = mk((a, p) => {
      if (a === "outreach.emails.recheck_status") return { stale: 12, job: null };
      if (a === "outreach.runner.enqueue") { enqueued = p; return { job: { id: "j1" } }; }
      polls++; return { jobs: [{ id: "j1", status: polls < 3 ? "running" : "done", progress_done: polls * 4, progress_total: 12 }] };
    });
    await M.autoRecheck(t.o());
    assert.equal(enqueued.kind, "recheck_drafts");
    assert.ok(enqueued.payload.campaign_id);
    assert.equal(t.log.filter((x) => x === "outreach.runner.enqueue").length, 1);
    assert.deepEqual(t.states[0], { phase: "running", total: 12, done: 0 });
    assert.ok(t.states.some((s) => s.phase === "running" && s.done === 4 && s.total === 12));
    assert.equal(t.states.at(-1).phase, "idle");
    assert.equal(t.done, 1, "the list is reloaded once, when the job is done");
    assert.equal(polls, 3);
  });
  test("a job already running is followed, not added again", async () => {
    const t = mk((a) => a === "outreach.emails.recheck_status" ? { stale: 5, job: { id: "j9", status: "running", progress_done: 1, progress_total: 5 } } : { jobs: [{ id: "j9", status: "done", progress_done: 5, progress_total: 5 }] });
    await M.autoRecheck(t.o());
    assert.ok(!t.log.includes("outreach.runner.enqueue"));
    assert.equal(t.done, 1);
  });
  test("the same campaign twice at once starts only one", async () => {
    const t = mk((a) => a === "outreach.emails.recheck_status" ? { stale: 3, job: null } : a === "outreach.runner.enqueue" ? { job: { id: "j2" } } : { jobs: [{ id: "j2", status: "done" }] });
    const o = t.o({ campaignId: "same" });
    await Promise.all([M.autoRecheck(o), M.autoRecheck(o)]);
    assert.equal(t.log.filter((x) => x === "outreach.emails.recheck_status").length, 1);
    assert.equal(t.log.filter((x) => x === "outreach.runner.enqueue").length, 1);
  });
  test("a failed or paused job stops the watching; polling is bounded when a job never finishes", async () => {
    const f = mk((a) => a === "outreach.emails.recheck_status" ? { stale: 3, job: { id: "j3", status: "queued" } } : { jobs: [{ id: "j3", status: "failed" }] });
    await M.autoRecheck(f.o());
    assert.equal(f.done, 0);
    assert.equal(f.log.filter((x) => x === "outreach.runner.jobs").length, 1);
    const s = mk((a) => a === "outreach.emails.recheck_status" ? { stale: 3, job: { id: "j4", status: "queued" } } : { jobs: [{ id: "j4", status: "queued" }] });
    await M.autoRecheck(s.o());
    assert.equal(s.log.filter((x) => x === "outreach.runner.jobs").length, M.MAX_POLLS);
    assert.equal(s.waited, M.MAX_POLLS * 3000);
  });
  test("leaving the page stops it", async () => {
    let stop = false;
    const t = mk((a) => { if (a === "outreach.runner.jobs") stop = true; return a === "outreach.emails.recheck_status" ? { stale: 3, job: { id: "j5", status: "running" } } : { jobs: [{ id: "j5", status: "running" }] }; });
    await M.autoRecheck(t.o({ cancelled: () => stop }));
    assert.equal(t.log.filter((x) => x === "outreach.runner.jobs").length, 1);
  });
});
