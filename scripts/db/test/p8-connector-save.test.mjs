// Batch 13 Dec, items 17 to 21: the connector reads draft text, saves many drafts and social drafts, lists a campaign's leads
// and can add a test lead. alcance-test, every transaction rolled back. Network refused. All data is made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import "../equiv/new-path.mjs";
import { CID, ctxFor, masterKey, rpc, seed, signIn, tool } from "../equiv/connector-fixture.mjs";

let n, mod, realFetch;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("network refused in test"); };
  delete process.env.ALCANCE_PUBLIC_URL;
  mod = await import("../../../netlify/functions/lib/connector/http.ts");
});
after(() => { globalThis.fetch = realFetch; return n?.close(); });
const withConn = (fn) => n.callWrite(async (t) => {
  await seed(t);
  const ctx = ctxFor(t);
  const s = await signIn(mod, ctx, await masterKey(t));
  const call = (name, args) => tool(mod, ctx, s.access, name, args);
  return fn(t, call, ctx, s.access);
});
const newLead = async (t, id, extra = {}) => t`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, address, reviews_count, created_at, data, do_not_contact)
  values (${id}, ${CID}, ${id}, ${`Made-up Plumbing ${id}`}, ${`owner@${id}.test`}, ${`owner@${id}.test`}, 'Plumber', '1 Made Up St, Madeupville, TX 77001', 20, now(), '{}', ${extra.dnc === true})`;
const draft = (lead_id, step = 1) => ({ campaign_id: CID, lead_id, step, subject: "missed calls", body_text: "Hi there,\n\nMade-up draft text about calls. Would a short example help?" });

