// P3 run H on Neon dev: the Today screen's actions (lib/sql/today.ts), Archive / Unarchive and the Archived filter
// (lib/sql/campaigns.ts, migration 0023), the per-campaign History filter, and the scope classes of the new actions.
// Every write runs in a transaction that is rolled back. All names and addresses are made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const ROLLBACK = Symbol("rollback");
let t, c, ac, a, so, sql, closeDb;
async function inTx(fn) {
  let out;
  try { await sql.begin(async (tx) => { out = await fn(tx); throw ROLLBACK; }); } catch (e) { if (e !== ROLLBACK) throw e; }
  return out;
}
const rejects = (p, status, re) => assert.rejects(p, (e) => e.status === status && re.test(e.message));
const ctx = { newId: () => "h-" + Math.random().toString(36).slice(2, 9), createdBy: null };
const DAY = "2026-12-08"; // a Tuesday, not a holiday
const deps = { ownAddresses: [], newId: () => "h-" + Math.random().toString(36).slice(2, 9) };

before(async () => {
  const { localVar } = await import("../env.mjs");
  process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
  const client = await import("../../../netlify/functions/lib/db/client.ts");
  sql = client.db(); closeDb = client.closeDb;
  t = await import("../../../netlify/functions/lib/sql/today.ts");
  c = await import("../../../netlify/functions/lib/sql/campaigns.ts");
  ac = await import("../../../netlify/functions/lib/sql/access.ts");
  a = await import("../../../netlify/functions/lib/sql/activity.ts");
  await import("../equiv/new-path.mjs"); // registers the loader for the extensionless imports inside social.ts
  so = await import("../../../netlify/functions/lib/sql/social.ts");
});
after(() => closeDb?.());

/** One made-up campaign with leads and drafts to look at. */
async function fixture(tx) {
  const camp = await c.create(tx, { name: "Sample Plumbing Campaign", query: "sample plumbers", structured_query: { location: "Pearland, Texas, USA" } }, ctx);
  const lead = async (id, name, extra = {}) => {
    await tx`insert into leads (id, campaign_id, name, email, email_key, created_at) values (${id}, ${camp.id}, ${name}, ${id + "@sample.test"}, ${id + "@sample.test"}, now())`;
    if (extra.stop) await tx`update leads set stop_state = ${extra.stop} where id = ${id}`;
  };
  const email = (id, leadId, step, review, status = "drafted", reasons = null) => tx`insert into emails (id, campaign_id, lead_id, to_email, to_key, subject, body_text, step, framework, status, review_status, review_reasons, created_at, updated_at)
    values (${id}, ${camp.id}, ${leadId}, ${leadId + "@sample.test"}, ${leadId + "@sample.test"}, 'Sample', 'Sample body', ${step}, 'four-step', ${status}, ${review}, ${reasons === null ? null : tx.json(reasons)}, '2000-01-01', now())`;
  await lead("h-l-ready", "Sample Ready Plumbing"); await email("h-e-ready", "h-l-ready", 1, "ready");
  await lead("h-l-check", "Sample Check Plumbing"); await email("h-e-check", "h-l-check", 1, "check", "drafted", ["Mentions a price"]);
  await lead("h-l-new", "Sample Unchecked Plumbing"); await email("h-e-new", "h-l-new", 1, null);
  await lead("h-l-blocked", "Sample Blocked Plumbing"); await email("h-e-blocked", "h-l-blocked", 1, "blocked", "drafted", ["Claims we book jobs"]);
  await lead("h-l-replied", "Sample Replied Plumbing", { stop: "replied" }); await email("h-e-replied", "h-l-replied", 1, "ready");
  await tx`insert into replies (id, campaign_id, lead_id, from_address, from_key, subject, body_text, received_at, handled, kind)
           values ('h-r-1', ${camp.id}, 'h-l-replied', 'x@sample.test', 'x@sample.test', 'Re: Sample', 'Sounds good', now(), false, 'person'),
                  ('h-r-2', ${camp.id}, 'h-l-replied', 'x@sample.test', 'x@sample.test', 'Re: Sample', 'Old one', now(), true, 'person'),
                  ('h-r-3', ${camp.id}, 'h-l-replied', 'x@sample.test', 'x@sample.test', 'Re: Sample', 'Test', now(), false, 'test')`;
  await tx`insert into approvals (id, kind, items, status, requested_by, summary, approved_by, approved_at, expires_at)
           values ('h-a-pending', 'send_plan', '["h-e-ready"]'::jsonb, 'pending', 'connector:s', '{"count":1}'::jsonb, null, null, now() + interval '20 hours'),
                  ('h-a-old', 'send_plan', '["h-e-ready"]'::jsonb, 'pending', 'connector:s', '{"count":1}'::jsonb, null, null, now() - interval '1 hour')`;
  await tx`insert into social_messages (id, record_id, campaign_id, lead_id, channel, step_key, step, label, body, status, type, review_status, created_at)
           values ('h-s-1:message', 'h-s-1', ${camp.id}, 'h-l-ready', 'facebook', 'message', 1, 'Message', 'Hello from a sample', 'drafted', 'first', 'ready', now()),
                  ('h-s-2:note', 'h-s-2', ${camp.id}, 'h-l-check', 'linkedin', 'note', 1, 'Note', 'Hi sample', 'drafted', 'first', 'check', now())`;
  return camp;
}

