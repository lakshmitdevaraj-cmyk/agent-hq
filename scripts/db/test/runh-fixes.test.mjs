// P3 run H fixes on Neon dev (every write rolled back, all names and addresses made up):
//   1. a send for an archived campaign is refused; unarchive brings sending back (lib/sql/send.ts)
//   2. the four Today tiles (outreach.today -> tiles) and the send plan leaving out test leads (lib/sql/today.ts)
//   3. the eight Outreach tiles from one read-only call (outreach.stats)
// The AgentMail stand-in records every call; a real fetch is refused for the whole file.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const ROLLBACK = Symbol("rollback");
let t, c, ac, send, rules, sql, closeDb, realFetch;
async function inTx(fn) {
  let out;
  try { await sql.begin(async (tx) => { out = await fn(tx); throw ROLLBACK; }); } catch (e) { if (e !== ROLLBACK) throw e; }
  return out;
}
const ctx = { newId: () => "rf-" + Math.random().toString(36).slice(2, 9), createdBy: null };
const deps = { ownAddresses: [], newId: ctx.newId };
const DAY = "2026-12-08"; // a Tuesday, not a holiday
let seq = 0;

before(async () => {
  const { localVar } = await import("../env.mjs");
  process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
  const client = await import("../../../netlify/functions/lib/db/client.ts");
  sql = client.db(); closeDb = client.closeDb;
  t = await import("../../../netlify/functions/lib/sql/today.ts");
  c = await import("../../../netlify/functions/lib/sql/campaigns.ts");
  ac = await import("../../../netlify/functions/lib/sql/access.ts");
  await import("../equiv/new-path.mjs");
  send = await import("../../../netlify/functions/lib/sql/send.ts");
  rules = await import("../../../netlify/functions/lib/messagerules.ts");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
});
after(() => { globalThis.fetch = realFetch; return closeDb?.(); });

const camp = (tx, name = "Sample Plumbing Campaign") => c.create(tx, { name, query: "sample plumbers", structured_query: { location: "Pearland, Texas, USA" } }, ctx);
let leadN = 0;
async function lead(tx, id, campaignId, o = {}) {
  const email = o.email === undefined ? `${id}@sample.test` : o.email;
  await tx`insert into leads (id, campaign_id, name, email, email_key, is_test, merged_into, stop_state, created_at)
           values (${id}, ${campaignId}, ${"Sample " + id}, ${email}, ${email}, ${o.is_test ?? false}, ${o.merged_into ?? null}, ${o.stop ?? "none"}, ${new Date(Date.UTC(2026, 0, 1, 0, 0, ++leadN))})`;
  return id;
}
async function email(tx, id, leadId, campaignId, step, status, o = {}) {
  await tx`insert into emails (id, campaign_id, lead_id, to_email, to_key, subject, body_text, step, framework, status, review_status, sent_at, created_at, updated_at)
           values (${id}, ${campaignId}, ${leadId}, ${leadId + "@sample.test"}, ${leadId + "@sample.test"}, 'Sample', 'Sample body', ${step}, ${o.framework ?? "four-step"}, ${status},
                   ${o.review === undefined ? null : o.review}, ${["sent", "delivered", "opened", "replied", "bounced"].includes(status) ? new Date() : null}, '2000-01-01', now())`;
}
const localDay = async (tx) => (await tx`select (now() at time zone settings_time_zone())::date::text as d`)[0].d;

// ── 1. archived campaigns refuse a send ───────────────────────────────────

