// P3 run I fixes on Neon dev (every write rolled back; every name and address made up; a real fetch is refused):
//   2. Follow-ups Social tab = menu badge = Today tiles (the Ready first social messages are listed as "First message")
//   3. Lead tracker, More filters: Facebook as a choice (Any / Has a page, not checked yet / Real page / Page gone / Not a fit)
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { emptyWorld } from "./empty-world.mjs";

const ROLLBACK = Symbol("rollback");
let tr, c, fu, td, sql, closeDb, realFetch;
async function inTx(fn) {
  let out;
  try { await sql.begin(async (tx) => { await emptyWorld(tx); out = await fn(tx); throw ROLLBACK; }); } catch (e) { if (e !== ROLLBACK) throw e; }
  return out;
}
const ctx = { newId: () => "rx-" + Math.random().toString(36).slice(2, 9), createdBy: null };
let n = 0;

before(async () => {
  const { localVar } = await import("../env.mjs");
  process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
  const client = await import("../../../netlify/functions/lib/db/client.ts");
  sql = client.db(); closeDb = client.closeDb;
  await import("../equiv/new-path.mjs");
  tr = await import("../../../netlify/functions/lib/sql/tracker.ts");
  c = await import("../../../netlify/functions/lib/sql/campaigns.ts");
  fu = await import("../../../netlify/functions/lib/sql/followups.ts");
  td = await import("../../../netlify/functions/lib/sql/today.ts");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
});
after(() => { globalThis.fetch = realFetch; return closeDb?.(); });

const camp = (tx) => c.create(tx, { name: "Sample Plumbing Campaign", query: "sample plumbers", structured_query: { location: "Pearland, Texas, USA" } }, ctx);
async function lead(tx, id, cid, o = {}) {
  const email = o.email === undefined ? `${id}@sample.test` : o.email;
  await tx`insert into leads (id, campaign_id, name, email, email_key, category, gap_score, stop_state, data, created_at)
           values (${id}, ${cid}, ${o.name ?? "Sample " + id}, ${email}, ${email}, 'Plumber', null, ${o.stop ?? "none"}, ${tx.json(o.data ?? {})}, ${new Date(Date.UTC(2026, 0, 1, 0, 0, ++n))})`;
}
const email = (tx, id, leadId, cid, step, status, review = null) => tx`insert into emails (id, campaign_id, lead_id, to_email, to_key, subject, body_text, step, framework, status, review_status, sent_at, created_at, updated_at)
  values (${id}, ${cid}, ${leadId}, ${leadId + "@sample.test"}, ${leadId + "@sample.test"}, 'Sample', 'Sample body', ${step}, 'one-off', ${status}, ${review}, ${status === "drafted" ? null : new Date()}, '2000-01-01', now())`;
const social = (tx, id, leadId, cid, channel, review = "ready", body = "Hello sample message") => tx`insert into social_messages (id, record_id, campaign_id, lead_id, channel, step_key, step, label, body, status, type, review_status, created_at)
  values (${id + ":message"}, ${id}, ${cid}, ${leadId}, ${channel}, 'message', 1, 'Message', ${body}, 'drafted', 'first', ${review}, now())`;
const link = (tx, leadId, kind, url) => tx`insert into lead_social_links (lead_id, kind, url, source) values (${leadId}, ${kind}, ${url}, 'manual')`;
const localDay = async (tx) => (await tx`select (now() at time zone settings_time_zone())::date::text as d`)[0].d;
const deps = { ownAddresses: [] };
/** The three places that show the follow-up numbers, read in the same transaction. */
async function three(tx) {
  const list = await fu.runFollowupAction(tx, "followups.list", {}, {}); // first: it rewrites follow_ups, which the counts read
  const menu = await td.runTodayAction(tx, "outreach.menu.counts", {}, deps);
  const today = await td.runTodayAction(tx, "outreach.today", {}, deps);
  const due = (r) => r.bucket === "overdue" || r.bucket === "today";
  return {
    badge: menu.followups_due,
    todayEmail: today.tiles.email_followups_due, todaySocial: today.tiles.social_due.total,
    tabEmail: list.rows.filter((r) => r.channel === "email" && due(r)).length,
    tabSocial: list.rows.filter((r) => r.channel !== "email" && due(r)).length,
    list,
  };
}

