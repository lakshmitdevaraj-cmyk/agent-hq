// Batch 13 Dec, items 15, 16, 22 and 31: Mark Ready and Send straight from the connector (mark_ready, send_emails), in place of
// the four approval tools. Claude's "Allow" box is the approval; the guards below are what the server still refuses.
// alcance-test, every transaction rolled back. AgentMail is a stub that records; the real network is refused. All data is made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { CID, DAY, agentmailStub, clock, ctxFor, masterKey, rpc, seed, signIn, tool } from "../equiv/connector-fixture.mjs";

let n, mod, approvals, checks, realFetch;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
  delete process.env.ALCANCE_PUBLIC_URL;
  mod = await import("../../../netlify/functions/lib/connector/http.ts");
  approvals = await import("../../../netlify/functions/lib/alcance/approvals.ts");
  checks = await import("../../../netlify/functions/lib/sql/emailchecks.ts");
});
after(() => { globalThis.fetch = realFetch; return n?.close(); });

/** fn(o): seeded, the clock at `day` 15:00 UTC, signed in, AgentMail stubbed. */
const withConn = (fn, { day = DAY } = {}) => n.callWrite(async (t) => {
  await seed(t);
  const am = agentmailStub();
  const clk = clock();
  clk.add(Date.parse(`${day}T15:00:00Z`) - Date.now());
  const ctx = ctxFor(t, { am, clk });
  ctx.sendBudgetMs = 10 * 60_000; // the database is far from here
  const s = await signIn(mod, ctx, await masterKey(t));
  const call = (name, args) => tool(mod, ctx, s.access, name, args);
  const drafts = async () => Object.fromEntries((await call("get_drafts", { campaign_id: CID, limit: 40 })).data.drafts.map((d) => [d.email_id, d]));
  /** The send_emails items for these drafts, as they are now. */
  const items = async (...ids) => { const d = await drafts(); return ids.map((id) => ({ email_id: id, to_email: d[id].to_email, version: d[id].version })); };
  return fn({ t, ctx, call, am, drafts, items, token: s.access });
});
const send = async (o, ids, extra = {}) => o.call("send_emails", { emails: await o.items(...ids), ...extra });
const codes = (r) => Object.fromEntries(r.data.not_sent.map((x) => [x.email_id, x.code]));
const settings = (t, patch) => t`update outreach_settings set data = data || ${t.json(patch)} where key = 'settings'`;
const sentCount = async (t) => (await t`select count(*)::int as c from emails where campaign_id = ${CID} and sent_at is not null`)[0].c;

describe("the tools", () => {
  test("mark_ready and send_emails replace the four approval tools; send is marked as sending outside", () => withConn(async (o) => {
    const tools = (await rpc(mod, o.ctx, o.token, "tools/list")).json.result.tools;
    const by = Object.fromEntries(tools.map((x) => [x.name, x]));
    for (const gone of ["request_send_approval", "send_approved_plan", "request_mark_ready", "mark_ready_approved"]) {
      assert.ok(!by[gone], gone);
      assert.ok((await o.call(gone, {})).isError, gone);
    }
    assert.ok(by.mark_ready && by.send_emails);
    assert.equal(by.send_emails.annotations.destructiveHint, true);
    assert.equal(by.send_emails.annotations.openWorldHint, true);
    assert.equal(by.send_emails.annotations.readOnlyHint, false);
    assert.equal(by.mark_ready.annotations.readOnlyHint, false);
    const init = await rpc(mod, o.ctx, o.token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "made-up", version: "0" } });
    assert.match(init.json.result.instructions, /before calling/i);
    assert.doesNotMatch(init.json.result.instructions, /request_send_approval|link she opens/);
  }));
});