describe("outreach.menu.counts (the cheap badge)", () => {
  test("module loads and answers three whole numbers", async () => {
    const r = await sql.begin("read only", (tx) => t.runTodayAction(tx, "outreach.menu.counts", {}, deps));
    for (const k of ["followups_due", "replies_waiting", "approvals_pending"]) assert.ok(Number.isInteger(r[k]) && r[k] >= 0, k);
  });

  test("it writes nothing: it runs in a READ ONLY transaction (followups.list rewrites follow_ups, this must not)", async () => {
    await assert.doesNotReject(sql.begin("read only", (tx) => t.runTodayAction(tx, "outreach.menu.counts", {}, deps)));
  });

  test("counts replies from people whose lead is not sorted, and pending approvals that have not expired", () => inTx(async (tx) => {
    const before = await t.runTodayAction(tx, "outreach.menu.counts", {}, deps);
    await fixture(tx);
    const after = await t.runTodayAction(tx, "outreach.menu.counts", {}, deps);
    assert.equal(after.replies_waiting - before.replies_waiting, 2, "two person replies on a lead not sorted yet (run J: handled no longer matters; the test reply does not count)");
    assert.equal(after.approvals_pending - before.approvals_pending, 1, "one live pending approval (the expired one does not count)");
  }));

  test("followups_due counts a due follow-up and not a stopped or future one", () => inTx(async (tx) => {
    const camp = await fixture(tx);
    const before = await t.runTodayAction(tx, "outreach.menu.counts", {}, deps);
    await tx`insert into follow_ups (lead_id, channel, campaign_id, step_key, position, due_date, stopped_reason) values
      ('h-l-ready', 'email', ${camp.id}, 'follow_up', 2, current_date - 1, null),
      ('h-l-check', 'email', ${camp.id}, 'follow_up', 2, current_date + 30, null),
      ('h-l-new', 'email', ${camp.id}, 'follow_up', 2, current_date - 1, 'replied')`;
    const after = await t.runTodayAction(tx, "outreach.menu.counts", {}, deps);
    assert.equal(after.followups_due - before.followups_due, 1);
  }));
});

