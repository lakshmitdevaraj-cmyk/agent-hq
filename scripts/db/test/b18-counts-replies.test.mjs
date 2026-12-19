// Batch 18 Dec, items 19, 31, 20 on the test database, every transaction rolled back. All data is made up; real fetch refused.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "b18g2-camp";
let n, em, so, rp, ac, rs, realFetch, idn = 0;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  em = await import("../../../netlify/functions/lib/sql/emails.ts");
  so = await import("../../../netlify/functions/lib/sql/social.ts");
  rp = await import("../../../netlify/functions/lib/sql/replies.ts");
  ac = await import("../../../netlify/functions/lib/sql/activity.ts");
  rs = await import("../../../netlify/functions/lib/replysort.ts");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
});
after(() => { globalThis.fetch = realFetch; return n?.close(); });

const newId = () => `b18g2-id-${++idn}`;
async function seed(tx, leads = [["a", "owner@b18g2-a.test"]]) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign b18g2', 'plumber', 'Katy, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now(), now(), '{}')`;
  await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ time_zone: "America/Chicago", sending_inbox_id: "inbox-send@madeup-agentmail.test" })}) on conflict (key) do update set data = excluded.data`;
  for (const [id, email, extra = {}] of leads) {
    const lid = `b18g2-${id}`;
    await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, is_test, merged_into, created_at, data)
             values (${lid}, ${CID}, ${lid}, ${`Made-up Plumbing ${id}`}, ${email}, ${email}, 'Plumber', ${extra.test ?? false}, ${extra.merged ?? null}, now(), '{}')`;
    await tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, to_name, subject, body_text, step, sequence_total, framework, status, agentmail_thread_id, sent_at, created_at, updated_at, data)
             values (${`${lid}-e1`}, ${`${lid}-e1`}, ${CID}, ${lid}, ${email}, ${email}, ${`Made-up Plumbing ${id}`}, 'calls', 'Made-up email 1', 1, 4, 'four-step', 'sent', ${`thread-${lid}`}, now() - interval '20 days', now() - interval '20 days', now() - interval '20 days', '{}')`;
  }
}
const addDraft = (tx, id) => tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, subject, body_text, step, sequence_total, framework, status, created_at, updated_at, data)
  select ${`${id}-d2`}, ${`${id}-d2`}, campaign_id, lead_id, to_email, to_key, 'Re: calls', 'Made-up email 2', 2, 4, 'four-step', 'drafted', now(), now(), '{}' from emails where id = ${`${id}-e1`}`;
const stored = async (tx, lead, channel = "email") => (await tx`select row from follow_ups where lead_id = ${lead} and channel = ${channel}`).map((r) => (typeof r.row === "string" ? JSON.parse(r.row) : r.row));

describe("item 19: saving, editing and deleting a draft updates the stored follow-ups Today counts", () => {
  test("email: create adds the row, edit changes it, delete removes it", () => n.callWrite(async (tx) => {
    await seed(tx);
    assert.deepEqual(await stored(tx, "b18g2-a"), []);
    const d = await em.create(tx, { campaign_id: CID, lead_id: "b18g2-a", subject: "Re: calls", body_text: "Made-up email 2 text.", framework: "four-step", sequence_position: 2, sequence_total: 4 }, { newId, isAgent: false });
    assert.equal((await stored(tx, "b18g2-a"))[0]?.text, "Made-up email 2 text.");
    await em.update(tx, { campaign_id: CID, email_id: d.id, body_text: "Changed text." });
    assert.equal((await stored(tx, "b18g2-a"))[0]?.text, "Changed text.");
    await em.remove(tx, { campaign_id: CID, email_id: d.id });
    assert.deepEqual(await stored(tx, "b18g2-a"), []);
  }));

  test("social: editing and deleting the next message updates its row", () => n.callWrite(async (tx) => {
    await seed(tx);
    const run = (action, p) => so.runSocialAction(tx, action, { campaign_id: CID, lead_id: "b18g2-a", channel: "facebook", ...p }, { newId });
    await so.saveWrittenSocial(tx, { campaign_id: CID, lead_id: "b18g2-a", channel: "facebook", url: "", type: "sequence", model: "made-up", parts: ["message", "follow_up", "last"].map((key) => ({ key, text: `Made-up ${key}`, blocked: false, reasons: [] })) });
    await run("outreach.social.mark_sent", { part: "message" });
    assert.equal((await stored(tx, "b18g2-a", "facebook"))[0]?.text, "Made-up follow_up");
    await run("outreach.social.update", { parts: { follow_up: "New follow-up words" } });
    assert.equal((await stored(tx, "b18g2-a", "facebook"))[0]?.text, "New follow-up words");
    await run("outreach.social.delete", {});
    assert.deepEqual((await stored(tx, "b18g2-a", "facebook")).filter((r) => r.text === "New follow-up words"), []);
  }));
});

const incoming = (from, text, o = {}) => ({ eventType: "message.received", source: "webhook", alert: false, message: { message_id: `in-${++idn}`, thread_id: `no-such-thread-${idn}`, inbox_id: "inbox-send@madeup-agentmail.test",
  from, to: ["inbox-send@madeup-agentmail.test"], subject: "Hello", text, timestamp: new Date().toISOString(), ...o } });
const ingest = (tx, from, text, o) => rp.ingest(tx, incoming(from, text, o), { newId, ownAddresses: [], agentmail: null });
const leadRow = async (tx, id) => (await tx`select stop_state, do_not_contact from leads where id = ${id}`)[0];
const drafts = async (tx, id) => (await tx`select count(*)::int as n from emails where lead_id = ${id} and status = 'drafted'`)[0].n;

describe("item 31: a reply with no thread match is matched by sender address", () => {
  test("exactly one lead: linked, labelled, and the usual rules run", () => n.callWrite(async (tx) => {
    await seed(tx);
    await addDraft(tx, "b18g2-a");
    const r = await ingest(tx, "owner@b18g2-a.test", "Sounds interesting, tell me more.");
    assert.deepEqual([r.reply.lead_id, r.reply.campaign_id], ["b18g2-a", CID]);
    assert.equal((await tx`select data->>'matched_by' as m from replies where id = ${r.reply.id}`)[0].m, "address");
    assert.equal((await leadRow(tx, "b18g2-a")).stop_state, "replied");
  }));
  test("\"Don't need the service\" stops the lead and removes the later draft", () => n.callWrite(async (tx) => {
    await seed(tx);
    await addDraft(tx, "b18g2-a");
    const r = await ingest(tx, "owner@b18g2-a.test", "Don't need the service");
    assert.equal(r.opt_out, true);
    assert.equal((await leadRow(tx, "b18g2-a")).do_not_contact, true);
    assert.equal(await drafts(tx, "b18g2-a"), 0);
  }));
  for (const [name, leads, from] of [
    ["two leads with the address", [["a", "both@b18g2.test"], ["b", "both@b18g2.test"]], "both@b18g2.test"],
    ["no lead", [["a", "owner@b18g2-a.test"]], "stranger@b18g2-x.test"],
    ["only a test lead", [["a", "owner@b18g2-a.test", { test: true }]], "owner@b18g2-a.test"],
  ]) test(`${name}: stays unmatched`, () => n.callWrite(async (tx) => {
    await seed(tx, leads);
    assert.equal((await ingest(tx, from, "Tell me more.")).reply.lead_id ?? null, null);
  }));
  test("an automatic answer is not matched by address", () => n.callWrite(async (tx) => {
    await seed(tx);
    const r = await ingest(tx, "owner@b18g2-a.test", "I am out of the office until Monday.", { subject: "Automatic reply" });
    assert.equal(r.reply.lead_id ?? null, null);
  }));
  test("link to a lead by hand: sets the lead and runs the same rules", () => n.callWrite(async (tx) => {
    await seed(tx);
    await addDraft(tx, "b18g2-a");
    const r = await ingest(tx, "other-box@b18g2-a.test", "Please remove us.");
    assert.equal(r.reply.lead_id ?? null, null);
    await rp.runReplyAction((fn) => fn(tx), "outreach.replies.link", { id: r.reply.id, lead_id: "b18g2-a" }, { newId, ownAddresses: [], agentmail: null });
    assert.equal((await tx`select lead_id from replies where id = ${r.reply.id}`)[0].lead_id, "b18g2-a");
    assert.equal((await leadRow(tx, "b18g2-a")).do_not_contact, true);
    assert.equal(await drafts(tx, "b18g2-a"), 0);
    await assert.rejects(() => rp.runReplyAction((fn) => fn(tx), "outreach.replies.link", { id: r.reply.id, lead_id: "b18g2-a" }, { newId, ownAddresses: [], agentmail: null }), /already/);
  }));
  test("the new phrases, and the near-misses that must not count", () => {
    for (const t of ["Don't need the service", "We do not need your services, thanks.", "don’t need this service"]) assert.equal(rs.isDeclineReply("Re: calls", t), true, t);
    for (const t of ["No need for a call, just send the recording", "We don't need the service until May, call me then", "I don't need to think about it, yes"]) assert.equal(rs.isDeclineReply("Re: calls", t), false, t);
  });
});

describe("item 20: drafting lines are hidden unless asked for, and removed after 90 days", () => {
  const line = (tx, id, category, summary, age) => tx`insert into activity (id, blob_key, category, summary, details, created_at, data) values (${id}, ${id}, ${category}, ${summary}, '{}', now() - make_interval(days => ${age}), '{}')`;
  const LINES = [["b18a-draft", "content", "Agent drafted an email (x step 1/4) for Made-up"], ["b18a-rewrote", "content", "Agent rewrote the draft (x step 1/4) for Made-up"],
    ["b18a-you", "content", "You wrote an email (x step 1/4) for Made-up"], ["b18a-sent", "email", "Sent an email to Made-up"], ["b18a-reply", "email", "Reply from Made-up"]];
  test("activity.list", () => n.callWrite(async (tx) => {
    for (const [id, c, s] of LINES) await line(tx, id, c, s, 1);
    const ids = async (p) => (await ac.runActivityAction(tx, "activity.list", { limit: 500, ...p }, { newId })).map((r) => r.id).filter((i) => i.startsWith("b18a-")).sort();
    assert.deepEqual(await ids({}), ["b18a-reply", "b18a-sent", "b18a-you"]);
    assert.deepEqual(await ids({ show_drafts: true }), LINES.map((l) => l[0]).sort());
  }));
  test("cleanup: only the old agent drafting lines go", () => n.callWrite(async (tx) => {
    for (const [id, c, s] of LINES) await line(tx, id, c, s, 91);
    await line(tx, "b18a-new", "content", "Agent drafted an email (x step 1/4) for Made-up", 89);
    await tx`select * from purge_old_records(now())`;
    const left = (await tx`select id from activity where id like 'b18a-%' order by id`).map((r) => r.id);
    assert.deepEqual(left, ["b18a-new", "b18a-reply", "b18a-sent", "b18a-you"]);
  }));
});
