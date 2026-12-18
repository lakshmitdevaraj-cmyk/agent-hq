// Batch 18 Dec, item 9: start a campaign from the connector. Neon (rolled back); Apify is faked, every other call refused.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { ctxFor, masterKey, seed, signIn, tool } from "../equiv/connector-fixture.mjs";

let n, mod, realFetch;
const apify = [];
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    if (!url.startsWith("https://api.apify.com/")) throw new Error("network refused in test");
    apify.push(JSON.parse(init?.body ?? "{}"));
    return new Response(JSON.stringify({ data: { id: "made-up-run", defaultDatasetId: "made-up-set", status: "RUNNING" } }), { status: 201, headers: { "content-type": "application/json" } });
  };
  delete process.env.ALCANCE_PUBLIC_URL;
  mod = await import("../../../netlify/functions/lib/connector/http.ts");
});
after(() => { globalThis.fetch = realFetch; return n?.close(); });
const withConn = (fn, { key = true } = {}) => n.callWrite(async (t) => {
  await seed(t);
  apify.length = 0;
  await t`delete from service_config where service = 'apify'`;
  if (key) await t`insert into service_config (service, data) values ('apify', ${t.json({ key: "made-up-apify-key" })})`;
  const ctx = ctxFor(t);
  const s = await signIn(mod, ctx, await masterKey(t));
  return fn(t, (name, args) => tool(mod, ctx, s.access, name, args));
});
const ask = { name: "Made-up Roofers B18", search_terms: ["roofer", "roof repair"], location: "Madeupville, TX", max_results: 40 };

describe("item 9: estimate_lead_search and start_campaign", () => {
  test("the estimate reads only; a start without it or with a wrong one is refused and spends nothing", () => withConn(async (t, call) => {
    const e = (await call("estimate_lead_search", ask)).data;
    assert.deepEqual([e.places, e.estimated_cost_usd], [40, "0.28"]);
    assert.equal(apify.length, 0);
    assert.equal((await call("start_campaign", ask)).data.code, "bad_arguments");
    assert.equal((await call("start_campaign", { ...ask, estimated_cost_usd: "0.01" })).data.code, "wrong_estimate");
    assert.equal(apify.length, 0);
    assert.equal((await t`select count(*)::int as n from campaigns where name = ${ask.name}`)[0].n, 0);
  }));
  test("one start: the campaign, the search and the import job, as the app makes them; a repeat is refused", () => withConn(async (t, call) => {
    const r = await call("start_campaign", { ...ask, estimated_cost_usd: "0.28" });
    assert.equal(r.isError, false, JSON.stringify(r.data));
    assert.equal(apify.length, 1);
    assert.equal(apify[0].maxCrawledPlacesPerSearch, 20);
    const cid = r.data.campaign_id;
    const [job] = await t`select status, data from campaign_jobs where campaign_id = ${cid} and kind = 'leads'`;
    assert.equal(job.status, "searching");
    assert.equal(job.data.apify_run_id, "made-up-run");
    assert.equal((await t`select count(*)::int as n from runner_jobs where kind = 'lead_import' and payload->>'campaign_id' = ${cid}`)[0].n, 1);
    assert.equal((await call("start_campaign", { ...ask, estimated_cost_usd: "0.28" })).data.code, "duplicate_campaign");
    assert.equal(apify.length, 1);
  }));
  test("no Apify key: refused, nothing made", () => withConn(async (t, call) => {
    const r = await call("start_campaign", { ...ask, estimated_cost_usd: "0.28" });
    assert.equal(r.data.code, "apify_not_set_up");
    assert.equal((await t`select count(*)::int as n from campaigns where name = ${ask.name}`)[0].n, 0);
  }, { key: false }));
  test("it asks every time: a send-level tool", async () => {
    const { TOOLS } = await import("../../../netlify/functions/lib/connector/tools.ts");
    assert.equal(TOOLS.find((x) => x.name === "start_campaign").level, "send");
    assert.equal(TOOLS.find((x) => x.name === "estimate_lead_search").level, "read");
  });
});
