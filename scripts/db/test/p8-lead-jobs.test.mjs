// Batch 13 Dec, items 12 and 13: "Check websites" and the lead import as runner jobs, with no page open.
// Fake Apify and fake site check (no network). alcance-test, every transaction rolled back. All data is made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "p8l-camp";
let n, rj, rn, site, imp, maps, kinds, actions;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
  rn = await import("../../../runner/run.ts");
  site = await import("../../../runner/jobs/sitecheck.ts");
  imp = await import("../../../runner/jobs/leadimport.ts");
  maps = await import("../../../netlify/functions/lib/apifymaps.ts");
  kinds = (await import("../../../runner/kinds.ts")).handlers;
  actions = await import("../../../netlify/functions/lib/sql/runneractions.ts");
});
after(() => n?.close());

async function seed(tx) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign p8l', 'plumber', 'Madeupville, TX', 'US', 'America/Chicago', true, now(), now(), ${tx.json({ structured_query: { searchTerms: ["plumber"], location: "Madeupville, TX", maxResults: 10 } })})`;
}
const searching = (tx) => tx`insert into campaign_jobs (campaign_id, kind, status, data) values (${CID}, 'leads', 'searching', ${tx.json({ apify_run_id: "made-run", apify_dataset_id: "made-set", apify_status: "RUNNING" })})`;
const job = async (tx, kind) => (await tx`select status, total, done, data from campaign_jobs where campaign_id = ${CID} and kind = ${kind}`)[0];
const run = (tx, kind, handler) => rn.runOnce(tx, { by: "mac", kinds: [kind], out: () => {}, handlers: { [kind]: handler } });
const enq = (tx, kind, payload = {}) => rj.enqueue(tx, { kind, payload: { campaign_id: CID, ...payload } });
const ITEMS = [1, 2].map((i) => ({ title: `Made-up Plumbing ${i}`, emails: [`owner${i}@made-lead-${i}.test`], website: `https://made-lead-${i}.test`, address: `${i} Made Up St, Madeupville, TX 77001`, categoryName: "Plumber", placeId: `made-place-${i}`, totalScore: 4.8, reviewsCount: 20 }));
const apify = (statuses) => {
  const seen = { status: 0, items: 0, start: 0 };
  return { seen, deps: {
    apifyKey: async () => "made-up-key",
    startRun: async () => { seen.start++; throw new Error("the job never starts a search"); },
    runStatus: async () => ({ status: statuses[Math.min(seen.status++, statuses.length - 1)], defaultDatasetId: "made-set", statusMessage: "made-up reason" }),
    datasetItems: async () => { seen.items++; return ITEMS; },
  } };
};
const importJob = (a, extra = {}) => imp.leadImportJob({ ...a.deps, wait: async () => {}, ...extra });

describe("lead import as a job", () => {
  test("known to the app and the runners", () => {
    assert.ok(actions.RUNNER_KINDS.includes("lead_import"));
    assert.equal(typeof kinds.lead_import, "function");
    assert.equal(typeof maps.startApifyGoogleMapsRun, "function");
    assert.equal(maps.extractLeadFromApify(ITEMS[0]).name, "Made-up Plumbing 1");
  });

  test("waits for Apify, imports the leads once and never starts a second run", () => n.callWrite(async (tx) => {
    await seed(tx); await searching(tx); await enq(tx, "lead_import");
    const a = apify(["RUNNING", "RUNNING", "SUCCEEDED"]);
    assert.equal((await run(tx, "lead_import", importJob(a))).status, "done");
    assert.deepEqual(a.seen, { status: 3, items: 1, start: 0 });
    assert.equal((await tx`select count(*)::int as n from leads where campaign_id = ${CID}`)[0].n, 2);
    assert.equal((await job(tx, "leads")).status, "ready");
  }));

  test("a failed Apify run fails the job and the campaign says why", () => n.callWrite(async (tx) => {
    await seed(tx); await searching(tx); await enq(tx, "lead_import");
    assert.equal((await run(tx, "lead_import", importJob(apify(["FAILED"])))).status, "failed");
    const j = await job(tx, "leads");
    assert.equal(j.status, "failed");
    assert.match(j.data.error_message, /made-up reason/);
  }));

  test("nothing to import (an open page got there first): the job just finishes", () => n.callWrite(async (tx) => {
    await seed(tx); await enq(tx, "lead_import");
    const a = apify(["SUCCEEDED"]);
    assert.equal((await run(tx, "lead_import", importJob(a))).status, "done");
    assert.equal(a.seen.items, 0);
  }));
});

describe("Check websites as a job", () => {
  const leads = async (tx) => {
    for (const [id, website, test] of [["a", "https://made-a.test", false], ["b", null, false], ["t", "https://made-t.test", true]]) {
      await tx`insert into leads (id, campaign_id, blob_key, name, website, address, category, is_test, created_at, updated_at, stop_state, data)
               values (${`p8l-${id}`}, ${CID}, ${`p8l-${id}`}, ${`Made-up ${id}`}, ${website}, '1 Made Up St, Madeupville, TX 77001', 'Plumber', ${test}, now(), now(), 'none', '{}')`;
    }
  };
  const checkSite = async () => ({ fields: { site_check: { checked_at: new Date().toISOString(), via: "raw" } }, emails: [], fetched: 1, tried: [] });

  test("from the button: every real lead, with or without a website, and the banner ends with its message", () => n.callWrite(async (tx) => {
    await seed(tx); await leads(tx);
    await enq(tx, "site_check_campaign", { all_leads: true });
    assert.equal((await run(tx, "site_check_campaign", site.siteCheckCampaign({ checkSite }))).status, "done");
    const rows = await tx`select id, site_check is not null as checked from leads where campaign_id = ${CID} order by id`;
    assert.deepEqual(rows.map((r) => [r.id, r.checked]), [["p8l-a", true], ["p8l-b", true], ["p8l-t", false]]);
    const j = await job(tx, "sitecheck");
    assert.deepEqual([j.status, j.total, j.done, j.data.message], ["done", 2, 2, "Nothing was drafted or sent."]);
  }));
});
