// Batch 13 Dec, item 14: a job with no page open goes InstaBox, then GitHub at 2 minutes, then Netlify at 5 minutes.
// Fake network and fake runners (no outside call). alcance-test, every transaction rolled back. All data is made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

let n, rj, rn, wake, fallback, actions, ui;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
  rn = await import("../../../runner/run.ts");
  wake = await import("../../../netlify/functions/lib/runnerwake.ts");
  fallback = await import("../../../runner/netlify.ts");
  actions = await import("../../../netlify/functions/lib/sql/runneractions.ts");
  ui = await import("../../../src/lib/runnerJobs.ts");
});
after(() => n?.close());

const ENV = { GITHUB_DISPATCH_TOKEN: "made-up", GITHUB_REPO: "made/up", URL: "https://made-up.test" };
const net = () => {
  const calls = [];
  return { calls, fetch: async (url, init) => { calls.push({ url: String(url), body: init?.body }); return new Response(null, { status: String(url).includes("github") ? 204 : 202 }); } };
};
// Each test works on its own job and its own kind, so jobs already on the test database are never claimed.
const KIND = "ping";
const make = async (tx) => (await rj.enqueue(tx, { kind: KIND, payload: {} })).id;
const age = (tx, id, min) => tx`update runner_jobs set created_at = now() - make_interval(secs => ${min * 60}) where id = ${id}`;
const row = async (tx, id) => (await tx`select status, taken_by, attempts, state, progress_done from runner_jobs where id = ${id}`)[0];
const tx_ = (fn) => n.callWrite(fn);

describe("who takes a job nobody has taken", () => {
  test("under 2 minutes nothing happens; at 2 minutes one GitHub dispatch; at 5 minutes Netlify; once taken, nothing", () => tx_(async (tx) => {
    const id = await make(tx), f = net(), d = { env: ENV, fetch: f.fetch };
    await age(tx, id, 1);
    assert.equal(await wake.watchStep(tx, id, d), "wait");
    assert.equal(f.calls.length, 0);
    assert.equal(await fallback.netlifyMayRun(tx, id), false, "too early for Netlify, whoever asks");
    await age(tx, id, 2.5);
    assert.equal(await wake.watchStep(tx, id, d), "wait");
    assert.equal(await wake.watchStep(tx, id, d), "wait");
    assert.equal(f.calls.filter((c) => c.url.includes("github")).length, 1);
    await age(tx, id, 5.1);
    assert.equal(await wake.watchStep(tx, id, d), "run_netlify");
    assert.equal(await fallback.netlifyMayRun(tx, id), true);
    await rj.claim(tx, { by: "github", id });
    assert.equal(await wake.watchStep(tx, id, d), "done");
    assert.equal(await fallback.netlifyMayRun(tx, id), false, "GitHub has it");
  }));

  test("one winner: once Netlify claims the job no other runner gets it", () => tx_(async (tx) => {
    const id = await make(tx);
    assert.equal((await rj.claim(tx, { by: "netlify", id })).id, id);
    assert.equal(await rj.claim(tx, { by: "instabox", id }), null);
  }));

  test("queueing from the app starts the watcher; Resume starts it again, counting the 5 minutes from the resume", () => tx_(async (tx) => {
    const f = net(), deps = { env: ENV, fetch: f.fetch };
    const r = await actions.runRunnerAction(tx, "outreach.runner.enqueue", { kind: "recheck_drafts", payload: { campaign_id: "p8f-made" } }, deps);
    const watch = () => f.calls.filter((c) => c.url === "https://made-up.test/.netlify/functions/runner-watch-background");
    assert.equal(watch().length, 1);
    assert.deepEqual(JSON.parse(watch()[0].body), { id: r.job.id });
    await age(tx, r.job.id, 60);
    await rj.pause(tx, r.job.id, { until: new Date(Date.now() + 3600_000), note: "gemini_daily_limit" });
    await actions.runRunnerAction(tx, "outreach.runner.resume", { id: r.job.id }, deps);
    assert.equal(watch().length, 2);
    assert.equal(await fallback.netlifyMayRun(tx, r.job.id), false, "InstaBox and GitHub get their turn again");
  }));
});

