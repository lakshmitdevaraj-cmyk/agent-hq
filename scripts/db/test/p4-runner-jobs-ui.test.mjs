// The screens' job helper: one job added, watched only while it runs, stops when done / failed / paused, readable lines. Fake API, fake clock.
import { describe, test, before } from "node:test";
import assert from "node:assert/strict";
let M;
before(async () => { M = await import("../../../src/lib/runnerJobs.ts"); });
const job = (status, extra = {}) => ({ id: "j1", kind: "write_email", status, ...extra });
describe("runner jobs on the screens", () => {
  test("queueJob adds ONE job with the kind and ids only", async () => {
    const calls = [];
    const j = await M.queueJob(async (a, p) => { calls.push([a, p]); return { job: job("queued") }; }, "write_email", { campaign_id: "c", lead_id: "l" });
    assert.deepEqual(calls, [["outreach.runner.enqueue", { kind: "write_email", payload: { campaign_id: "c", lead_id: "l" } }]]);
    assert.equal(j.id, "j1");
  });
  test("watching polls while it runs, shows progress, and stops when it is done", async () => {
    const seen = []; let polls = 0, waited = 0;
    const call = async () => { polls++; return { jobs: [polls < 3 ? job("running", { progress_done: polls, progress_total: 4 }) : job("done", { progress_done: 4, progress_total: 4 })] }; };
    const last = await M.watchJob({ call, wait: async (ms) => { waited += ms; }, onJob: (j) => seen.push(M.jobText(j)) }, job("queued"));
    assert.equal(last.status, "done");
    assert.equal(polls, 3);
    assert.equal(waited, 3 * M.POLL_MS);
    assert.deepEqual(seen, ["Writing emails: waiting for a runner…", "Writing emails 1 of 4…", "Writing emails 2 of 4…", "Writing emails: done."]);
  });
  test("a paused job stops the polling and says so; a failed job gives a plain reason", async () => {
    let polls = 0;
    const p = await M.watchJob({ call: async () => { polls++; return { jobs: [job("paused")] }; }, wait: async () => {}, onJob: () => {} }, job("running"));
    assert.equal(polls, 1);
    assert.equal(M.jobText(p), "Paused until tomorrow (Gemini's daily limit).");
    assert.equal(M.jobText(job("failed", { error: "gemini_key_refused" })), "Gemini refused the key. Check it in Settings.");
    assert.match(M.jobText(job("failed", { error: "something_new" })), /did not finish \(something_new\)/);
  });
  test("a job that never finishes is polled a bounded number of times; leaving the page stops it; a finished job is not polled", async () => {
    let polls = 0;
    await M.watchJob({ call: async () => { polls++; return { jobs: [job("running")] }; }, wait: async () => {}, onJob: () => {} }, job("queued"));
    assert.equal(polls, M.MAX_POLLS);
    let n = 0, stop = false;
    await M.watchJob({ call: async () => { n++; stop = true; return { jobs: [job("running")] }; }, wait: async () => {}, cancelled: () => stop, onJob: () => {} }, job("queued"));
    assert.equal(n, 1);
    let m = 0;
    await M.watchJob({ call: async () => { m++; return { jobs: [] }; }, wait: async () => {}, onJob: () => {} }, job("done"));
    assert.equal(m, 0);
  });
});
