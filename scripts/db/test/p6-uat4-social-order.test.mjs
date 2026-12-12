// UAT round 4, A1: one social channel at a time (every write rolled back; every name and address made up; a real fetch is refused).
// A lead part-way through a social channel gets no other channel's first message until that one is finished or stopped.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { emptyWorld } from "./empty-world.mjs";

const ROLLBACK = Symbol("rollback");
let c, fu, td, so, sql, closeDb, realFetch;
async function inTx(fn) {
  try { await sql.begin(async (tx) => { await emptyWorld(tx); await fn(tx); throw ROLLBACK; }); } catch (e) { if (e !== ROLLBACK) throw e; }
}
const newId = () => "u4-" + Math.random().toString(36).slice(2, 9);
const deps = { ownAddresses: [] };

before(async () => {
  const { localVar } = await import("../env.mjs");
  process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
  const client = await import("../../../netlify/functions/lib/db/client.ts");
  sql = client.db(); closeDb = client.closeDb;
  await import("../equiv/new-path.mjs");
  c = await import("../../../netlify/functions/lib/sql/campaigns.ts");
  fu = await import("../../../netlify/functions/lib/sql/followups.ts");
  td = await import("../../../netlify/functions/lib/sql/today.ts");
  so = await import("../../../netlify/functions/lib/sql/social.ts");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
});
after(() => { globalThis.fetch = realFetch; return closeDb?.(); });

const STEPS = [["message", 1, "First message"], ["follow_up", 2, "Follow-up"], ["last", 3, "Last message"]];
async function world(tx) {
  const cp = await c.create(tx, { name: "Sample Plumbing Campaign", query: "sample plumbers", structured_query: { location: "Pearland, Texas, USA" } }, { newId, createdBy: null });
  await tx`insert into leads (id, campaign_id, name, email, email_key, category, stop_state, data) values ('u4-a', ${cp.id}, 'Sample u4-a', null, null, 'Plumber', 'none', ${tx.json({})})`;
  return cp;
}
/** A written three-step run; `ready` says which steps are Ready (the rest are "check"). */
async function sequence(tx, cid, channel, ready = ["message", "follow_up", "last"]) {
  for (const [key, step, label] of STEPS) {
    await tx`insert into social_messages (id, record_id, campaign_id, lead_id, channel, step_key, step, label, body, status, type, review_status, created_at)
      values (${`u4-${channel}:${key}`}, ${`u4-${channel}`}, ${cid}, 'u4-a', ${channel}, ${key}, ${step}, ${label}, ${`Sample ${channel} ${key}`}, 'drafted', 'sequence', ${ready.includes(key) ? "ready" : "check"}, now())`;
  }
}
const act = (tx, action, p) => so.runSocialAction(tx, action, p, { newId });
const sent = (tx, cid, channel, part) => act(tx, "outreach.social.mark_sent", { campaign_id: cid, lead_id: "u4-a", channel, ...(part ? { part } : {}) });
const hand = (tx, cid, channel) => act(tx, "outreach.social.record_hand", { campaign_id: cid, lead_id: "u4-a", channel, text: "Sample message typed by hand" });
const skip = (tx, channel, step_key) => fu.runFollowupAction(tx, "followups.update", { lead_id: "u4-a", channel, step_key, op: "skip" }, {});

/** What the three places say. The Today list and badge are read BEFORE the Follow-ups page is opened, as after a click on the lead panel. */
async function seen(tx) {
  const menu = await td.runTodayAction(tx, "outreach.menu.counts", {}, deps);
  const today = await td.runTodayAction(tx, "outreach.today", {}, deps);
  const list = await fu.runFollowupAction(tx, "followups.list", {}, {});
  const mine = list.rows.filter((r) => r.channel !== "email" && r.bucket !== "stopped");
  const due = mine.filter((r) => r.bucket === "today" || r.bucket === "overdue");
  return {
    badge: menu.followups_due, tile: today.tiles.social_due, tab: due.length,
    due: due.map((r) => `${r.channel}:${r.step_label}`).sort(),
    todayList: today.social.ready.map((r) => `${r.channel}:${r.step_key}`).sort(),
    rows: mine,
  };
}
const agree = (s) => { assert.equal(s.tile.total, s.tab, "Today tile = Follow-ups Social tab"); assert.equal(s.badge, s.tab, "menu badge (no email here) = Social tab"); };

