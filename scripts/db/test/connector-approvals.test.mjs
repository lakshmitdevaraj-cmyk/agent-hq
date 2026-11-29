// P2b (C3) on Neon dev, every transaction rolled back: approvals happen in Alcance, never in chat. The connector asks
// (request_send_approval / request_mark_ready: a *pending* approval and a link), Lakshmi approves on /approve/<id> with
// her master key in a header, and only then can the connector send exactly those emails, once, within 24 hours.
// Every refusal is shown with AgentMail never called (a stub that records; the real network refused). The connector's
// token can never create or approve an approval. All data is made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { CID, DAY, agentmailStub, ctxFor, masterKey, seed, send, signIn, tool } from "../equiv/connector-fixture.mjs";

let n, mod, approvals, access, loadError, realFetch;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
  delete process.env.ALCANCE_PUBLIC_URL;
  try {
    mod = await import("../../../netlify/functions/lib/connector/http.ts");
    approvals = await import("../../../netlify/functions/lib/alcance/approvals.ts");
    access = await import("../../../netlify/functions/lib/sql/access.ts");
  } catch (e) { loadError = e; }
});
after(() => { globalThis.fetch = realFetch; return n?.close(); });
const need = () => { if (loadError) throw new Error(`lib/connector did not load: ${loadError.message}`); };
/** fn(t, ctx, token, key, am): seeded, signed in, AgentMail stubbed. */
const withConn = (fn) => n.callWrite(async (t) => {
  need();
  await seed(t);
  const am = agentmailStub();
  const ctx = ctxFor(t, { am });
  const key = await masterKey(t);
  const s = await signIn(mod, ctx, key);
  assert.ok(s.access, "signed in");
  return fn(t, ctx, s.access, key, am);
});
const page = (ctx, id, verb, headers = {}) => send(mod.approveResponse, ctx, "POST", `/approve/${id}/${verb}`, { headers: { "content-type": "application/json", ...headers }, json: {} });
const approveAs = (ctx, id, key) => page(ctx, id, "approve", { "x-api-key": key });
const notApproved = (r) => { assert.ok(r.isError, JSON.stringify(r.data).slice(0, 160)); assert.equal(r.data.code, "not_approved", JSON.stringify(r.data).slice(0, 160)); };