describe("mark_ready", () => {
  test("one warned, one blocked, one clean, one changed: each on its own", () => withConn(async (o) => {
    await o.t`update emails set framework = 'four-step', sequence_total = 4, body_text = 'Hi there, your 4.9 star rating stands out. Would you like a short recording of an assistant answering a call?' where id = 'p2b-c-e1'`;
    const [row] = await o.t`select * from emails where id = 'p2b-c-e1'`;
    const ck = await checks.codeCheckDraft(o.t, row);
    assert.ok(ck.reasons.length && !ck.hard.length, "the made-up draft has warnings only");
    await o.t`update emails set review_status = 'check' where id in ('p2b-a-e1', 'p2b-b-e1')`;
    const d = await o.drafts();
    const r = await o.call("mark_ready", { emails: ["p2b-a-e1", "p2b-c-e1", "p2b-d-e1"].map((id) => ({ email_id: id, version: d[id].version }))
      .concat({ email_id: "p2b-b-e1", version: "stale-version" }, { email_id: "p8-no-such", version: "x" }) });
    assert.ok(!r.isError, JSON.stringify(r.data));
    assert.deepEqual(r.data.ready, ["p2b-a-e1", "p2b-c-e1"]);
    assert.deepEqual(r.data.not_ready.map((x) => [x.email_id, x.code]), [["p2b-d-e1", "blocked"], ["p2b-b-e1", "changed"], ["p8-no-such", "not_found"]]);
    assert.ok(r.data.not_ready.every((x) => x.reason));
    const now = await o.t`select id, review_status from emails where campaign_id = ${CID} order by id`;
    assert.deepEqual(now.map((x) => x.review_status), ["ready", "check", "ready", "blocked"]);
  }));

  test("41 at once is refused whole", () => withConn(async (o) => {
    const r = await o.call("mark_ready", { emails: Array.from({ length: 41 }, () => ({ email_id: "p2b-c-e1", version: "x" })) });
    assert.ok(r.isError);
    assert.equal((await o.t`select review_status from emails where id = 'p2b-c-e1'`)[0].review_status, "check");
  }));
});