describe("a job on Netlify puts itself back before the time limit", () => {
  const slow = (seen) => async (ctx) => {
    for (let i = Number(ctx.state.next ?? 0); i < 3; i++) {
      seen.push(i);
      await ctx.saveState({ next: i + 1 });
      await ctx.progress({ done: i + 1, total: 3, note: "pinging" });
      if (i < 2) ctx.checkTime();
    }
  };
  const run = (tx, id, handler, extra = {}) => rn.runOnce(tx, { by: "netlify", id, out: () => {}, handlers: { [KIND]: handler }, ...extra });

  test("it is queued again, may run on Netlify at once, and carries on where it stopped", () => tx_(async (tx) => {
    const id = await make(tx), seen = [];
    assert.equal((await run(tx, id, slow(seen), { deadlineMs: -1 })).status, "requeued");
    assert.equal((await row(tx, id)).status, "queued");
    assert.equal(await fallback.netlifyMayRun(tx, id), true);
    assert.equal((await run(tx, id, slow(seen))).status, "done");
    assert.deepEqual(seen, [0, 1, 2]);
  }));

  test("without a deadline nothing is ever put back", () => tx_(async (tx) => {
    const id = await make(tx), seen = [];
    assert.equal((await run(tx, id, slow(seen))).status, "done");
    assert.deepEqual(seen, [0, 1, 2]);
  }));

  test("a browser check keeps its Apify run, so it is never paid for twice", () => tx_(async (tx) => {
    const { browserCheck } = await import("../../../runner/jobs/browsercheck.ts");
    const CID = "p8f-camp";
    await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, created_at, updated_at, data)
             values (${CID}, ${CID}, 'Made-up Campaign p8f', 'plumber', 'Madeupville, TX', 'US', 'America/Chicago', true, now(), now(), '{}')`;
    await tx`insert into leads (id, campaign_id, blob_key, name, website, created_at, updated_at, stop_state, site_check, data)
             values ('p8f-l1', ${CID}, 'p8f-l1', 'Made-up Plumbing', 'https://made-up-p8f.test', now(), now(), 'none', ${tx.json({ needs_browser: true })}, '{}')`;
    const seen = { start: 0, status: 0 };
    const apify = { start: async () => { seen.start++; return { runId: "made-run" }; }, status: async () => ({ status: ++seen.status < 3 ? "RUNNING" : "SUCCEEDED", datasetId: "made-set" }), items: async () => [] };
    const handler = browserCheck({ apify, pollMs: 1 });
    const job = await rj.enqueue(tx, { kind: "browser_check", payload: { campaign_id: CID } });
    const go = (extra) => rn.runOnce(tx, { by: "netlify", id: job.id, out: () => {}, handlers: { browser_check: handler }, ...extra });
    assert.equal((await go({ deadlineMs: -1 })).status, "requeued");
    assert.equal((await go({})).status, "done");
    assert.equal(seen.start, 1);
  }));

  test("the fallback runs the existing kinds: recheck, screenshot cleanup and ping", () => tx_(async (tx) => {
    const { handlers } = await import("../../../runner/kinds.ts");
    assert.deepEqual(actions.RUNNER_KINDS.filter((k) => !handlers[k]), []);
    for (const kind of ["recheck_drafts", "screenshot_cleanup", "ping"]) {
      const job = await rj.enqueue(tx, { kind, payload: kind === "recheck_drafts" ? { campaign_id: "p8f-none" } : {} });
      assert.equal((await rn.runOnce(tx, { by: "netlify", id: job.id, out: () => {}, handlers, deadlineMs: 60_000 })).status, "done", kind);
      assert.equal((await row(tx, job.id)).taken_by, "netlify");
    }
  }));
});

test("the screen says when Netlify ran a job", () => {
  assert.match(ui.jobText({ id: "x", kind: "write_email", status: "done", taken_by: "netlify" }), /InstaBox and GitHub didn't take this job, so Netlify ran it/);
  assert.doesNotMatch(ui.jobText({ id: "x", kind: "write_email", status: "done", taken_by: "instabox" }), /Netlify/);
});
