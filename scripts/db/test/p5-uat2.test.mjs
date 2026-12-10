// UAT round 2: social blocks for leads with no saved page (hand-typed link, write by hand), follow-ups started by a
// message recorded by hand with no written run, the new Add lead fields and the "Manual leads" campaign, and Analytics
// counting the same emails as Outreach. Made-up rows only; every transaction rolled back; network refused.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "p5u-camp";
const NOW = new Date("2026-11-30T15:00:00.000Z"); // Monday, 09:00 in Chicago
let n, so, ld, fu, al, an, realFetch;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
  const lib = "../../../netlify/functions/lib/sql";
  so = await import(`${lib}/social.ts`);
  ld = await import(`${lib}/leads.ts`);
  fu = await import(`${lib}/followups.ts`);
  al = await import(`${lib}/addlead.ts`);
  an = await import(`${lib}/analytics.ts`);
});
after(() => { globalThis.fetch = realFetch; return n?.close(); });

let idn = 0;
const deps = { newId: () => `p5u-id-${++idn}`, now: () => NOW };
const refused = (p, status, re) => assert.rejects(p, (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; });

async function seed(tx, leads = ["p5u-a"]) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign P5U', 'plumber', 'Madeupville, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now(), now(), '{}')`;
  await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ time_zone: "America/Chicago", follow_up_gaps_social: [3, 8, 15], postal_address: "1 Made Up Street" })})
           on conflict (key) do update set data = excluded.data`;
  for (const id of leads) await tx`insert into leads (id, campaign_id, blob_key, name, created_at, stop_state, data) values (${id}, ${CID}, ${id}, ${`Made-up Plumbing ${id}`}, now(), 'none', '{}')`;
}

describe("a lead with no saved page", () => {
  test("a message written by hand is saved for every channel", () => n.callWrite(async (tx) => {
    await seed(tx);
    for (const [channel, key] of [["facebook", "message"], ["instagram", "message"], ["linkedin", "note"]]) {
      const r = await so.runSocialAction(tx, "outreach.social.create", { campaign_id: CID, lead_id: "p5u-a", channel, parts: { [key]: "Hi there, a made-up hello about missed calls." } }, deps);
      assert.equal(r.url || "", "", channel);
      assert.equal(r.parts[0].text, "Hi there, a made-up hello about missed calls.", channel);
    }
  }));

  test("a page link typed by hand is saved on the lead; a link of the wrong site is refused", () => n.callWrite(async (tx) => {
    await seed(tx);
    const P = { campaign_id: CID, lead_id: "p5u-a" };
    const r = await ld.runLeadAction(tx, "outreach.leads.update", { ...P, facebook: "facebook.com/MadeUp-P5U/", instagram: "https://www.instagram.com/madeup_p5u", linkedin: "https://www.linkedin.com/company/madeup-p5u" });
    assert.equal(r.social.facebook, "https://facebook.com/madeup-p5u");
    assert.equal(r.social.instagram, "https://instagram.com/madeup_p5u");
    assert.equal(r.social.linkedin_company, "https://linkedin.com/company/madeup-p5u");
    const links = await tx`select kind, source from lead_social_links where lead_id = 'p5u-a' order by kind`;
    assert.deepEqual(links.map((x) => `${x.kind}:${x.source}`), ["facebook:manual", "instagram:manual", "linkedin_company:manual"]);
    await refused(ld.runLeadAction(tx, "outreach.leads.update", { ...P, facebook: "https://www.instagram.com/madeup" }), 400, /Facebook/);
    await refused(ld.runLeadAction(tx, "outreach.leads.update", { ...P, instagram: "not a link" }), 400, /Instagram/);
  }));
});