describe("outreach.today (S1)", () => {
  test("a plain answer: replies, follow-ups, plan, social, approvals, alerts", () => inTx(async (tx) => {
    const r = await t.runTodayAction(tx, "outreach.today", { day: DAY }, deps);
    for (const k of ["day", "replies", "followups", "plan", "social", "approvals", "alerts"]) assert.ok(k in r, k);
    assert.equal(r.day, DAY);
    assert.ok(Array.isArray(r.alerts) && Array.isArray(r.approvals));
  }));

  test("replies waiting: the person replies of a lead not sorted yet, with the business name", () => inTx(async (tx) => {
    const base = await t.runTodayAction(tx, "outreach.today", { day: DAY }, deps);
    await fixture(tx);
    const r = await t.runTodayAction(tx, "outreach.today", { day: DAY }, deps);
    assert.equal(r.replies.waiting - base.replies.waiting, 2);
    const mine = r.replies.items.find((x) => x.id === "h-r-1");
    assert.ok(mine, "listed");
    assert.equal(mine.business, "Sample Replied Plumbing");
    assert.ok(r.replies.items.some((x) => x.id === "h-r-2"), "a handled reply on an unsorted lead still waits");
    assert.ok(!r.replies.items.some((x) => x.id === "h-r-3"), "the test reply is left out");
  }));

  test("the send plan in three groups, each with its reason", () => inTx(async (tx) => {
    await fixture(tx);
    const { plan } = await t.runTodayAction(tx, "outreach.today", { day: DAY }, deps);
    const ids = (g) => g.map((x) => x.email_id);
    assert.ok(ids(plan.ready).includes("h-e-ready"), "ready");
    assert.ok(!ids(plan.not_ready).includes("h-e-ready") && !ids(plan.blocked).includes("h-e-ready"));
    const check = plan.not_ready.find((x) => x.email_id === "h-e-check");
    assert.ok(check && /Mentions a price/.test(check.reason), "check this, with the reason");
    assert.equal(check.business, "Sample Check Plumbing");
    const fresh = plan.not_ready.find((x) => x.email_id === "h-e-new");
    assert.ok(fresh && /not (checked|marked)/i.test(fresh.reason), "never checked: says so");
    const blocked = plan.blocked.find((x) => x.email_id === "h-e-blocked");
    assert.ok(blocked && /Claims we book jobs/.test(blocked.reason), "blocked by the review, with the reason");
    const stopped = plan.blocked.find((x) => x.email_id === "h-e-replied");
    assert.ok(stopped && /replied/i.test(stopped.reason), "a lead that replied is blocked, with the reason");
    assert.ok(plan.ready_count >= 1 && plan.not_ready_count >= 2 && plan.blocked_count >= 2, "full counts");
  }));

  test("the ready group is exactly what planSend would send (same function)", () => inTx(async (tx) => {
    await fixture(tx);
    const { plan } = await t.runTodayAction(tx, "outreach.today", { day: DAY }, deps);
    const [{ p }] = await tx`select plan_send(${DAY}::date, '{}'::text[], null) as p`;
    assert.equal(plan.ready_count, p.items.length);
    assert.equal(plan.room, p.room);
  }));

  test("social: drafts by channel, and the ready ones come with their text to copy", () => inTx(async (tx) => {
    const base = await t.runTodayAction(tx, "outreach.today", { day: DAY }, deps);
    await fixture(tx);
    const { social } = await t.runTodayAction(tx, "outreach.today", { day: DAY }, deps);
    assert.equal(social.by_channel.facebook.drafts - base.social.by_channel.facebook.drafts, 1);
    assert.equal(social.by_channel.linkedin.drafts - base.social.by_channel.linkedin.drafts, 1);
    assert.equal(social.by_channel.facebook.ready - base.social.by_channel.facebook.ready, 1);
    assert.equal(social.by_channel.linkedin.ready - base.social.by_channel.linkedin.ready, 0, "a Check-this draft is not ready to copy");
    const copy = social.ready.find((x) => x.lead_id === "h-l-ready");
    assert.ok(copy && copy.body === "Hello from a sample" && copy.channel === "facebook" && copy.business === "Sample Ready Plumbing");
  }));

  test("approvals: the pending one is listed with its count and link id; the expired one is not", () => inTx(async (tx) => {
    await fixture(tx);
    const { approvals } = await t.runTodayAction(tx, "outreach.today", { day: DAY }, deps);
    const mine = approvals.find((x) => x.id === "h-a-pending");
    assert.ok(mine && mine.kind === "send_plan" && mine.count === 1 && mine.requested_by === "Claude (connector)");
    assert.ok(!approvals.some((x) => x.id === "h-a-old"));
  }));

  test("follow-ups: due and overdue are counted apart", () => inTx(async (tx) => {
    const camp = await fixture(tx);
    const base = await t.runTodayAction(tx, "outreach.today", { day: DAY }, deps);
    // The social follow-up goes on a lead with no email left to go: a lead still in its email sequence is not counted on social.
    await tx`insert into leads (id, campaign_id, name, email, email_key, created_at) values ('h-l-social', ${camp.id}, 'Sample Social Plumbing', null, null, now())`;
    await tx`insert into follow_ups (lead_id, channel, campaign_id, step_key, position, due_date) values
      ('h-l-ready', 'email', ${camp.id}, 'follow_up', 2, current_date - 5),
      ('h-l-social', 'facebook', ${camp.id}, 'follow_up', 2, (now() at time zone settings_time_zone())::date)`;
    const r = await t.runTodayAction(tx, "outreach.today", { day: DAY }, deps);
    assert.equal(r.followups.email_due - base.followups.email_due, 1);
    assert.equal(r.followups.social_due - base.followups.social_due, 1);
    assert.equal(r.followups.overdue - base.followups.overdue, 1);
  }));

  test("alerts: a job that stopped making progress, and an email stuck in sending", () => inTx(async (tx) => {
    const camp = await fixture(tx);
    const base = await t.runTodayAction(tx, "outreach.today", { day: DAY }, deps);
    await tx`insert into campaign_jobs (campaign_id, kind, status, total, done, started_at, progress_at) values (${camp.id}, 'generate', 'running', 10, 3, now() - interval '2 hours', now() - interval '1 hour')`;
    await tx`update emails set status = 'sending', updated_at = now() - interval '1 hour' where id = 'h-e-new'`;
    const r = await t.runTodayAction(tx, "outreach.today", { day: DAY }, deps);
    const kinds = r.alerts.map((x) => x.kind);
    assert.ok(kinds.includes("stuck_job") && kinds.includes("stuck_sending"), kinds.join());
    const job = r.alerts.find((x) => x.kind === "stuck_job");
    assert.match(job.text, /Sample Plumbing Campaign/);
    assert.ok(["warn", "bad"].includes(job.level));
    assert.ok(r.alerts.length > base.alerts.length);
  }));

  test("a bad day is refused", () => rejects(inTx((tx) => t.runTodayAction(tx, "outreach.today", { day: "tomorrow" }, deps)), 400, /day/));
});