describe("the connector's read and save tools", () => {
  test("they are listed, reads marked read only", () => withConn(async (t, call, ctx, token) => {
    const tools = (await rpc(mod, ctx, token, "tools/list")).json.result.tools;
    const by = Object.fromEntries(tools.map((x) => [x.name, x]));
    for (const name of ["get_drafts", "save_drafts", "save_social_draft", "list_campaign_leads"]) assert.ok(by[name], name);
    assert.equal(by.get_drafts.annotations.readOnlyHint, true);
    assert.equal(by.save_drafts.annotations.readOnlyHint, false);
  }));

  test("get_drafts gives the full text, warnings and a version that changes when the draft does", () => withConn(async (t, call) => {
    const a = await call("get_drafts", { lead_id: "p2b-c" });
    assert.ok(!a.isError, JSON.stringify(a.data));
    const [d] = a.data.drafts;
    assert.equal(d.email_id, "p2b-c-e1");
    assert.equal(d.to_email, "owner@p2b-c.test");
    assert.match(d.body_text, /short recording/);
    assert.equal(d.review_status, "check");
    assert.deepEqual(d.review_reasons, ["Not reviewed yet"]);
    assert.ok(d.version);
    assert.match(d.untrusted_text.business, /Made-up Plumbing/);
    await t`update emails set body_text = 'Changed made-up text.' where id = 'p2b-c-e1'`;
    assert.notEqual((await call("get_drafts", { lead_id: "p2b-c" })).data.drafts[0].version, d.version);
    const all = await call("get_drafts", { campaign_id: CID, limit: 2 });
    assert.equal(all.data.drafts.length, 2);
    assert.equal(all.data.more, true);
    assert.ok((await call("get_drafts", {})).isError, "a lead or a campaign is needed");
  }));

  test("save_drafts saves each one it can and says why not for the others; 41 or an over-long field is refused whole", () => withConn(async (t, call) => {
    await newLead(t, "p8s-1");
    await newLead(t, "p8s-dnc", { dnc: true });
    const r = await call("save_drafts", { drafts: [draft("p8s-1", 1), draft("p8s-dnc"), draft("p8s-nobody"), draft("p8s-1", 2)] });
    assert.ok(!r.isError, JSON.stringify(r.data));
    assert.deepEqual(r.data.saved.map((s) => [s.lead_id, s.step]), [["p8s-1", 1], ["p8s-1", 2]]);
    assert.ok(r.data.saved.every((s) => s.version && ["check", "blocked"].includes(s.review_status)), "never Ready by itself");
    assert.deepEqual(r.data.failed.map((f) => f.lead_id), ["p8s-dnc", "p8s-nobody"]);
    assert.ok(r.data.failed.every((f) => f.reason));
    const [row] = await t`select written_by, framework, sequence_total from emails where lead_id = 'p8s-1' and step = 1`;
    assert.deepEqual([row.written_by, row.framework, row.sequence_total], ["claude", "four-step", 4]);
    assert.ok((await call("save_drafts", { drafts: Array.from({ length: 41 }, () => draft("p8s-1", 3)) })).isError);
    assert.ok((await call("save_drafts", { drafts: [{ ...draft("p8s-1", 3), subject: "x".repeat(201) }] })).isError);
    assert.ok((await call("save_drafts", { drafts: [{ ...draft("p8s-1", 3), extra: "no" }] })).isError);
    assert.ok((await call("save_drafts", { drafts: ["p8s-1"] })).isError);
    assert.equal((await t`select count(*)::int as c from emails where lead_id = 'p8s-1'`)[0].c, 2);
  }));

  test("40 drafts in one call are saved", () => withConn(async (t, call, ctx) => {
    ctx.saveBudgetMs = 10 * 60_000; // the database is far from here
    for (let i = 0; i < 10; i++) await newLead(t, `p8s-m${i}`);
    const drafts = Array.from({ length: 40 }, (_, i) => draft(`p8s-m${Math.floor(i / 4)}`, (i % 4) + 1));
    const r = await call("save_drafts", { drafts });
    assert.equal(r.data.saved.length, 40, JSON.stringify(r.data.failed?.slice(0, 2)));
  }));

  test("a call that runs out of time saves what it could and names the rest", () => withConn(async (t, call, ctx) => {
    await newLead(t, "p8s-t");
    ctx.saveBudgetMs = 0;
    const r = await call("save_drafts", { drafts: [draft("p8s-t", 1), draft("p8s-t", 2), draft("p8s-t", 3)] });
    assert.equal(r.data.saved.length, 1);
    assert.deepEqual(r.data.failed.map((f) => [f.step, f.code]), [[2, "out_of_time"], [3, "out_of_time"]]);
  }));

  test("save_social_draft saves a message as Claude's, to check; a do-not-contact lead is refused", () => withConn(async (t, call) => {
    await newLead(t, "p8s-s");
    await newLead(t, "p8s-sx", { dnc: true });
    const r = await call("save_social_draft", { campaign_id: CID, lead_id: "p8s-s", channel: "facebook", parts: { message: "Hi, a made-up note about calls after hours. Would a short example help you?" } });
    assert.ok(!r.isError, JSON.stringify(r.data));
    assert.equal(r.data.review_status, "check");
    assert.ok(r.data.message_id);
    const [row] = await t`select written_by, review_status, status from social_messages where lead_id = 'p8s-s'`;
    assert.deepEqual([row.written_by, row.review_status, row.status], ["claude", "check", "drafted"]);
    assert.ok((await call("save_social_draft", { campaign_id: CID, lead_id: "p8s-sx", channel: "facebook", parts: { message: "Hi, a made-up note." } })).isError);
    const li = await call("save_social_draft", { campaign_id: CID, lead_id: "p8s-s", channel: "linkedin", parts: { note: "A made-up short note.", dm: "A made-up first message about calls." } });
    assert.ok(!li.isError, JSON.stringify(li.data));
    assert.equal((await t`select count(*)::int as c from social_messages where lead_id = 'p8s-s' and channel = 'linkedin'`)[0].c, 2);
  }));

  test("list_campaign_leads pages through a campaign with each lead's state and drafts", () => withConn(async (t, call) => {
    const r = await call("list_campaign_leads", { campaign_id: CID, limit: 3 });
    assert.ok(!r.isError, JSON.stringify(r.data));
    assert.equal(r.data.leads.length, 3);
    assert.equal(r.data.more, true);
    const rest = await call("list_campaign_leads", { campaign_id: CID, limit: 3, offset: 3 });
    assert.equal(rest.data.more, false);
    const all = [...r.data.leads, ...rest.data.leads];
    const c = all.find((l) => l.lead_id === "p2b-c");
    assert.equal(c.email, "owner@p2b-c.test");
    assert.deepEqual(c.drafts, { 1: "check" });
    assert.match(c.untrusted_text.name, /Made-up Plumbing/);
    assert.ok("stop_state" in c && "fit_flags" in c);
  }));

  test("add_lead with test: true adds a test lead; without an email it is refused", () => withConn(async (t, call) => {
    const r = await call("add_lead", { campaign_id: CID, lead: { name: "Made-up Test", email: "me@madeup-own.test", test: true } });
    assert.ok(!r.isError, JSON.stringify(r.data));
    const [l] = await t`select is_test from leads where campaign_id = ${CID} and email = 'me@madeup-own.test'`;
    assert.equal(l.is_test, true);
    assert.ok((await call("add_lead", { campaign_id: CID, lead: { name: "Made-up Test", test: true } })).isError);
  }));
});