describe("2. Follow-ups Social tab agrees with Today and the menu badge", () => {
  test("one fixture: badge = Today tiles = Follow-ups tabs, with Ready first messages for leads whose emails are finished", () => inTx(async (tx) => {
    const base = await three(tx);
    const cp = await camp(tx);
    const d = await localDay(tx);
    // A, B: emails finished (one sent, nothing drafted, no email follow-up), Ready first Facebook / Instagram message -> listed and counted
    await lead(tx, "rx-a", cp.id); await email(tx, "rx-ae", "rx-a", cp.id, 1, "sent"); await social(tx, "rx-as", "rx-a", cp.id, "facebook", "ready", "Hello from sample A");
    await link(tx, "rx-a", "facebook", "https://facebook.test/rx-a");
    await lead(tx, "rx-b", cp.id); await email(tx, "rx-be", "rx-b", cp.id, 1, "delivered"); await social(tx, "rx-bs", "rx-b", cp.id, "instagram");
    // C: no email at all, Ready first LinkedIn message -> counted
    await lead(tx, "rx-c", cp.id, { email: null }); await social(tx, "rx-cs", "rx-c", cp.id, "linkedin");
    // D: Ready first message but an email draft is still to go -> not counted, not listed
    await lead(tx, "rx-d", cp.id); await email(tx, "rx-de", "rx-d", cp.id, 1, "drafted", "ready"); await social(tx, "rx-ds", "rx-d", cp.id, "facebook");
    // E: first message that is not Ready (Check this) -> not counted, not listed
    await lead(tx, "rx-e", cp.id, { email: null }); await social(tx, "rx-es", "rx-e", cp.id, "facebook", "check");
    // F: replied lead -> not counted
    await lead(tx, "rx-f", cp.id, { email: null, stop: "replied" }); await social(tx, "rx-fs", "rx-f", cp.id, "facebook");
    // G: a social follow-up due today AND a Ready first message on the same lead and channel is one row, not two
    await lead(tx, "rx-g", cp.id, { email: null }); await social(tx, "rx-gs", "rx-g", cp.id, "facebook");
    await tx`insert into follow_ups (lead_id, channel, campaign_id, step_key, position, due_date) values ('rx-g', 'facebook', ${cp.id}, 'follow_up', 2, ${d}::date)`;
    const r = await three(tx);
    // the three places agree
    assert.equal(r.badge, r.todayEmail + r.todaySocial, "badge = Today tiles");
    assert.equal(r.todaySocial, r.tabSocial, "Today's social number = the Social tab");
    assert.equal(r.todayEmail, r.tabEmail, "Today's email number = the Email tab");
    assert.equal(r.badge, r.tabEmail + r.tabSocial, "badge = Follow-ups tabs");
    assert.equal(r.badge - base.badge, r.tabSocial - base.tabSocial);
    assert.equal(r.tabSocial - base.tabSocial, 4, "A, B, C and G (once)");
    // the rows
    const mine = r.list.rows.filter((x) => String(x.lead_id).startsWith("rx-"));
    const ids = mine.filter((x) => x.channel !== "email").map((x) => `${x.lead_id}/${x.channel}`).sort();
    assert.deepEqual(ids, ["rx-a/facebook", "rx-b/instagram", "rx-c/linkedin", "rx-g/facebook"]);
    const a = mine.find((x) => x.lead_id === "rx-a");
    assert.equal(a.bucket, "today"); assert.equal(a.due_date, d);
    assert.equal(a.step_label, "First message"); assert.equal(a.text, "Hello from sample A");
    assert.equal(a.can_mark, true); assert.equal(a.whole, true); assert.equal(a.page_url, "https://facebook.test/rx-a");
    assert.equal(a.campaign_name, "Sample Plumbing Campaign");
  }));

  test("Mark as sent works on a listed first message, and the numbers still agree", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "rx-m", cp.id); await email(tx, "rx-me", "rx-m", cp.id, 1, "sent"); await social(tx, "rx-ms", "rx-m", cp.id, "facebook");
    const before = await three(tx);
    const row = before.list.rows.find((x) => x.lead_id === "rx-m");
    assert.ok(row && row.can_mark && row.whole === true, "listed, markable, and a whole message (marked without a step)");
    const so = await import("../../../netlify/functions/lib/sql/social.ts");
    await so.runSocialAction(tx, "outreach.social.mark_sent", { campaign_id: cp.id, lead_id: "rx-m", channel: "facebook" /* a whole message: no part */ }, { newId: ctx.newId, createdBy: null });
    const after = await three(tx);
    assert.ok(!after.list.rows.some((x) => x.lead_id === "rx-m" && x.bucket === "today"), "no longer due as a first message");
    assert.equal(after.badge, after.tabEmail + after.tabSocial);
    assert.equal(after.todaySocial, after.tabSocial);
  }));

  test("on dev as it stands (no fixture) the three numbers are equal", () => inTx(async (tx) => {
    const r = await three(tx);
    assert.equal(r.badge, r.tabEmail + r.tabSocial);
    assert.equal(r.todaySocial, r.tabSocial);
    assert.equal(r.todayEmail, r.tabEmail);
  }));
});

