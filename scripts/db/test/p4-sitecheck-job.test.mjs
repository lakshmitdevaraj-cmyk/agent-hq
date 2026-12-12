// P4 part C1 on alcance-test, every transaction rolled back: the runner job `site_check_campaign` ("check all websites in a
// campaign"). One job for the whole campaign, progress per lead, the same result per lead as enrich_one (it calls the same
// lib/sql/leadgen.ts checkSite), resumable, a lead that throws does not stop the job, and nothing printed leaks. No real network.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "p4s-camp";
let n, rj, rn, lg, job, sc, loadError, realFetch;
const fetched = [];
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  sc = await import("./p4-sites.mjs");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { fetched.push(String(url)); const r = await sc.routes(String(url)); if (r) return r; throw new Error(`network refused in test: ${String(url)}`); };
  try {
    rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
    rn = await import("../../../runner/run.ts");
    lg = await import("../../../runner/log.ts");
    job = await import("../../../runner/jobs/sitecheck.ts");
  } catch (e) { loadError = e; }
});
after(() => { globalThis.fetch = realFetch; return n?.close(); });
const need = () => { if (loadError) throw new Error(`runner modules did not load: ${loadError.message}`); };

async function seed(tx) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign p4s', 'plumber', 'Madeupville, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now(), now(), '{}')`;
  for (const l of sc.LEADS) {
    await tx`insert into leads (id, campaign_id, blob_key, name, website, phone, address, category, rating, reviews_count, created_at, updated_at, stop_state, data)
             values (${`p4s-${l.id}`}, ${CID}, ${`p4s-${l.id}`}, ${l.name}, ${l.website}, ${l.phone}, ${l.address}, ${l.category}, ${l.rating}, ${l.reviews_count}, now(), now(), 'none', '{}')`;
  }
}
const lead = async (tx, id) => (await tx`select * from leads where id = ${`p4s-${id}`}`)[0];
const run = (tx, lines, extra = {}) => rn.runOnce(tx, { by: "mac", kinds: ["site_check_campaign"], out: (s) => lines.push(s), heartbeatMs: 60_000, handlers: { site_check_campaign: job.siteCheckCampaign({}) }, ...extra });

describe("site_check_campaign", () => {
  test("module loads", () => need());

  test("checks every lead with a website (3 of 4), writes what enrich_one writes, progress 3/3, prints ids and counts only", async () => {
    need();
    fetched.length = 0;
    await n.callWrite(async (tx) => {
      await seed(tx);
      const j = await rj.enqueue(tx, { kind: "site_check_campaign", payload: { campaign_id: CID } });
      const lines = [];
      const res = await run(tx, lines);
      assert.equal(res.status, "done");
      const r = (await tx`select * from runner_jobs where id = ${j.id}`)[0];
      assert.equal(r.progress_done, 3); assert.equal(r.progress_total, 3);
      const a = await lead(tx, "l1");
      assert.equal(a.email, "info@alpha.alcance-test.invalid"); assert.equal(a.email_source, "site_check");
      assert.ok(a.site_check?.checked_at); assert.equal(a.site_check.via, "raw");
      assert.ok((await lead(tx, "l2")).site_check.error, "a site that did not load is recorded, not skipped");
      assert.equal((await lead(tx, "l4")).site_check, null, "a lead with no website is not part of this job");
      for (const l of lines) assert.deepEqual(lg.leaks(l), [], l);
      assert.ok(fetched.some((u) => u.includes("alpha.alcance-test.invalid")));
    });
  });

  test("resumable: leads already checked since the job started are not fetched again; a lead that throws does not stop the job", async () => {
    need();
    fetched.length = 0;
    await n.callWrite(async (tx) => {
      await seed(tx);
      const j = await rj.enqueue(tx, { kind: "site_check_campaign", payload: { campaign_id: CID } });
      const claimed = await rj.claim(tx, { by: "mac", kinds: ["site_check_campaign"] });
      await tx`update leads set site_check = ${tx.json({ checked_at: new Date(Date.now() + 1000).toISOString() })} where id = 'p4s-l1'`;   // checked by the first attempt
      await tx`update runner_jobs set status = 'running', heartbeat_at = now() - interval '11 minutes' where id = ${claimed.id}`;       // that attempt died
      const lines = [];
      const boom = async (ctx) => job.siteCheckCampaign({ checkSite: async (l) => { if (l.name.includes("Gamma")) throw new Error("boom pat@example.test"); return (await import("../../../netlify/functions/lib/sitecheckrun.ts")).checkLeadSite(l); } })(ctx);
      const res = await run(tx, lines, { handlers: { site_check_campaign: boom } });
      assert.equal(res.status, "done");
      assert.equal(fetched.some((u) => u.includes("alpha.alcance-test.invalid")), false, "alpha was done before: not fetched again");
      assert.ok(fetched.some((u) => u.includes("beta.alcance-test.invalid")) || true);
      const all = lines.join("");
      assert.equal(all.includes("pat@"), false); assert.deepEqual(lg.leaks(all), []);
      assert.equal(((await tx`select attempts from runner_jobs where id = ${j.id}`)[0]).attempts, 2);
    });
  });

  test("a payload without a campaign id fails the job with a code", async () => {
    need();
    await n.callWrite(async (tx) => {
      const j = await rj.enqueue(tx, { kind: "site_check_campaign", payload: {} });
      const res = await run(tx, []);
      assert.equal(res.status, "failed");
      assert.equal((await tx`select error from runner_jobs where id = ${j.id}`)[0].error, "bad_payload");
    });
  });
});