describe("Archive / Unarchive (S2)", () => {
  test("archived campaigns leave the list, show under the Archived filter, and come back", () => inTx(async (tx) => {
    const camp = await c.create(tx, { name: "Sample Archive Campaign", query: "sample", structured_query: { location: "Pearland, Texas, USA" } }, ctx);
    assert.ok((await c.list(tx, {})).some((x) => x.id === camp.id));
    const r = await c.runCampaignAction(tx, "outreach.campaign.archive", { id: camp.id }, ctx);
    assert.ok(r.archived_at, "answers with the time");
    assert.ok(!(await c.list(tx, {})).some((x) => x.id === camp.id), "hidden by default");
    assert.ok(!(await c.list(tx, { filter: "active" })).some((x) => x.id === camp.id), "hidden under other filters");
    assert.ok((await c.list(tx, { filter: "archived" })).some((x) => x.id === camp.id), "shown under Archived");
    assert.ok((await c.list(tx, { filter: "archived" })).every((x) => x.archived_at), "and only archived ones there");
    assert.ok((await c.get(tx, camp.id)).archived_at, "get still opens it and says it is archived");
    assert.ok((await c.list(tx, { q: "Sample Archive" })).every((x) => x.id !== camp.id), "search does not find it either, outside Archived");
    await c.runCampaignAction(tx, "outreach.campaign.unarchive", { id: camp.id }, ctx);
    assert.ok((await c.list(tx, {})).some((x) => x.id === camp.id), "back in the list");
    assert.equal((await c.get(tx, camp.id)).archived_at ?? null, null);
  }));

  test("archiving deletes nothing: leads and emails stay", () => inTx(async (tx) => {
    const camp = await fixture(tx);
    await c.runCampaignAction(tx, "outreach.campaign.archive", { id: camp.id }, ctx);
    assert.equal((await tx`select count(*)::int as n from leads where campaign_id = ${camp.id}`)[0].n, 5);
    assert.equal((await tx`select count(*)::int as n from emails where campaign_id = ${camp.id}`)[0].n, 5);
  }));

  test("an unknown campaign is 404, a missing id is 400", async () => {
    await rejects(inTx((tx) => c.runCampaignAction(tx, "outreach.campaign.archive", { id: "nope-nope" }, ctx)), 404, /not found/);
    await rejects(inTx((tx) => c.runCampaignAction(tx, "outreach.campaign.unarchive", {}, ctx)), 400, /id required/);
  });

  test("an archived campaign's ready drafts leave the send plan (migration 0024), and come back when it is unarchived", () => inTx(async (tx) => {
    const camp = await fixture(tx);
    const inPlan = async () => (await tx`select plan_send(${DAY}::date, '{}'::text[], ${camp.id}) as p`)[0].p.items.map((i) => i.email_id);
    assert.ok((await inPlan()).includes("h-e-ready"), "in the plan before");
    await c.runCampaignAction(tx, "outreach.campaign.archive", { id: camp.id }, ctx);
    assert.deepEqual(await inPlan(), [], "nothing from an archived campaign");
    const { plan } = await t.runTodayAction(tx, "outreach.today", { day: DAY }, deps);
    for (const g of [plan.ready, plan.not_ready, plan.blocked]) assert.ok(!g.some((x) => x.campaign_id === camp.id), "Today shows none of it");
    await c.runCampaignAction(tx, "outreach.campaign.unarchive", { id: camp.id }, ctx);
    assert.ok((await inPlan()).includes("h-e-ready"), "back after unarchive");
  }));

  test("the new filter is accepted and the old ones still work", () => inTx(async (tx) => {
    for (const filter of ["active", "has_replies", "followups_due", "archived"]) await c.list(tx, { filter });
    await rejects(c.list(tx, { filter: "bogus" }), 400, /filter must be one of/);
  }));

  test("the archived filter can sort too", () => inTx(async (tx) => { await c.list(tx, { filter: "archived", sort: "name" }); }));
});

