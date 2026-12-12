// UAT round 4, A3: a submission through a lead's personal form link attaches the lead (every write rolled back; made-up names and
// addresses; a real fetch is refused).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { emptyWorld } from "./empty-world.mjs";

const ROLLBACK = Symbol("rollback");
let c, fm, tr, fu, td, rp, so, sql, closeDb, realFetch;
async function inTx(fn) {
  try { await sql.begin(async (tx) => { await emptyWorld(tx); await fn(tx); throw ROLLBACK; }); } catch (e) { if (e !== ROLLBACK) throw e; }
}
const newId = () => "u5-" + Math.random().toString(36).slice(2, 11);
const deps = { ownAddresses: [] };

before(async () => {
  const { localVar } = await import("../env.mjs");
  process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
  const client = await import("../../../netlify/functions/lib/db/client.ts");
  sql = client.db(); closeDb = client.closeDb;
  await import("../equiv/new-path.mjs");
  c = await import("../../../netlify/functions/lib/sql/campaigns.ts");
  fm = await import("../../../netlify/functions/lib/sql/forms.ts");
  tr = await import("../../../netlify/functions/lib/sql/tracker.ts");
  fu = await import("../../../netlify/functions/lib/sql/followups.ts");
  td = await import("../../../netlify/functions/lib/sql/today.ts");
  rp = await import("../../../netlify/functions/lib/sql/replies.ts");
  so = await import("../../../netlify/functions/lib/sql/social.ts");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
});
after(() => { globalThis.fetch = realFetch; return closeDb?.(); });

const FIELDS = [{ name: "name", label: "Your name", type: "text", required: true }, { name: "business", label: "Business name", type: "text", required: true }, { name: "phone", label: "Phone number", type: "tel", required: false }];
const ANSWERS = { name: "Sample Person", business: "Sample Business", phone: "555 0100" };

/** A lead with email 1 sent, email 2 drafted and Ready, and an Instagram run whose first message is sent. */
async function world(tx, o = {}) {
  const cp = await c.create(tx, { name: "Sample Plumbing Campaign", query: "sample plumbers", structured_query: { location: "Pearland, Texas, USA" } }, { newId, createdBy: null });
  await tx`insert into leads (id, campaign_id, name, email, email_key, category, stop_state, do_not_contact, data)
           values ('u5-a', ${cp.id}, 'Sample u5-a Plumbing', 'u5-a@sample.test', 'u5-a@sample.test', 'Plumber', ${o.stop ?? "none"}, ${o.stop === "do_not_contact"}, ${tx.json({})})`;
  for (const [step, status, review] of [[1, "sent", null], [2, "drafted", "ready"]]) {
    await tx`insert into emails (id, campaign_id, lead_id, to_email, to_key, subject, body_text, step, framework, status, review_status, sent_at, created_at, updated_at)
      values (${"u5-e" + step}, ${cp.id}, 'u5-a', 'u5-a@sample.test', 'u5-a@sample.test', 'Sample', 'Sample body', ${step}, 'four-step', ${status}, ${review},
              ${status === "sent" ? new Date(Date.now() - 30 * 86400000) : null}, now(), now())`;
  }
  for (const [key, step, label] of [["message", 1, "First message"], ["follow_up", 2, "Follow-up"], ["last", 3, "Last message"]]) {
    await tx`insert into social_messages (id, record_id, campaign_id, lead_id, channel, step_key, step, label, body, status, type, review_status, created_at)
      values (${"u5-ig:" + key}, 'u5-ig', ${cp.id}, 'u5-a', 'instagram', ${key}, ${step}, ${label}, 'Sample message', 'drafted', 'sequence', 'ready', now())`;
  }
  if (!o.stop) await so.runSocialAction(tx, "outreach.social.mark_sent", { campaign_id: cp.id, lead_id: "u5-a", channel: "instagram", part: "message" }, { newId });
  await fm.runFormAction(tx, "form.create", { slug: "sample-demo", title: "Sample demo form", fields: FIELDS, thank_you: "Sample thanks from the form itself." }, { newId });
  const { token } = await fm.runFormAction(tx, "form.link", { slug: "sample-demo", lead_id: "u5-a" }, { newId });
  return { cp, token };
}
const call = (tx, method, token, body = ANSWERS, ip = "192.0.2.1") =>
  fm.submit(tx, { slug: "sample-demo", method, token, body: method === "POST" ? JSON.stringify(body) : "", contentType: "application/json", ip }, { newId });
const leadOf = async (tx) => (await tx`select stop_state, stop_reason, do_not_contact, data from leads where id = 'u5-a'`)[0];
const trackerOf = (tx) => tr.runTrackerAction(tx, "outreach.tracker.lead", { lead_id: "u5-a" });
const inbox = (tx, p = {}) => rp.runReplyAction((fn) => fn(tx), "outreach.inbox.list", p, { newId, ownAddresses: [], agentmail: null, baseUrl: "https://madeup-app.test" });
const today = (tx) => td.runTodayAction(tx, "outreach.today", {}, deps);
const openRows = async (tx) => (await fu.runFollowupAction(tx, "followups.list", {}, {})).rows.filter((r) => r.lead_id === "u5-a" && r.bucket !== "stopped");