describe("request_send_approval", () => {
  test("stores exactly the plan's email ids as pending, returns the link and counts, and never sends", () => withConn(async (t, ctx, token, key, am) => {
    const r = await tool(mod, ctx, token, "request_send_approval", { date: DAY, campaign_id: CID });
    assert.ok(!r.isError, JSON.stringify(r.data).slice(0, 200));
    assert.equal(r.data.status, "pending");
    assert.equal(r.data.count, 2);
    assert.match(r.data.link, new RegExp(`^http://localhost:8888/approve/${r.data.approval_id}$`));
    assert.ok(r.data.approval_id.length >= 21, "an id nobody can guess");
    const [a] = await t`select kind, status, items, requested_by, approved_by, approved_at from approvals where id = ${r.data.approval_id}`;
    assert.equal(a.kind, "send_plan");
    assert.equal(a.status, "pending");
    assert.deepEqual([...a.items].sort(), ["p2b-a-e1", "p2b-b-e1"]);
    assert.match(a.requested_by, /^connector/);
    assert.equal(a.approved_by, null);
    assert.equal(am.calls.length, 0);
  }));

  test("the page shows the exact list (business, step, subject, address) only with the master key", () => withConn(async (t, ctx, token, key) => {
    const r = await tool(mod, ctx, token, "request_send_approval", { date: DAY, campaign_id: CID });
    const shell = await send(mod.approveResponse, ctx, "GET", `/approve/${r.data.approval_id}`);
    assert.equal(shell.status, 200);
    assert.ok(!shell.text.includes("Made-up Plumbing"), "the shell holds no data");
    assert.match(shell.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    assert.equal(shell.headers.get("cache-control"), "no-store");
    assert.equal((await page(ctx, r.data.approval_id, "view")).status, 401, "no key");
    const v = await page(ctx, r.data.approval_id, "view", { "x-api-key": key });
    assert.equal(v.status, 200);
    assert.equal(v.json.items.length, 2);
    for (const f of ["business", "step", "subject", "to_email"]) assert.ok(f in v.json.items[0], f);
  }));
});

describe("send_approved_plan: refused, and AgentMail never called", () => {
  test("no approval id, an unknown one, a pending one", () => withConn(async (t, ctx, token, key, am) => {
    notApproved(await tool(mod, ctx, token, "send_approved_plan", { approval_id: "no-such-approval-made-up" }));
    assert.ok((await tool(mod, ctx, token, "send_approved_plan", {})).isError);
    const r = await tool(mod, ctx, token, "request_send_approval", { date: DAY, campaign_id: CID });
    notApproved(await tool(mod, ctx, token, "send_approved_plan", { approval_id: r.data.approval_id }));
    assert.equal(am.calls.length, 0);
  }));

  test("a used one, an expired one, a cancelled one, one of another kind", () => withConn(async (t, ctx, token, key, am) => {
    const r = await tool(mod, ctx, token, "request_send_approval", { date: DAY, campaign_id: CID });
    assert.equal((await approveAs(ctx, r.data.approval_id, key)).status, 200);
    const sent = await tool(mod, ctx, token, "send_approved_plan", { approval_id: r.data.approval_id });
    assert.equal(sent.data.sent, 2);
    assert.equal(am.calls.length, 2);
    notApproved(await tool(mod, ctx, token, "send_approved_plan", { approval_id: r.data.approval_id }));
    assert.equal(am.calls.length, 2, "used: nothing more sent");
    // expired
    await t`update emails set status = 'drafted', sent_at = null where id in ('p2b-a-e1', 'p2b-b-e1')`;
    const r2 = await tool(mod, ctx, token, "request_send_approval", { date: DAY, campaign_id: CID });
    await approveAs(ctx, r2.data.approval_id, key);
    await t`update approvals set expires_at = now() - interval '1 second', approved_at = now() - interval '25 hours' where id = ${r2.data.approval_id}`;
    notApproved(await tool(mod, ctx, token, "send_approved_plan", { approval_id: r2.data.approval_id }));
    // cancelled
    const r3 = await tool(mod, ctx, token, "request_send_approval", { date: DAY, campaign_id: CID });
    assert.equal((await page(ctx, r3.data.approval_id, "cancel", { "x-api-key": key })).status, 200);
    notApproved(await tool(mod, ctx, token, "send_approved_plan", { approval_id: r3.data.approval_id }));
    // another kind
    const mr = await tool(mod, ctx, token, "request_mark_ready", { email_ids: ["p2b-c-e1"] });
    await approveAs(ctx, mr.data.approval_id, key);
    notApproved(await tool(mod, ctx, token, "send_approved_plan", { approval_id: mr.data.approval_id }));
    assert.equal(am.calls.length, 2, "nothing more sent");
  }));

  test("an extra id can't be slipped in: the tool takes no ids, and the approval covers only its own", () => withConn(async (t, ctx, token, key, am) => {
    const r = await tool(mod, ctx, token, "request_send_approval", { date: DAY, campaign_id: CID });
    await approveAs(ctx, r.data.approval_id, key);
    const extra = await tool(mod, ctx, token, "send_approved_plan", { approval_id: r.data.approval_id, email_ids: ["p2b-c-e1"] });
    assert.ok(extra.isError);
    assert.equal(am.calls.length, 0);
    // Through the client too: an email not in the approval is refused there.
    await assert.rejects(approvals.useApproval(t, "send_plan", ["p2b-a-e1", "p2b-c-e1"], r.data.approval_id, "test"), (e) => e.code === "not_approved");
    assert.equal(am.calls.length, 0);
  }));

  test("approved: exactly those ids are sent, once; the approval is then used", () => withConn(async (t, ctx, token, key, am) => {
    const r = await tool(mod, ctx, token, "request_send_approval", { date: DAY, campaign_id: CID });
    // Made ready after the request: not in the approval, so not sent.
    await t`update emails set review_status = 'ready', reviewed_by = 'lakshmi', review_reasons = '[]' where id = 'p2b-c-e1'`;
    const ok = await approveAs(ctx, r.data.approval_id, key);
    assert.equal(ok.status, 200);
    const s = await tool(mod, ctx, token, "send_approved_plan", { approval_id: r.data.approval_id });
    assert.ok(!s.isError, JSON.stringify(s.data).slice(0, 200));
    assert.equal(s.data.sent, 2);
    assert.deepEqual(am.calls.map((c) => JSON.stringify(c.to)).sort(), ['["owner@p2b-a.test"]', '["owner@p2b-b.test"]'].sort());
    assert.equal((await t`select status from emails where id = 'p2b-c-e1'`)[0].status, "drafted");
    const [a] = await t`select status, used_at from approvals where id = ${r.data.approval_id}`;
    assert.equal(a.status, "used");
    assert.ok(a.used_at);
  }));

  test("an email that replied, bounced, opted out or was un-readied since the approval is dropped (with the reason), never replaced", () => withConn(async (t, ctx, token, key, am) => {
    for (const id of ["p2b-e", "p2b-f", "p2b-g"]) {
      await t`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, address, reviews_count, created_at, data)
               values (${id}, ${CID}, ${id}, ${`Made-up Plumbing ${id}`}, ${`owner@${id}.test`}, ${`owner@${id}.test`}, 'Plumber', '1 Made Up St, Madeupville, TX 77001', 20, now(), '{}')`;
      await t`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, to_name, subject, body_text, sender_name, step, sequence_total, framework, status, review_status, reviewed_by, review_reasons, created_at, updated_at, data)
               values (${`${id}-e1`}, ${`${CID}/${id}-e1`}, ${CID}, ${id}, ${`owner@${id}.test`}, ${`owner@${id}.test`}, 'Made-up Plumbing', 'plumbing', 'Hello Made-up Plumbing team. A made-up line.', 'Made-up Sender', 1, 1, 'one-off', 'drafted', 'ready', 'lakshmi', '[]', now(), now(), '{}')`;
    }
    const r = await tool(mod, ctx, token, "request_send_approval", { date: DAY, campaign_id: CID });
    assert.equal(r.data.count, 5);
    await approveAs(ctx, r.data.approval_id, key);
    await t`update leads set stop_state = 'replied' where id = 'p2b-a'`;
    await t`update leads set stop_state = 'bounced' where id = 'p2b-e'`;
    await t`update leads set do_not_contact = true, stop_state = 'do_not_contact' where id = 'p2b-f'`;
    await t`update emails set review_status = 'check' where id = 'p2b-g-e1'`;
    const s = await tool(mod, ctx, token, "send_approved_plan", { approval_id: r.data.approval_id });
    assert.equal(s.data.sent, 1);
    assert.deepEqual(am.calls.map((c) => c.to), [["owner@p2b-b.test"]]);
    const why = Object.fromEntries(s.data.dropped.map((d) => [d.email_id, d.reason]));
    assert.match(why["p2b-a-e1"], /replied/);
    assert.match(why["p2b-e-e1"], /bounced/);
    assert.match(why["p2b-f-e1"], /opted out|do not contact|do-not-contact/i);
    assert.match(why["p2b-g-e1"], /not ready/i);
    assert.equal((await t`select status from approvals where id = ${r.data.approval_id}`)[0].status, "used");
  }));

  test("a send that runs out of time leaves the rest for the next call, each email at most once", () => withConn(async (t, ctx, token, key, am) => {
    ctx.sendBudgetMs = 0; // test hook: stop after the first batch
    ctx.sendBatch = 1;
    const r = await tool(mod, ctx, token, "request_send_approval", { date: DAY, campaign_id: CID });
    await approveAs(ctx, r.data.approval_id, key);
    const first = await tool(mod, ctx, token, "send_approved_plan", { approval_id: r.data.approval_id });
    assert.equal(first.data.sent, 1);
    assert.equal(first.data.remaining, 1);
    assert.equal((await t`select status from approvals where id = ${r.data.approval_id}`)[0].status, "approved");
    const second = await tool(mod, ctx, token, "send_approved_plan", { approval_id: r.data.approval_id });
    assert.equal(second.data.sent, 1);
    assert.equal(second.data.remaining, 0);
    assert.equal(am.calls.length, 2);
    assert.equal(new Set(am.calls.map((c) => JSON.stringify(c.to))).size, 2, "no email twice");
    notApproved(await tool(mod, ctx, token, "send_approved_plan", { approval_id: r.data.approval_id }));
  }));
});

describe("mark ready", () => {
  test("a Blocked draft can't be requested; a draft waiting for review can; it becomes ready only after Lakshmi approves", () => withConn(async (t, ctx, token, key) => {
    const blocked = await tool(mod, ctx, token, "request_mark_ready", { email_ids: ["p2b-c-e1", "p2b-d-e1"] });
    assert.ok(blocked.isError);
    assert.match(JSON.stringify(blocked.data), /blocked/i);
    const r = await tool(mod, ctx, token, "request_mark_ready", { email_ids: ["p2b-c-e1"] });
    assert.equal(r.data.status, "pending");
    notApproved(await tool(mod, ctx, token, "mark_ready_approved", { approval_id: r.data.approval_id }));
    assert.equal((await t`select review_status from emails where id = 'p2b-c-e1'`)[0].review_status, "check");
    const v = await page(ctx, r.data.approval_id, "view", { "x-api-key": key });
    assert.equal(v.json.items[0].body_text.startsWith("Hello Made-up"), true, "the page shows the full text");
    assert.ok("review_reasons" in v.json.items[0], "and the check results");
    await approveAs(ctx, r.data.approval_id, key);
    const done = await tool(mod, ctx, token, "mark_ready_approved", { approval_id: r.data.approval_id });
    assert.ok(!done.isError, JSON.stringify(done.data).slice(0, 200));
    assert.equal((await t`select review_status from emails where id = 'p2b-c-e1'`)[0].review_status, "ready");
    notApproved(await tool(mod, ctx, token, "mark_ready_approved", { approval_id: r.data.approval_id }));
  }));

  test("a draft Blocked after the request is dropped, not made ready", () => withConn(async (t, ctx, token, key) => {
    const r = await tool(mod, ctx, token, "request_mark_ready", { email_ids: ["p2b-c-e1"] });
    await approveAs(ctx, r.data.approval_id, key);
    await t`update emails set review_status = 'blocked' where id = 'p2b-c-e1'`;
    const done = await tool(mod, ctx, token, "mark_ready_approved", { approval_id: r.data.approval_id });
    assert.equal(done.data.dropped[0].email_id, "p2b-c-e1");
    assert.equal((await t`select review_status from emails where id = 'p2b-c-e1'`)[0].review_status, "blocked");
  }));
});

describe("the connector can never create or approve an approval", () => {
  test("its token is not an API key, the approve page refuses it, and no tool approves", () => withConn(async (t, ctx, token, key, am) => {
    assert.equal(await access.identify(t, token), null, "the access token is not an Alcance key");
    const r = await tool(mod, ctx, token, "request_send_approval", { date: DAY, campaign_id: CID });
    for (const headers of [{ authorization: `Bearer ${token}` }, { "x-api-key": token }, { "x-api-key": "ahq_made-up-wrong" }, {}]) {
      const viaBearer = await page(ctx, r.data.approval_id, "approve", headers);
      assert.equal(viaBearer.status, 401, JSON.stringify(Object.keys(headers)));
    }
    assert.equal((await t`select status from approvals where id = ${r.data.approval_id}`)[0].status, "pending");
    for (const name of ["approval.create", "approve", "approve_request", "request_send_approval_and_approve"]) {
      const x = await tool(mod, ctx, token, name, { approval_id: r.data.approval_id });
      assert.ok(x.isError || x.error, name);
    }
    assert.equal((await t`select status from approvals where id = ${r.data.approval_id}`)[0].status, "pending");
    notApproved(await tool(mod, ctx, token, "send_approved_plan", { approval_id: r.data.approval_id }));
    assert.equal(am.calls.length, 0);
  }));

  test("the approve endpoint ignores cookies and refuses a GET that would approve", () => withConn(async (t, ctx, token, key) => {
    const r = await tool(mod, ctx, token, "request_send_approval", { date: DAY, campaign_id: CID });
    const g = await send(mod.approveResponse, ctx, "GET", `/approve/${r.data.approval_id}/approve`, { headers: { cookie: `agent_hq_api_key=${key}` } });
    assert.notEqual(g.status, 200);
    const c = await page(ctx, r.data.approval_id, "approve", { cookie: `agent_hq_api_key=${key}` });
    assert.equal(c.status, 401);
    assert.equal((await t`select status from approvals where id = ${r.data.approval_id}`)[0].status, "pending");
  }));

  test("approval.create (chunk 11, master key in the app) still works and spends the same way", () => withConn(async (t, ctx, token, key, am) => {
    const ap = await approvals.createApproval(t, { kind: "send_plan", email_ids: ["p2b-a-e1", "p2b-b-e1"] }, { newId: () => "p2b-direct-approval", approvedBy: "lakshmi" });
    assert.equal((await t`select status from approvals where id = ${ap.id}`)[0].status, "approved");
    const s = await tool(mod, ctx, token, "send_approved_plan", { approval_id: ap.id });
    assert.equal(s.data.sent, 2);
    assert.equal(am.calls.length, 2);
  }));
});

describe("a send that fails at AgentMail (P2b step 9 finding)", () => {
  test("nothing is sent, and the answer says plainly that the approval is used up and a new one is needed", () => withConn(async (t, ctx, token, key, am) => {
    am.inbox = async () => { throw new Error("made-up: inbox unreachable"); };
    const r = await tool(mod, ctx, token, "request_send_approval", { date: DAY, campaign_id: CID });
    await approveAs(ctx, r.data.approval_id, key);
    const s = await tool(mod, ctx, token, "send_approved_plan", { approval_id: r.data.approval_id });
    assert.equal(s.data.sent, 0);
    assert.equal(am.calls.length, 0, "AgentMail never posted to");
    assert.equal(s.data.approval_status, "used");
    assert.match(s.data.next, /used up/);
    assert.match(s.data.next, /request_send_approval/);
    assert.ok(s.data.failed.length >= 1);
    notApproved(await tool(mod, ctx, token, "send_approved_plan", { approval_id: r.data.approval_id }));
    assert.equal((await t`select count(*)::int as c from emails where campaign_id = ${CID} and sent_at is not null`)[0].c, 0);
  }));
});