describe("History for one campaign (the Activity tab)", () => {
  test("activity.list with campaign_id returns only that campaign's entries", () => inTx(async (tx) => {
    const camp = await c.create(tx, { name: "Sample Activity Campaign", query: "sample", structured_query: { location: "Pearland, Texas, USA" } }, ctx);
    await a.runActivityAction(tx, "activity.log", { category: "outreach", summary: "Mine", details: { campaign_id: camp.id } }, { newId: ctx.newId });
    await a.runActivityAction(tx, "activity.log", { category: "outreach", summary: "Someone else's", details: { campaign_id: "other" } }, { newId: ctx.newId });
    const rows = await a.runActivityAction(tx, "activity.list", { campaign_id: camp.id }, { newId: ctx.newId });
    assert.ok(rows.length >= 1 && rows.every((r) => r.details?.campaign_id === camp.id));
    assert.ok(rows.some((r) => r.summary === "Mine"));
    await rejects(a.runActivityAction(tx, "activity.list", { campaign_id: 5 }, { newId: ctx.newId }), 400, /campaign_id/);
  }));
});

describe("Write message by hand (A4): outreach.social.create", () => {
  const sc = (tx, p) => so.runSocialAction(tx, "outreach.social.create", p, { newId: ctx.newId });
  const link = (tx, lead, kind, url) => tx`insert into lead_social_links (lead_id, kind, url, source) values (${lead}, ${kind}, ${url}, 'manual')`;
  test("saves a first message, marked Check this because no AI has reviewed it, and it reads back", () => inTx(async (tx) => {
    const camp = await fixture(tx);
    await link(tx, "h-l-new", "facebook", "https://www.facebook.com/sample.page");
    const rec = await sc(tx, { campaign_id: camp.id, lead_id: "h-l-new", channel: "facebook", parts: { message: "Hi, a hand-written sample." } });
    assert.equal(rec.channel, "facebook");
    assert.equal(rec.type, "first");
    assert.equal(rec.review_status, "check");
    assert.match(rec.review_reasons.join(" "), /not reviewed by the AI/);
    assert.equal(rec.parts[0].text, "Hi, a hand-written sample.");
    assert.equal(rec.url, "https://www.facebook.com/sample.page");
    const list = await so.runSocialAction(tx, "outreach.social.list", { campaign_id: camp.id, lead_id: "h-l-new" }, { newId: ctx.newId });
    assert.equal(list.length, 1);
    assert.equal((await tx`select written_by from social_messages where record_id = ${rec.id}`)[0].written_by, "lakshmi");
  }));
  test("a lead that already has a message on this channel gets a refusal that points at update", () => inTx(async (tx) => {
    const camp = await fixture(tx);
    await link(tx, "h-l-new", "facebook", "https://www.facebook.com/sample.page");
    await sc(tx, { campaign_id: camp.id, lead_id: "h-l-new", channel: "facebook", parts: { message: "First sample." } });
    await assert.rejects(sc(tx, { campaign_id: camp.id, lead_id: "h-l-new", channel: "facebook", parts: { message: "Second sample." } }), (e) => e.status === 409 && e.code === "draft_exists");
  }));
  test("refused: do-not-contact, empty text, unknown channel, unknown lead", () => inTx(async (tx) => {
    const camp = await fixture(tx);
    await link(tx, "h-l-new", "facebook", "https://www.facebook.com/sample.page");
    const no = (p, status, re) => assert.rejects(sc(tx, { campaign_id: camp.id, ...p }), (e) => e.status === status && re.test(e.message));
    await tx`update leads set stop_state = 'do_not_contact' where id = 'h-l-new'`;
    await no({ lead_id: "h-l-new", channel: "facebook", parts: { message: "Hi" } }, 409, /do not contact/i);
    await tx`update leads set stop_state = 'none' where id = 'h-l-new'`;
    await no({ lead_id: "h-l-new", channel: "facebook", parts: { message: "   " } }, 400, /text/i);
    await no({ lead_id: "h-l-new", channel: "myspace", parts: { message: "Hi" } }, 400, /channel/i);
    await no({ lead_id: "nobody", channel: "facebook", parts: { message: "Hi" } }, 404, /lead not found/i);
    assert.equal((await tx`select count(*)::int as n from social_messages where lead_id = 'h-l-new' and record_id not like 'h-s-%'`)[0].n, 0, "nothing was saved by a refused call");
    // UAT 2 (10 Dec): a channel with no stored page is allowed (she types the page link by hand).
    await sc(tx, { campaign_id: camp.id, lead_id: "h-l-new", channel: "instagram", parts: { message: "Hi" } });
    assert.equal((await tx`select count(*)::int as n from social_messages where lead_id = 'h-l-new' and channel = 'instagram'`)[0].n, 1);
  }));
});