describe("A3. personal form links attach the lead", () => {
  test("valid link: the lead is Interested as the button makes it, its emails and social follow-ups stop, and it shows on Today and in the Inbox", () => inTx(async (tx) => {
    const { token } = await world(tx);
    const before = await today(tx);
    assert.ok((await openRows(tx)).length > 0, "follow-ups open before");
    const r = await call(tx, "POST", token);
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.thank_you, "Sample thanks from the form itself.");
    const [s] = await tx`select lead_id from form_submissions where id = ${r.body.submission_id}`;
    assert.equal(s.lead_id, "u5-a");
    assert.equal((await trackerOf(tx)).reply_status, "interested", "the Lead tracker shows Interested");
    const l = await leadOf(tx);
    assert.equal(l.stop_state, "replied"); assert.equal(l.stop_reason, "form submission");
    assert.equal(l.data.reply_status, "interested"); assert.equal(l.data.interested, true);
    assert.deepEqual(await openRows(tx), [], "no follow-up is left on any channel");
    const after = await today(tx);
    assert.equal(after.plan.ready.filter((x) => x.lead_id === "u5-a").length, 0, "email 2 left the send plan");
    assert.equal(after.followups.social_due, 0);
    assert.deepEqual(after.forms.map((x) => [x.lead_id, x.business, x.subject]), [["u5-a", "Sample u5-a Plumbing", "Form: Sample demo form"]]);
    assert.equal((before.forms ?? []).length, 0);
    const all = await inbox(tx);
    const item = all.items.find((x) => x.lead_id === "u5-a");
    assert.ok(item, "in the Inbox");
    assert.equal(item.kind, "form"); assert.equal(item.lead_status, "interested"); assert.equal(item.waiting, false);
    assert.match(item.text, /Business name: Sample Business/);
    assert.equal(all.counts.interested, 1); assert.equal(all.counts.all, 1); assert.equal(all.counts.waiting, 0);
    assert.equal((await inbox(tx, { status: "interested" })).items.length, 1);
    assert.equal((await inbox(tx, { status: "not_sorted" })).items.length, 0);
    assert.equal((await inbox(tx, { system: true })).items.length, 0);
  }));

  for (const [name, bad] of [["a wrong token", "AAAAAAAAAAAAAAAAAAAAAA"], ["no token", null]]) {
    test(`${name}: saved with no lead, nothing else changes; the form still opens, empty`, () => inTx(async (tx) => {
      await world(tx);
      const g = await call(tx, "GET", bad);
      assert.equal(g.statusCode, 200);
      assert.equal(g.body.prefill, undefined);
      const open = (await openRows(tx)).length, was = await leadOf(tx);
      const r = await call(tx, "POST", bad);
      assert.equal(r.statusCode, 200);
      const [s] = await tx`select lead_id from form_submissions where id = ${r.body.submission_id}`;
      assert.equal(s.lead_id, null);
      assert.deepEqual(await leadOf(tx), was);
      assert.equal((await openRows(tx)).length, open);
      assert.equal((await today(tx)).forms.length, 0);
      assert.equal((await inbox(tx)).items.length, 0);
    }));
  }

  test("valid link: the form opens with the Business name filled in, and nothing else about the lead is sent", () => inTx(async (tx) => {
    const { token } = await world(tx);
    const g = await call(tx, "GET", token);
    assert.deepEqual(g.body.prefill, { business: "Sample u5-a Plumbing" });
    assert.deepEqual(Object.keys(g.body).sort(), ["description", "fields", "prefill", "slug", "thank_you", "title"]);
    assert.ok(!JSON.stringify(g.body).includes("u5-a@sample.test"));
  }));

  test("a do-not-contact lead stays do-not-contact", () => inTx(async (tx) => {
    const { token } = await world(tx, { stop: "do_not_contact" });
    await call(tx, "POST", token);
    const l = await leadOf(tx);
    assert.equal(l.stop_state, "do_not_contact"); assert.equal(l.do_not_contact, true);
    assert.equal((await trackerOf(tx)).reply_status, "do_not_contact");
  }));

  test("the spam trap and the rate limit still work with a valid link", () => inTx(async (tx) => {
    const { token } = await world(tx);
    const was = await leadOf(tx);
    assert.equal((await call(tx, "POST", token, { ...ANSWERS, _trap: "robot" })).statusCode, 200);
    assert.deepEqual(await leadOf(tx), was, "spam changes nothing on the lead");
    assert.equal((await today(tx)).forms.length, 0);
    await call(tx, "POST", token); await call(tx, "POST", token);
    assert.equal((await call(tx, "POST", token)).statusCode, 429, "fourth post on one personal link in a day");
  }));
});