describe("A1. one social channel at a time", () => {
  test("no channel started: today's order (each Ready first message is due)", () => inTx(async (tx) => {
    const cp = await world(tx);
    await sequence(tx, cp.id, "instagram"); await sequence(tx, cp.id, "facebook");
    const s = await seen(tx);
    assert.deepEqual(s.due, ["facebook:First message", "instagram:First message"]);
    agree(s);
  }));

  test("Instagram first sent: no Facebook first message is due", () => inTx(async (tx) => {
    const cp = await world(tx);
    await sequence(tx, cp.id, "instagram"); await sequence(tx, cp.id, "facebook");
    await sent(tx, cp.id, "instagram", "message");
    const s = await seen(tx);
    assert.deepEqual(s.due, [], "nothing is due today: the Instagram follow-up is days away");
    assert.equal(s.tile.facebook, 0);
    assert.ok(!s.todayList.some((x) => x.startsWith("facebook:")), "no Facebook first message on Today");
    assert.ok(s.todayList.includes("instagram:follow_up"), "the running channel's next step is still there");
    agree(s);
  }));

  test("Instagram first recorded by hand (no written run): no Facebook first message is due", () => inTx(async (tx) => {
    const cp = await world(tx);
    await sequence(tx, cp.id, "facebook");
    await hand(tx, cp.id, "instagram");
    const s = await seen(tx);
    assert.deepEqual(s.due, []);
    assert.deepEqual(s.todayList, []);
    agree(s);
  }));

  test("Instagram last sent: the Facebook first message is due", () => inTx(async (tx) => {
    const cp = await world(tx);
    await sequence(tx, cp.id, "instagram"); await sequence(tx, cp.id, "facebook");
    await sent(tx, cp.id, "instagram", "message"); await sent(tx, cp.id, "instagram", "follow_up"); await sent(tx, cp.id, "instagram", "last");
    const s = await seen(tx);
    assert.deepEqual(s.due, ["facebook:First message"]);
    assert.ok(s.todayList.includes("facebook:message"));
    agree(s);
  }));

  test("Instagram finished with the last step recorded by hand: the Facebook first message is due", () => inTx(async (tx) => {
    const cp = await world(tx);
    await sequence(tx, cp.id, "instagram"); await sequence(tx, cp.id, "facebook");
    await sent(tx, cp.id, "instagram", "message"); await sent(tx, cp.id, "instagram", "follow_up");
    await act(tx, "outreach.social.record_hand", { campaign_id: cp.id, lead_id: "u4-a", channel: "instagram", part: "last", text: "Sample last message typed by hand" });
    const s = await seen(tx);
    assert.deepEqual(s.due, ["facebook:First message"]);
    agree(s);
  }));

  test("Instagram stopped (the other steps skipped): the Facebook first message is due", () => inTx(async (tx) => {
    const cp = await world(tx);
    await sequence(tx, cp.id, "instagram"); await sequence(tx, cp.id, "facebook");
    await sent(tx, cp.id, "instagram", "message");
    await skip(tx, "instagram", "follow_up"); await skip(tx, "instagram", "last");
    const s = await seen(tx);
    assert.deepEqual(s.due, ["facebook:First message"]);
    agree(s);
  }));

  test("a whole first message marked sent (written by hand) starts that channel too", () => inTx(async (tx) => {
    const cp = await world(tx);
    await sequence(tx, cp.id, "facebook");
    await act(tx, "outreach.social.create", { campaign_id: cp.id, lead_id: "u4-a", channel: "instagram", parts: { message: "Hello sample, would it help if I made a short recording of it answering as Sample?" } });
    await sent(tx, cp.id, "instagram");
    const s = await seen(tx);
    assert.deepEqual(s.due, []);
    assert.ok(s.rows.some((r) => r.channel === "instagram" && r.step_label === "Follow-up"), "the Instagram follow-up is scheduled");
    agree(s);
  }));

  test("a later step that is Ready is never offered as the first message", () => inTx(async (tx) => {
    const cp = await world(tx);
    await sequence(tx, cp.id, "facebook", ["last"]);
    const s = await seen(tx);
    assert.deepEqual(s.due, []);
    assert.deepEqual(s.todayList, []);
    agree(s);
  }));

  // A6: only the first part (step 1) of an untouched run can be due, and only when that part itself is Ready.
  test("A6: first and follow-up Check, last Ready: nothing is due anywhere", () => inTx(async (tx) => {
    const cp = await world(tx);
    await sequence(tx, cp.id, "facebook", ["last"]);
    const s = await seen(tx);
    assert.deepEqual([s.due, s.todayList, s.tile.total, s.badge], [[], [], 0, 0]);
  }));

  test("A6: first Ready is due, with the first part's own label and text", () => inTx(async (tx) => {
    const cp = await world(tx);
    await sequence(tx, cp.id, "facebook", ["message", "last"]);
    const s = await seen(tx);
    assert.deepEqual(s.rows.map((r) => [r.step_key, r.step_label, r.text]), [["message", "First message", "Sample facebook message"]]);
    assert.deepEqual(s.todayList, ["facebook:message"]);
    agree(s);
  }));

  test("A6: the first part skipped: a later Ready part does not become the first message", () => inTx(async (tx) => {
    const cp = await world(tx);
    await sequence(tx, cp.id, "facebook");
    await tx`update social_messages set skipped = true, status = 'skipped' where id = 'u4-facebook:message'`;
    const s = await seen(tx);
    assert.deepEqual([s.due, s.todayList], [[], []]);
    agree(s);
  }));

  test("A6: a LinkedIn run's first part is the connection note, and is labelled so", () => inTx(async (tx) => {
    const cp = await world(tx);
    await tx`insert into social_messages (id, record_id, campaign_id, lead_id, channel, step_key, step, label, body, status, type, review_status, created_at)
      values ('u4-li:note', 'u4-li', ${cp.id}, 'u4-a', 'linkedin', 'note', 1, 'Connection note', 'Sample note', 'drafted', 'sequence', 'ready', now())`;
    const s = await seen(tx);
    assert.deepEqual(s.rows.map((r) => [r.step_key, r.step_label, r.text]), [["note", "Connection note", "Sample note"]]);
  }));
});