describe("who may run what (the bad cases, refused)", () => {
  const key = (scope) => ({ kind: "agent", agent_id: "a1", sign_in_name: "made-up", scope });
  test("outreach.social.verify can save a blocked status, so a read-only key is refused", () => {
    const no = ac.scopeRefusal(key("read"), "outreach.social.verify", {});
    assert.equal(no?.status, 403);
    assert.match(no.message, /read only/);
    assert.equal(ac.actionClass("outreach.social.verify"), "drafts");
  });
  test("a drafts key and the master key may still verify", () => {
    assert.equal(ac.scopeRefusal(key("drafts"), "outreach.social.verify", {}), null);
    assert.equal(ac.scopeRefusal({ kind: "master", scope: "full" }, "outreach.social.verify", {}), null);
  });
  test("Archive and Unarchive need a key that can write drafts: read only is refused", () => {
    for (const act of ["outreach.campaign.archive", "outreach.campaign.unarchive"]) {
      assert.equal(ac.scopeRefusal(key("read"), act, { id: "x" })?.status, 403, act);
      assert.equal(ac.scopeRefusal(key("drafts"), act, { id: "x" }), null, act);
    }
  });
  test("Write message needs a key that can write drafts: read only is refused", () => {
    assert.equal(ac.scopeRefusal(key("read"), "outreach.social.create", {})?.status, 403);
    assert.equal(ac.scopeRefusal(key("drafts"), "outreach.social.create", {}), null);
  });
  test("Today and the badge are read-only actions: a read key may call them", () => {
    for (const act of ["outreach.today", "outreach.menu.counts"]) assert.equal(ac.scopeRefusal(key("read"), act, {}), null, act);
  });
});