describe("3. Lead tracker: Facebook as a choice", () => {
  const list = (tx, cid, p = {}) => tr.runTrackerAction(tx, "outreach.tracker.list", { campaign_id: cid, status: "all_good", ...p });
  const ids = (r) => r.rows.map((x) => x.id).sort();
  const chk = (result) => ({ fb_checked: { at: "2026-12-01T00:00:00Z", result, note: "" } });
  async function fixture(tx) {
    const cp = await camp(tx);
    await lead(tx, "rx-fa", cp.id); await link(tx, "rx-fa", "facebook", "https://facebook.test/fa");               // page, not checked
    await lead(tx, "rx-fb", cp.id, { data: chk("real") }); await link(tx, "rx-fb", "facebook", "https://facebook.test/fb");
    await lead(tx, "rx-fc", cp.id, { data: chk("gone") }); await link(tx, "rx-fc", "facebook", "https://facebook.test/fc");
    await lead(tx, "rx-fd", cp.id, { data: chk("not_fit") }); await link(tx, "rx-fd", "facebook", "https://facebook.test/fd");
    await lead(tx, "rx-fe", cp.id); await link(tx, "rx-fe", "instagram", "https://instagram.test/fe");              // no Facebook page
    await lead(tx, "rx-ff", cp.id, { data: { fb_checked: null } }); await link(tx, "rx-ff", "facebook", "https://facebook.test/ff"); // a cleared check is not checked
    return cp;
  }
  test("Any: no Facebook filter", () => inTx(async (tx) => {
    const cp = await fixture(tx);
    assert.deepEqual(ids(await list(tx, cp.id, { facebook: "any" })), ["rx-fa", "rx-fb", "rx-fc", "rx-fd", "rx-fe", "rx-ff"]);
    assert.deepEqual(ids(await list(tx, cp.id)), ["rx-fa", "rx-fb", "rx-fc", "rx-fd", "rx-fe", "rx-ff"]);
  }));
  test("Has a page, not checked yet", () => inTx(async (tx) => {
    const cp = await fixture(tx);
    assert.deepEqual(ids(await list(tx, cp.id, { facebook: "unchecked" })), ["rx-fa", "rx-ff"]);
  }));
  test("Real page / Page gone / Not a fit", () => inTx(async (tx) => {
    const cp = await fixture(tx);
    assert.deepEqual(ids(await list(tx, cp.id, { facebook: "real" })), ["rx-fb"]);
    assert.deepEqual(ids(await list(tx, cp.id, { facebook: "gone" })), ["rx-fc"]);
    assert.deepEqual(ids(await list(tx, cp.id, { facebook: "not_fit" })), ["rx-fd"]);
  }));
  test("a choice works with the others (Has any of, Status) and a wrong choice is a 400", () => inTx(async (tx) => {
    const cp = await fixture(tx);
    assert.deepEqual(ids(await list(tx, cp.id, { facebook: "unchecked", has: ["facebook"] })), ["rx-fa", "rx-ff"]);
    assert.equal((await list(tx, cp.id, { facebook: "real", has: ["instagram"] })).total, 0);
    await assert.rejects(list(tx, cp.id, { facebook: "maybe" }), (e) => e.status === 400);
  }));
  test("the old tick box (fb_checked: true) still means any saved check", () => inTx(async (tx) => {
    const cp = await fixture(tx);
    assert.deepEqual(ids(await list(tx, cp.id, { fb_checked: true })), ["rx-fb", "rx-fc", "rx-fd"]);
  }));
});