describe("send_emails", () => {
  test("sends Ready drafts that are in today's plan, once, and writes History with each refusal", () => withConn(async (o) => {
    const list = await o.items("p2b-a-e1", "p2b-b-e1", "p2b-c-e1", "p2b-d-e1");
    const r = await o.call("send_emails", { emails: list });
    assert.ok(!r.isError, JSON.stringify(r.data));
    assert.deepEqual(r.data.sent, ["p2b-a-e1", "p2b-b-e1"]);
    assert.deepEqual(codes(r), { "p2b-c-e1": "not_ready", "p2b-d-e1": "blocked" });
    assert.deepEqual(r.data.remaining, []);
    assert.equal(o.am.calls.length, 2);
    const again = await o.call("send_emails", { emails: list.slice(0, 2) });
    assert.deepEqual(again.data.sent, []);
    assert.deepEqual(codes(again), { "p2b-a-e1": "not_draft", "p2b-b-e1": "not_draft" });
    assert.equal(o.am.calls.length, 2, "nothing goes twice");
    const log = await o.t`select details from activity where category = 'connector' and summary like 'Connector: send_emails%' order by created_at`;
    assert.equal(log.length, 2);
    assert.deepEqual(log[0].details.refused, ["p2b-c-e1:not_ready", "p2b-d-e1:blocked"]);
    assert.ok(log[0].details.ids.includes("p2b-a-e1"));
    assert.ok(!JSON.stringify(log).includes("@"), "no addresses in History");
  }));

  test("more emails than the limit, or a limit above 20, refuses the whole call; 10 is the default", () => withConn(async (o) => {
    const two = await o.items("p2b-a-e1", "p2b-b-e1");
    assert.ok((await o.call("send_emails", { emails: two, limit: 1 })).isError);
    assert.ok((await o.call("send_emails", { emails: two, limit: 21 })).isError);
    assert.ok((await o.call("send_emails", { emails: Array.from({ length: 11 }, () => two[0]) })).isError);
    assert.equal(o.am.calls.length, 0);
  }));

  test("an edited draft, or a different address from the one shown, does not go", () => withConn(async (o) => {
    const list = await o.items("p2b-a-e1", "p2b-b-e1");
    await o.t`update emails set body_text = 'Changed made-up text.' where id = 'p2b-a-e1'`;
    list[1].to_email = "other@p2b-b.test";
    const r = await o.call("send_emails", { emails: list });
    assert.deepEqual(codes(r), { "p2b-a-e1": "changed", "p2b-b-e1": "wrong_address" });
    assert.equal(o.am.calls.length, 0);
  }));

  test("the daily limit, counting emails being sent right now", () => withConn(async (o) => {
    await settings(o.t, { daily_send_limit: 1 });
    const r = await send(o, ["p2b-a-e1", "p2b-b-e1"]);
    assert.deepEqual(r.data.sent, ["p2b-a-e1"]);
    assert.deepEqual(codes(r), { "p2b-b-e1": "over_limit" });
  }));

  test("an email stuck as sending takes a place under the limit", () => withConn(async (o) => {
    await settings(o.t, { daily_send_limit: 2 });
    await o.t`update emails set status = 'sending', updated_at = now() where id = 'p2b-d-e1'`;
    const r = await send(o, ["p2b-a-e1", "p2b-b-e1"]);
    assert.deepEqual(r.data.sent, ["p2b-a-e1"]);
    assert.deepEqual(codes(r), { "p2b-b-e1": "over_limit" });
  }));

  for (const [label, day, prepare] of [
    ["a Saturday", "2027-03-13", null],
    ["a public holiday", DAY, (t) => t`insert into public_holidays (country, day, name) values ('US', ${DAY}, 'Made-up holiday')`],
    ["a blackout date", DAY, (t) => t`insert into blackout_dates (country, starts_on, ends_on, note) values ('US', ${DAY}, ${DAY}, 'Made-up')`],
  ]) {
    test(`nothing goes on ${label}`, () => withConn(async (o) => {
      if (prepare) await prepare(o.t);
      const r = await send(o, ["p2b-a-e1"]);
      assert.deepEqual(codes(r), { "p2b-a-e1": "not_working_day" }, JSON.stringify(r.data));
      assert.equal(o.am.calls.length, 0);
    }, { day }));
  }

  for (const [label, code, prepare] of [
    ["do not contact on the lead", "do_not_contact", (t) => t`update leads set do_not_contact = true where id = 'p2b-a'`],
    ["do not contact on the address", "do_not_contact", (t) => t`insert into contacts (blob_key, kind, email) values ('p8-dnc', 'do_not_contact', 'owner@p2b-a.test')`],
    ["an opt-out", "do_not_contact", (t) => t`update leads set stop_state = 'do_not_contact' where id = 'p2b-a'`],
    ["a reply", "replied", (t) => t`update leads set stop_state = 'replied' where id = 'p2b-a'`],
    ["a bounce", "bounced", (t) => t`update leads set stop_state = 'bounced' where id = 'p2b-a'`],
    ["a test lead", "test_lead", (t) => t`update leads set is_test = true where id = 'p2b-a'`],
  ]) {
    test(`${label} is refused`, () => withConn(async (o) => {
      await prepare(o.t);
      const r = await send(o, ["p2b-a-e1", "p2b-b-e1"]);
      assert.deepEqual(codes(r), { "p2b-a-e1": code }, JSON.stringify(r.data));
      assert.deepEqual(r.data.sent, ["p2b-b-e1"]);
      assert.equal(o.am.calls.length, 1);
    }));
  }

  test("a follow-up whose first email has not gone is not in the plan", () => withConn(async (o) => {
    await o.t`update emails set step = 2, sequence_total = 4, framework = 'four-step' where id = 'p2b-a-e1'`;
    const r = await send(o, ["p2b-a-e1"]);
    assert.deepEqual(codes(r), { "p2b-a-e1": "not_in_plan" }, JSON.stringify(r.data));
  }));

  test("out of time: what did not go comes back in remaining", () => withConn(async (o) => {
    o.ctx.sendBudgetMs = 0;
    o.ctx.sendBatch = 1;
    const r = await send(o, ["p2b-a-e1", "p2b-b-e1"]);
    assert.deepEqual(r.data.sent, ["p2b-a-e1"]);
    assert.deepEqual(r.data.remaining, ["p2b-b-e1"]);
  }));

  test("AgentMail down: nothing is sent and each draft says why", () => withConn(async (o) => {
    o.am.inbox = async () => { throw new Error("made-up: inbox unreachable"); };
    const r = await send(o, ["p2b-a-e1", "p2b-b-e1"]);
    assert.deepEqual(r.data.sent, []);
    assert.equal(r.data.not_sent.length, 2);
    assert.equal(await sentCount(o.t), 0);
  }));
});

describe("the old approve page", () => {
  test("still opens a request made before this change, and the app's own approvals still exist", () => withConn(async (o) => {
    await approvals.requestApproval(o.t, { kind: "send_plan", email_ids: ["p2b-a-e1"], summary: { count: 1 }, requestedBy: "connector:made-up", id: "p8-old-request-000001", now: new Date() });
    assert.equal((await o.t`select status from approvals where id = 'p8-old-request-000001'`)[0].status, "pending");
    assert.equal(o.am.calls.length, 0);
  }));
});