const BODY = "Hello Made-up Plumbing team. I noticed your plumbing crew works around Katy. Would you like me to send a short recording of an assistant answering a call?";
const HTML = '<p>Hello Made-up Plumbing team. See <a href="https://madeup-link.test/page">this page</a>.</p>';
function stub() {
  const calls = [];
  return {
    calls,
    inbox: async () => ({ inbox_id: "inbox-made-up", email: "inbox@madeup-own.test", display_name: "Made-up Sender" }),
    setDisplayName: async () => {},
    post: async (path, body) => { calls.push({ path, body }); const no = calls.length; return { ok: true, message_id: `am-msg-${no}`, thread_id: `am-thread-${no}` }; },
  };
}
const doSend = (tx, am, params) => {
  let k = 0;
  return send.runSendAction((fn) => fn(tx), "outreach.emails.send", params, { agentmail: am, baseUrl: "https://made-up.test", ownAddresses: ["me@madeup-own.test"], newId: () => `rf-${++seq}-${++k}` });
};
async function sendFixture(tx) {
  const cp = await camp(tx);
  await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ postal_address: "1 Made Up Street, Katy, TX 77449", time_zone: "America/Chicago", daily_send_limit: 30, follow_up_gaps_email: [3, 8, 15] })})
           on conflict (key) do update set data = outreach_settings.data || excluded.data`;
  await lead(tx, "rf-sl-1", cp.id);
  await tx`insert into emails (id, campaign_id, lead_id, to_email, to_key, to_name, subject, body_text, body_html, sender_name, step, sequence_total, framework, status, review_status, reviewed_by, rules_version, created_at, updated_at)
           values ('rf-se-1', ${cp.id}, 'rf-sl-1', 'rf-sl-1@madeup-test.com', 'rf-sl-1@madeup-test.com', 'Made-up Plumbing', 'plumbing', ${BODY}, ${HTML}, 'Made-up Sender', 1, 1, 'one-off', 'drafted', 'ready', 'lakshmi', ${rules.RULES_VERSION}, now(), now())`;
  await tx`update leads set email = 'rf-sl-1@madeup-test.com', email_key = 'rf-sl-1@madeup-test.com' where id = 'rf-sl-1'`;
  return cp;
}

describe("1. an archived campaign cannot send", () => {
  test("control: the same draft in an active campaign does send (so the refusal below is the archive, not the fixture)", () => inTx(async (tx) => {
    const cp = await sendFixture(tx);
    const am = stub();
    const r = await doSend(tx, am, { campaign_id: cp.id });
    assert.equal(r.sent, 1, "one email went out");
    assert.ok(am.calls.length >= 1);
  }));

  test("archived: refused with a clear reason, AgentMail never called, the draft is still a draft", () => inTx(async (tx) => {
    const cp = await sendFixture(tx);
    await c.runCampaignAction(tx, "outreach.campaign.archive", { id: cp.id }, ctx);
    const am = stub();
    await assert.rejects(doSend(tx, am, { campaign_id: cp.id }), (e) => e.status === 409 && /This campaign is archived\. Unarchive it to send\./.test(e.message) && e.code === "campaign_archived");
    assert.equal(am.calls.length, 0, "nothing was sent");
    assert.equal((await tx`select status from emails where id = 'rf-se-1'`)[0].status, "drafted");
    // also when she names the email herself, or asks for one step
    await assert.rejects(doSend(tx, am, { campaign_id: cp.id, email_ids: ["rf-se-1"], allow_check: true }), (e) => e.status === 409);
    await assert.rejects(doSend(tx, am, { campaign_id: cp.id, sequence_position: 1 }), (e) => e.status === 409);
    assert.equal(am.calls.length, 0);
  }));

  test("unarchive brings sending back", () => inTx(async (tx) => {
    const cp = await sendFixture(tx);
    await c.runCampaignAction(tx, "outreach.campaign.archive", { id: cp.id }, ctx);
    await assert.rejects(doSend(tx, stub(), { campaign_id: cp.id }), (e) => e.status === 409);
    await c.runCampaignAction(tx, "outreach.campaign.unarchive", { id: cp.id }, ctx);
    const am = stub();
    const r = await doSend(tx, am, { campaign_id: cp.id });
    assert.equal(r.sent, 1);
  }));
});

// ── 2. Today ──────────────────────────────────────────────────────────────

const tiles = async (tx) => (await t.runTodayAction(tx, "outreach.today", { day: DAY }, deps));

describe("2. Today tiles", () => {
  test("the answer carries four tiles with the agreed fields", () => inTx(async (tx) => {
    const r = await tiles(tx);
    const k = r.tiles;
    for (const f of ["replies_to_answer", "emails_ready", "emails_waiting_check", "email_followups_due", "email_followups_late"]) assert.ok(Number.isInteger(k[f]) && k[f] >= 0, f);
    for (const f of ["total", "facebook", "instagram", "linkedin"]) assert.ok(Number.isInteger(k.social_due[f]) && k.social_due[f] >= 0, f);
    assert.equal(k.social_due.total, k.social_due.facebook + k.social_due.instagram + k.social_due.linkedin);
  }));

  test("Replies to answer: real replies from leads not sorted yet (test, auto-reply and bounce notice are left out; run J: 'handled' no longer matters)", () => inTx(async (tx) => {
    const base = (await tiles(tx)).tiles;
    const cp = await camp(tx);
    await lead(tx, "rf-r-l", cp.id);
    await tx`insert into replies (id, campaign_id, lead_id, from_address, from_key, subject, body_text, received_at, handled, kind, is_test, opt_out) values
      ('rf-r-1', ${cp.id}, 'rf-r-l', 'x@sample.test', 'x@sample.test', 's', 'b', now(), false, 'person', false, false),
      ('rf-r-2', ${cp.id}, 'rf-r-l', 'x@sample.test', 'x@sample.test', 's', 'b', now(), true,  'person', false, false),
      ('rf-r-3', ${cp.id}, 'rf-r-l', 'x@sample.test', 'x@sample.test', 's', 'b', now(), false, 'test',   true,  false),
      ('rf-r-4', ${cp.id}, 'rf-r-l', 'x@sample.test', 'x@sample.test', 's', 'b', now(), false, 'system', false, false),
      ('rf-r-5', ${cp.id}, 'rf-r-l', 'x@sample.test', 'x@sample.test', 's', 'b', now(), false, 'bounce_report', false, false)`;
    const after = (await tiles(tx)).tiles;
    assert.equal(after.replies_to_answer - base.replies_to_answer, 2, "rf-r-1 and rf-r-2: the lead is not sorted, so both wait (handled no longer hides one)");
  }));

  test("Emails ready to send: only Ready drafts that can go; 'waiting for your check' is due but not Ready; test leads and archived campaigns are left out", () => inTx(async (tx) => {
    const base = await tiles(tx);
    const cp = await camp(tx);
    await lead(tx, "rf-p-ready", cp.id); await email(tx, "rf-pe-ready", "rf-p-ready", cp.id, 1, "drafted", { review: "ready" });
    await lead(tx, "rf-p-check", cp.id); await email(tx, "rf-pe-check", "rf-p-check", cp.id, 1, "drafted", { review: "check" });
    await lead(tx, "rf-p-new", cp.id); await email(tx, "rf-pe-new", "rf-p-new", cp.id, 1, "drafted", { review: null });
    await lead(tx, "rf-p-test", cp.id, { is_test: true }); await email(tx, "rf-pe-test", "rf-p-test", cp.id, 1, "drafted", { review: "ready" });
    await lead(tx, "rf-p-test2", cp.id, { is_test: true }); await email(tx, "rf-pe-test2", "rf-p-test2", cp.id, 1, "drafted", { review: "check" });
    const ar = await camp(tx, "Sample Archived Campaign");
    await lead(tx, "rf-p-arch", ar.id); await email(tx, "rf-pe-arch", "rf-p-arch", ar.id, 1, "drafted", { review: "ready" });
    await c.runCampaignAction(tx, "outreach.campaign.archive", { id: ar.id }, ctx);
    const r = await tiles(tx);
    const ids = (g) => g.map((x) => x.email_id);
    assert.ok(ids(r.plan.ready).includes("rf-pe-ready"));
    assert.ok(!ids(r.plan.ready).includes("rf-pe-test"), "a test lead is not in the send plan");
    for (const g of [r.plan.ready, r.plan.not_ready, r.plan.blocked]) {
      assert.ok(!ids(g).includes("rf-pe-test") && !ids(g).includes("rf-pe-test2"), "test leads are in none of the groups");
      assert.ok(!ids(g).includes("rf-pe-arch"), "archived campaigns are in none of the groups");
    }
    assert.equal(r.tiles.emails_ready - base.tiles.emails_ready, 1, "one Ready email, whatever the daily room (the count is not cut to the room)");
    assert.equal(r.tiles.emails_waiting_check - base.tiles.emails_waiting_check, 2, "the check one and the unchecked one");
    assert.equal(r.tiles.emails_waiting_check, r.plan.not_ready_count);
  }));

  test("Email follow-ups due: email rows due today or late; the small line counts the late ones; stopped and future rows are left out", () => inTx(async (tx) => {
    const base = (await tiles(tx)).tiles;
    const cp = await camp(tx);
    const d = await localDay(tx);
    for (const [i, due, stop] of [[1, "-3", null], [2, "0", null], [3, "+4", null], [4, "-3", "replied"]]) {
      const id = `rf-f-${i}`;
      await lead(tx, id, cp.id);
      await tx`insert into follow_ups (lead_id, channel, campaign_id, step_key, position, due_date, stopped_reason) values (${id}, 'email', ${cp.id}, 'follow_up', 2, ${d}::date + ${Number(due)}::int, ${stop})`;
    }
    await lead(tx, "rf-f-5", cp.id);
    await tx`insert into follow_ups (lead_id, channel, campaign_id, step_key, position, due_date) values ('rf-f-5', 'facebook', ${cp.id}, 'follow_up', 2, ${d}::date - 3)`;
    const after = (await tiles(tx)).tiles;
    assert.equal(after.email_followups_due - base.email_followups_due, 2, "late + today");
    assert.equal(after.email_followups_late - base.email_followups_late, 1, "only the late one is late");
  }));

  test("Social messages due: by the social follow-up dates, split by channel; leads still in their email sequence are not counted; drafts that are not due are not counted", () => inTx(async (tx) => {
    const base = (await tiles(tx)).tiles.social_due;
    const cp = await camp(tx);
    const d = await localDay(tx);
    const fu = (id, channel, off, stop = null) => tx`insert into follow_ups (lead_id, channel, campaign_id, step_key, position, due_date, stopped_reason) values (${id}, ${channel}, ${cp.id}, 'follow_up', 2, ${d}::date + ${off}::int, ${stop})`;
    const social = (id, leadId, channel, review = "ready") => tx`insert into social_messages (id, record_id, campaign_id, lead_id, channel, step_key, step, label, body, status, type, review_status, created_at)
      values (${id + ":message"}, ${id}, ${cp.id}, ${leadId}, ${channel}, 'message', 1, 'Message', 'Hello sample', 'drafted', 'first', ${review}, now())`;
    // A: email finished (one sent email, nothing drafted), Facebook follow-up due yesterday -> counts
    await lead(tx, "rf-s-a", cp.id); await email(tx, "rf-se-a", "rf-s-a", cp.id, 1, "delivered", { framework: "one-off" }); await fu("rf-s-a", "facebook", -1);
    // B: Instagram follow-up due today -> counts
    await lead(tx, "rf-s-b", cp.id); await email(tx, "rf-se-b", "rf-s-b", cp.id, 1, "sent", { framework: "one-off" }); await fu("rf-s-b", "instagram", 0);
    // C: LinkedIn follow-up due next week -> not due
    await lead(tx, "rf-s-c", cp.id); await email(tx, "rf-se-c", "rf-s-c", cp.id, 1, "sent", { framework: "one-off" }); await fu("rf-s-c", "linkedin", 5);
    // D: still in the email sequence (email 2 still a draft), Facebook follow-up due -> not counted
    await lead(tx, "rf-s-d", cp.id); await email(tx, "rf-se-d1", "rf-s-d", cp.id, 1, "sent"); await email(tx, "rf-se-d2", "rf-s-d", cp.id, 2, "drafted", { review: "ready" }); await fu("rf-s-d", "facebook", -2);
    // E: stopped social row -> not counted
    await lead(tx, "rf-s-e", cp.id); await email(tx, "rf-se-e", "rf-s-e", cp.id, 1, "sent", { framework: "one-off" }); await fu("rf-s-e", "facebook", -2, "replied");
    // F: no email at all, a ready first Instagram draft -> counts (email is out of the way, social is next)
    await lead(tx, "rf-s-f", cp.id, { email: null }); await social("rf-ss-f", "rf-s-f", "instagram");
    // G: a ready first Facebook draft, but the lead still has an email draft -> not counted
    await lead(tx, "rf-s-g", cp.id); await email(tx, "rf-se-g", "rf-s-g", cp.id, 1, "drafted", { review: "ready" }); await social("rf-ss-g", "rf-s-g", "facebook");
    // H: a first Facebook draft that is not marked ready -> not counted ("not every draft")
    await lead(tx, "rf-s-h", cp.id, { email: null }); await social("rf-ss-h", "rf-s-h", "facebook", "check");
    const after = (await tiles(tx)).tiles.social_due;
    assert.equal(after.facebook - base.facebook, 1, "A only");
    assert.equal(after.instagram - base.instagram, 2, "B and F");
    assert.equal(after.linkedin - base.linkedin, 0, "C is not due yet");
    assert.equal(after.total - base.total, 3);
  }));

  test("the old fields (followups, social by channel) are still answered", () => inTx(async (tx) => {
    const r = await tiles(tx);
    for (const k of ["email_due", "social_due", "overdue"]) assert.ok(k in r.followups, k);
    assert.ok(r.social.by_channel.facebook);
  }));
});

describe("2b. migration 0025: plan_send itself skips test leads and counts every eligible email", () => {
  test("plan_send leaves out a test lead's Ready email, and `eligible` is not cut to the daily room", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ daily_send_limit: 1, time_zone: "America/Chicago" })})
             on conflict (key) do update set data = outreach_settings.data || excluded.data`;
    const run = async () => (await tx`select plan_send(${DAY}::date, '{}'::text[], ${cp.id}) as p`)[0].p;
    assert.equal((await run()).eligible, 0, "an empty campaign: none");
    for (const i of [1, 2, 3]) { await lead(tx, `rf-q-${i}`, cp.id); await email(tx, `rf-qe-${i}`, `rf-q-${i}`, cp.id, 1, "drafted", { review: "ready" }); }
    await lead(tx, "rf-q-t", cp.id, { is_test: true }); await email(tx, "rf-qe-t", "rf-q-t", cp.id, 1, "drafted", { review: "ready" });
    const p = await run();
    assert.equal(p.room, 1);
    assert.equal(p.items.length, 1, "the list is still cut to the room");
    assert.equal(p.eligible, 3, "all three real Ready emails count, not the test lead's, not only the one that fits today");
    assert.ok(!p.items.some((i) => i.email_id === "rf-qe-t"));
  }));
});