describe("a message recorded by hand starts the follow-ups (F1c), with no written run", () => {
  const touch = (tx, lead, channel, at, i) => tx`insert into touches (id, blob_key, lead_id, campaign_id, channel, kind, sent_at, body, source, data)
    values (${`${lead}-t${i}`}, ${`${lead}-t${i}`}, ${lead}, ${CID}, ${channel}, ${i === 1 ? "first" : "follow_up"}, ${at}, 'A made-up message sent by hand.', 'manual', '{}')`;
  const list = async (tx) => (await fu.runFollowupAction(tx, "followups.list", { full: true }, { now: () => NOW })).rows;

  test("Facebook and Instagram: the follow-up, then the last message, then nothing; LinkedIn and a gone page give none", () => n.callWrite(async (tx) => {
    await seed(tx, ["p5u-a", "p5u-b", "p5u-c", "p5u-gone"]);
    await tx`update leads set data = ${tx.json({ fb_checked: { at: "2026-11-22T10:00:00Z", result: "gone", note: "" } })} where id = 'p5u-gone'`;
    await touch(tx, "p5u-a", "facebook", "2026-11-20T15:00:00Z", 1);
    await touch(tx, "p5u-a", "linkedin", "2026-11-20T15:00:00Z", 2);
    await touch(tx, "p5u-b", "instagram", "2026-11-13T15:00:00Z", 1);
    await touch(tx, "p5u-b", "instagram", "2026-11-18T15:00:00Z", 2);
    for (const i of [1, 2, 3]) await touch(tx, "p5u-c", "facebook", `2026-11-1${i}T15:00:00Z`, i);
    await touch(tx, "p5u-gone", "facebook", "2026-11-20T15:00:00Z", 1);
    const rows = await list(tx);
    const of = (id) => rows.filter((r) => r.lead_id === id);
    assert.deepEqual(of("p5u-a").map((r) => [r.channel, r.step_key, r.due_date, r.bucket, r.can_mark, r.hand_only]), [["facebook", "follow_up", "2026-11-23", "overdue", false, true]]);
    assert.deepEqual(of("p5u-b").map((r) => [r.channel, r.step_key, r.due_date, r.can_mark]), [["instagram", "last", "2026-11-23", false]]); // 13 Nov + 8 = Sat 21 → Mon 23
    assert.deepEqual(of("p5u-c"), []);
    assert.deepEqual(of("p5u-gone"), []);
  }));

  test("a written run takes over: no second row", () => n.callWrite(async (tx) => {
    await seed(tx);
    for (const [key, step] of [["message", 1], ["follow_up", 2]]) await tx`insert into social_messages (id, record_id, campaign_id, lead_id, channel, step_key, step, label, body, status, type, review_status, created_at, updated_at, data)
      values (${`p5u-a-facebook:${key}`}, 'p5u-a-facebook', ${CID}, 'p5u-a', 'facebook', ${key}, ${step}, ${key}, 'Made-up text', 'drafted', 'sequence', 'ready', now(), now(), '{}')`;
    await touch(tx, "p5u-a", "facebook", "2026-11-20T15:00:00Z", 1);
    const mine = (await list(tx)).filter((r) => r.lead_id === "p5u-a");
    assert.equal(mine.length, 1);
    assert.equal(mine[0].can_mark, true);
    assert.ok(!mine[0].hand_only);
  }));
});

describe("Add lead (single): owner, city, note, source and the Manual leads campaign", () => {
  const ctx = { newId: () => `p5u-new-${++idn}` };
  const lead = { name: "Made-up Drains P5U", phone: "(555) 019-0771", owner_name: "Sam Madeup", city: "Madeupville", note: "Met at a made-up trade show", source: "Referral" };

  test("the four fields are stored on the lead", () => n.callWrite(async (tx) => {
    await seed(tx);
    const r = await al.addLeads(tx, { campaign_id: CID, format: "single", lead }, ctx);
    const a = r.added[0];
    assert.equal(a.owner_name, "Sam Madeup");
    assert.equal(a.contact_name, "Sam Madeup");
    assert.equal(a.owner_confidence, "high");
    assert.equal(a.city, "Madeupville");
    assert.equal(a.address, "Madeupville");
    assert.equal(a.note, "Met at a made-up trade show");
    assert.equal(a.found_via, "Referral");
  }));

  test("'manual' makes the Manual leads campaign once; a preview makes nothing", () => n.callWrite(async (tx) => {
    await tx`update campaigns set name = name || ' (old)' where name = 'Manual leads'`; // inside the rolled-back transaction
    const count = async () => Number((await tx`select count(*)::int as c from campaigns where name = 'Manual leads'`)[0].c);
    const dry = await al.addLeads(tx, { campaign_id: "manual", format: "single", lead, dry_run: true }, ctx);
    assert.equal(dry.added.length, 1);
    assert.equal(await count(), 0);
    const one = await al.addLeads(tx, { campaign_id: "manual", format: "single", lead }, ctx);
    const two = await al.addLeads(tx, { campaign_id: "manual", format: "single", lead: { name: "Made-up Drains Two", phone: "(555) 019-0772" } }, ctx);
    assert.equal(await count(), 1);
    assert.equal(one.added[0].campaign_id, two.added[0].campaign_id);
  }));
});

describe("Analytics counts the same emails as Outreach", () => {
  test("a sent email kept from a deleted lead (no lead, no campaign) is not counted", () => n.callWrite(async (tx) => {
    const sent = async () => (await an.analyticsOverview(tx)).by_channel.find((c) => c.channel === "email").sent;
    const before = await sent();
    await tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, subject, body_text, step, status, sent_at, created_at, updated_at, data)
             values ('p5u-orphan', 'p5u-orphan', 'p5u-deleted', null, 'gone@alcance-test.invalid', 'gone@alcance-test.invalid', 'made-up', 'Made-up', 1, 'sent', now(), now(), now(), '{}')`;
    assert.equal(await sent(), before);
  }));
});