// ── 3. Outreach tiles ─────────────────────────────────────────────────────

describe("3. outreach.stats (the eight Outreach tiles)", () => {
  const stats = (tx) => t.runTodayAction(tx, "outreach.stats", {}, deps);

  test("one read-only call: it runs in a READ ONLY transaction and answers whole numbers", async () => {
    const r = await sql.begin("read only", (tx) => t.runTodayAction(tx, "outreach.stats", {}, deps));
    for (const k of ["leads_found", "leads_with_email", "sent_total", "bounced", "replies_received"]) assert.ok(Number.isInteger(r[k]) && r[k] >= 0, k);
    for (const s of ["1", "2", "3", "4"]) assert.ok(Number.isInteger(r.sent_by_step[s]) && r.sent_by_step[s] >= 0, s);
    assert.ok(r.leads_with_email <= r.leads_found);
  });

  test("every count, with a drafted, a Ready, a failed, a sending, a bounced, an auto-reply and a test lead that must not be counted where the table says so", () => inTx(async (tx) => {
    const base = await stats(tx);
    const A = await camp(tx, "Sample Active Campaign");
    const B = await camp(tx, "Sample Archived Campaign");
    const L = (id, o) => lead(tx, id, A.id, o);
    await L("rf-o-1");                                     // four sent steps
    await email(tx, "rf-oe-1a", "rf-o-1", A.id, 1, "sent");
    await email(tx, "rf-oe-1b", "rf-o-1", A.id, 2, "delivered");
    await email(tx, "rf-oe-1c", "rf-o-1", A.id, 3, "opened");
    await email(tx, "rf-oe-1d", "rf-o-1", A.id, 4, "replied");
    await L("rf-o-2"); await email(tx, "rf-oe-2", "rf-o-2", A.id, 1, "bounced");                         // sent, then bounced
    await L("rf-o-3"); await email(tx, "rf-oe-3", "rf-o-3", A.id, 1, "drafted");                          // draft: never counted
    await L("rf-o-4"); await email(tx, "rf-oe-4", "rf-o-4", A.id, 1, "drafted", { review: "ready" });     // Ready: never counted
    await L("rf-o-5"); await email(tx, "rf-oe-5", "rf-o-5", A.id, 1, "failed");                           // failed: never counted
    await L("rf-o-6"); await email(tx, "rf-oe-6", "rf-o-6", A.id, 1, "sending");                          // queued / sending: never counted
    await L("rf-o-7", { is_test: true }); await email(tx, "rf-oe-7", "rf-o-7", A.id, 1, "sent");          // test lead: left out everywhere
    await lead(tx, "rf-o-8", B.id); await email(tx, "rf-oe-8", "rf-o-8", B.id, 1, "sent");                // archived campaign
    await c.runCampaignAction(tx, "outreach.campaign.archive", { id: B.id }, ctx);
    await L("rf-o-9"); await email(tx, "rf-oe-9", "rf-o-9", A.id, 1, "delivered", { framework: "one-off" }); // a one-off first email is Email 1
    await L("rf-o-10", { email: null });                                                                    // a lead with no address
    await L("rf-o-11", { merged_into: "rf-o-1" });                                                          // merged duplicate: not a lead
    await tx`insert into replies (id, campaign_id, lead_id, from_address, from_key, subject, body_text, received_at, handled, kind, is_test, opt_out) values
      ('rf-or-1', ${A.id}, 'rf-o-1', 'x@sample.test', 'x@sample.test', 's', 'b', now(), false, 'person', false, false),
      ('rf-or-2', ${A.id}, 'rf-o-1', 'x@sample.test', 'x@sample.test', 's', 'b', now(), true,  'person', false, true),
      ('rf-or-3', ${A.id}, 'rf-o-1', 'x@sample.test', 'x@sample.test', 's', 'b', now(), false, 'system', false, false),
      ('rf-or-4', ${A.id}, 'rf-o-2', 'x@sample.test', 'x@sample.test', 's', 'b', now(), false, 'bounce_report', false, false),
      ('rf-or-5', ${A.id}, 'rf-o-1', 'x@sample.test', 'x@sample.test', 's', 'b', now(), false, 'test', true, false),
      ('rf-or-6', ${A.id}, 'rf-o-7', 'x@sample.test', 'x@sample.test', 's', 'b', now(), false, 'person', true, false),
      ('rf-or-7', ${B.id}, 'rf-o-8', 'x@sample.test', 'x@sample.test', 's', 'b', now(), false, 'person', false, false)`;
    const r = await stats(tx);
    const d = (k) => r[k] - base[k];
    assert.equal(d("leads_found"), 8, "rf-o-1..6, 9 and 10: not the test lead, the archived campaign's lead or the merged one");
    assert.equal(d("leads_with_email"), 7, "all of those but the one with no address");
    assert.equal(r.sent_by_step["1"] - base.sent_by_step["1"], 3, "Email 1: rf-o-1, rf-o-2 (bounced) and the one-off");
    assert.equal(r.sent_by_step["2"] - base.sent_by_step["2"], 1);
    assert.equal(r.sent_by_step["3"] - base.sent_by_step["3"], 1);
    assert.equal(r.sent_by_step["4"] - base.sent_by_step["4"], 1);
    assert.equal(d("sent_total"), 6);
    assert.equal(d("bounced"), 1, "one bounce; the bounce notice reply is not a bounce count");
    assert.equal(d("replies_received"), 2, "the real reply and the real opt-out reply; not the auto-reply, bounce notice, test replies or the archived campaign's");
  }));

  test("is declared read-only: a read key may call it", () => {
    assert.equal(ac.actionClass("outreach.stats"), "read");
    assert.equal(ac.scopeRefusal({ kind: "agent", agent_id: "a1", sign_in_name: "made-up", scope: "read" }, "outreach.stats", {}), null);
  });
});
