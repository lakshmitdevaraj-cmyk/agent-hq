// P3 run J on Neon dev, every transaction rolled back: Analytics (`outreach.analytics.overview` in lib/sql/analytics.ts).
// Numbers are checked on a made-up fixture as "after minus before" for the totals (dev holds real data) and exactly for
// rows only the fixture can fill (its own niche, area and week). All names and addresses are made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "rja-camp", NICHE = "Rjaplumbing", AREA = "Rjaville, ZZ"; // the campaign name is "<niche> – <area>", its stored niche is the search sentence (run K)
let n, an;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  an = await import("../../../netlify/functions/lib/sql/analytics.ts");
});
after(() => n?.close());

const overview = (tx) => an.runAnalyticsAction(tx, "outreach.analytics.overview", {});
const step = (o, k) => o.by_step.find((x) => x.step === k) ?? { sent: 0, replied: 0 };
const chan = (o, k) => o.by_channel.find((x) => x.channel === k) ?? { sent: 0, replied: 0 };
const reason = (o, k) => o.bounce_split.find((x) => x.key === k)?.count ?? 0;

/**
 * Leads: a (email 1 delivered, email 2 replied; interested), b (email 1 bounced: mailbox full), c (email 1 sent, email 2 bounced: 5.1.1),
 * d (email 1 delivered, replied: not sorted; plus a test reply that must not count), e (email 1 delivered, opt-out reply: Do not contact),
 * f (email 1 delivered, replied: Not now), g (email 1 bounced, no reason recorded). Facebook sent to a; Instagram sent to b; a marked replied by hand.
 */
async function seed(tx) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, created_at, updated_at, data)
           values (${CID}, ${CID}, ${`${NICHE} – ${AREA}`}, ${`${NICHE} companies in ${AREA}`}, ${AREA}, 'US', 'America/Chicago', true, now(), now(), '{}')`;
  const L = { a: ["replied", { reply_status: "interested" }], b: ["bounced", {}], c: ["bounced", {}], d: ["replied", {}], e: ["do_not_contact", {}], f: ["replied", { reply_status: "not_now", check_back_on: "2027-02-01" }], g: ["bounced", {}] };
  for (const [k, [stop, data]] of Object.entries(L)) {
    await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, stop_state, do_not_contact, created_at, data)
             values (${`rja-${k}`}, ${CID}, ${`rja-${k}`}, ${`Made-up Plumbing ${k}`}, ${`owner@rja-${k}.test`}, ${`owner@rja-${k}.test`}, 'Plumber', ${stop}, ${stop === "do_not_contact"}, now(), ${tx.json(data)})`;
  }
  const em = (id, lead, stepN, status, sent, extra = {}) => tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, subject, body_text, step, sequence_total, framework, status, sent_at, bounced_at, bounce_type, bounce_sub_type, bounce_code, click_count, created_at, updated_at, data)
    values (${id}, ${id}, ${CID}, ${lead}, ${`owner@${lead}.test`}, ${`owner@${lead}.test`}, 'plumbing', 'x', ${stepN}, 4, 'four-step', ${status}, ${sent}, ${status === "bounced" ? sent : null}, ${extra.type ?? null}, ${extra.sub ?? null}, ${extra.code ?? null}, 0, now(), now(), '{}')`;
  await em("rja-a1", "rja-a", 1, "delivered", "2026-11-02T15:00:00Z");
  await em("rja-a2", "rja-a", 2, "replied", "2026-11-09T15:00:00Z");
  await em("rja-b1", "rja-b", 1, "bounced", "2026-11-02T15:00:00Z", { type: "Transient", sub: "MailboxFull", code: "5.2.2" });
  await em("rja-c1", "rja-c", 1, "delivered", "2026-11-02T15:00:00Z");
  await em("rja-c2", "rja-c", 2, "bounced", "2026-11-09T15:00:00Z", { type: "Permanent", sub: "General", code: "5.1.1" });
  await em("rja-d1", "rja-d", 1, "replied", "2026-11-02T15:00:00Z");
  await em("rja-e1", "rja-e", 1, "replied", "2026-11-02T15:00:00Z");
  await em("rja-f1", "rja-f", 1, "replied", "2026-11-02T15:00:00Z");
  await em("rja-g1", "rja-g", 1, "bounced", "2026-11-02T15:00:00Z");
  const rp = (id, lead, email, kind, opt = false) => tx`insert into replies (id, blob_key, campaign_id, lead_id, original_email_id, from_address, from_key, subject, body_text, received_at, handled, opt_out, is_test, kind, data)
    values (${id}, ${`${CID}/${id}`}, ${CID}, ${lead}, ${email}, ${`owner@${lead}.test`}, ${`owner@${lead}.test`}, 'Re: plumbing', 'text', '2026-11-10T16:00:00Z', false, ${opt}, ${kind === "test"}, ${kind}, '{}')`;
  await rp("rja-r-a", "rja-a", "rja-a2", "person");
  await rp("rja-r-d", "rja-d", "rja-d1", "person");
  await rp("rja-r-d-test", "rja-d", "rja-d1", "test");
  await rp("rja-r-e", "rja-e", "rja-e1", "person", true);
  await rp("rja-r-f", "rja-f", "rja-f1", "person");
  for (const [id, lead, ch] of [["rja-s1", "rja-a", "facebook"], ["rja-s2", "rja-b", "instagram"]]) {
    await tx`insert into social_messages (id, record_id, campaign_id, lead_id, channel, step_key, step, label, body, status, type, sent_at, created_at)
             values (${`${id}:message`}, ${id}, ${CID}, ${lead}, ${ch}, 'message', 1, 'Message', 'Hello', 'sent', 'sequence', '2026-11-12T15:00:00Z', now())`;
  }
  await tx`insert into follow_up_state (lead_id, channel, blob_key, replied_by_hand, updated_at) values ('rja-a', 'all', 'rja-a/all', '2026-11-13T15:00:00Z', now())`;
  await tx`insert into clicks (id, campaign_id, lead_id, email_id, url, clicked_at, data) values ('rja-k1', ${CID}, 'rja-a', 'rja-a2', 'https://madeup.test/x', now(), '{}'), ('rja-k2', ${CID}, 'rja-a', 'rja-a2', 'https://madeup.test/x', now(), '{}')`;
}

describe("totals and rates", () => {
  test("totals move by exactly the fixture; rates are worked out from them", async () => {
    await n.callWrite(async (tx) => {
      const b = await overview(tx);
      await seed(tx);
      const a = await overview(tx);
      const d = (k) => a.totals[k] - b.totals[k];
      assert.equal(d("sent"), 9);
      assert.equal(d("delivered"), 6, "a1 a2 c1 d1 e1 f1: delivered, clicked or replied");
      assert.equal(d("bounced"), 3, "b1 c2 g1");
      assert.equal(d("replies"), 4, "four person replies; the test reply and nothing else is left out");
      assert.equal(d("clicks"), 2);
      assert.equal(d("leads"), 7);
      assert.equal(a.rates.reply, a.totals.sent ? a.totals.replies / a.totals.sent : null);
      assert.equal(a.rates.bounce, a.totals.sent ? a.totals.bounced / a.totals.sent : null);
      assert.equal(a.calls_booked, null, "'after P6'");
    });
  });
});

describe("reply rate by email step", () => {
  test("step 1 and step 2: sent, replied, rate", async () => {
    await n.callWrite(async (tx) => {
      const b = await overview(tx);
      await seed(tx);
      const a = await overview(tx);
      assert.equal(step(a, 1).sent - step(b, 1).sent, 7);
      assert.equal(step(a, 2).sent - step(b, 2).sent, 2);
      assert.equal(step(a, 1).replied - step(b, 1).replied, 3, "d1, e1, f1 were answered");
      assert.equal(step(a, 2).replied - step(b, 2).replied, 1, "a2");
      for (const s of a.by_step) assert.equal(s.rate, s.sent ? s.replied / s.sent : null);
    });
  });
});

describe("by channel, niche, area, week", () => {
  test("email / Facebook / Instagram / LinkedIn", async () => {
    await n.callWrite(async (tx) => {
      const b = await overview(tx);
      await seed(tx);
      const a = await overview(tx);
      assert.deepEqual(a.by_channel.map((c) => c.channel), ["email", "facebook", "instagram", "linkedin"]);
      assert.equal(chan(a, "email").sent - chan(b, "email").sent, 9);
      assert.equal(chan(a, "facebook").sent - chan(b, "facebook").sent, 1);
      assert.equal(chan(a, "instagram").sent - chan(b, "instagram").sent, 1);
      assert.equal(chan(a, "linkedin").sent - chan(b, "linkedin").sent, 0);
      assert.equal(chan(a, "facebook").replied - chan(b, "facebook").replied, 1, "a was marked replied by hand after a Facebook message");
    });
  });
  test("by niche and by area: the fixture's own row", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      const a = await overview(tx);
      const ni = a.by_niche.find((x) => x.name === NICHE), ar = a.by_area.find((x) => x.name === AREA);
      for (const row of [ni, ar]) {
        assert.ok(row);
        assert.deepEqual([row.leads, row.sent, row.replied, row.bounced], [7, 9, 4, 3]);
        assert.equal(row.rate, 4 / 9);
      }
    });
  });
  test("run K: on dev as it stands, a niche is a trade and an area is a place, never a whole search sentence", async () => {
    const a = await n.call((tx) => overview(tx));
    assert.ok(a.by_niche.length > 0 && a.by_area.length > 0);
    const sentences = a.by_niche.filter((x) => / (in|with|contractors|companies) /i.test(x.name) || x.name.length > 40).length;
    const longPlaces = a.by_area.filter((x) => /\bUSA\b|Texas|\d/.test(x.name) || x.name.length > 40).length;
    assert.equal(sentences, 0, "niches that look like a search sentence");
    assert.equal(longPlaces, 0, "areas written out with the country or the state's full name");
    // Emails whose campaign is gone (R10 orphans: 6 on dev) belong to no campaign, so they are in neither table.
    const inNiches = a.by_niche.reduce((s, x) => s + x.sent, 0), inAreas = a.by_area.reduce((s, x) => s + x.sent, 0);
    assert.equal(inNiches, inAreas, "the two tables count the same emails");
    assert.ok(inNiches <= a.totals.sent && a.totals.sent - inNiches < 20, "every campaign email is in exactly one niche and one area");
  });
  test("week by week: the fixture's sends land in the right week (Monday 2 Nov and 9 Nov 2026)", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      const a = await overview(tx);
      const w = (d) => a.by_week.find((x) => x.week_start === d);
      assert.ok(a.by_week.every((x, i, all) => i === 0 || all[i - 1].week_start < x.week_start), "oldest first");
      assert.ok(w("2026-11-02") && w("2026-11-09"));
      assert.ok(w("2026-11-02").sent >= 7 && w("2026-11-09").sent >= 2);
    });
  });
});

describe("the two splits", () => {
  test("replies by reply status add up to the replies total", async () => {
    await n.callWrite(async (tx) => {
      const b = await overview(tx);
      await seed(tx);
      const a = await overview(tx);
      const s = (k) => a.replies_split[k] - b.replies_split[k];
      assert.equal(s("interested"), 1);
      assert.equal(s("not_now"), 1);
      assert.equal(s("do_not_contact"), 1, "the opt-out");
      assert.equal(s("replied"), 1, "d: not sorted yet");
      const sum = (o) => o.replies_split.interested + o.replies_split.not_now + o.replies_split.do_not_contact + o.replies_split.replied;
      assert.equal(sum(a), a.totals.replies);
    });
  });
  test("bounces by plain reason add up to the bounced total; old bounces say 'Reason not recorded'", async () => {
    await n.callWrite(async (tx) => {
      const b = await overview(tx);
      await seed(tx);
      const a = await overview(tx);
      assert.equal(reason(a, "mailbox_full") - reason(b, "mailbox_full"), 1);
      assert.equal(reason(a, "no_such_address") - reason(b, "no_such_address"), 1);
      assert.equal(reason(a, "unknown") - reason(b, "unknown"), 1);
      assert.equal(a.bounce_split.reduce((s, x) => s + x.count, 0), a.totals.bounced);
      assert.equal(a.bounce_split.find((x) => x.key === "mailbox_full").label, "Mailbox full");
      assert.equal(a.bounce_split.find((x) => x.key === "unknown").label, "Reason not recorded");
    });
  });
});

describe("one statement for the page, not one per campaign (F4)", () => {
  test("the overview makes a small, fixed number of statements however many campaigns there are", async () => {
    await n.callWrite(async (tx) => {
      let calls = 0;
      const counted = new Proxy(tx, { apply(t, th, args) { if (Array.isArray(args[0]) && args[0].raw) calls++; return Reflect.apply(t, th, args); }, get(t, k) { const v = t[k]; return typeof v === "function" ? v.bind(t) : v; } });
      await overview(counted);
      const few = calls;
      await seed(tx);
      calls = 0;
      await overview(counted);
      assert.equal(calls, few);
      assert.ok(calls <= 3, `${calls} statements`);
    });
  });
});

// P4 part G: ONE definition of "replied": an email answered by a person (or marked replied with no reply row at all, an old import).
// The tile, the step table, the per-campaign column, the split and the weeks all count emails, so a person who writes twice is one.
describe("G the Replies tile counts the same as the emails table", () => {
  test("two replies to one email, and an old 'replied' email with no reply row: tile = step table = campaign column = split = weeks", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      const b = await overview(tx);
      const em = (id, lead, status) => tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, subject, body_text, step, sequence_total, framework, status, sent_at, created_at, updated_at, data)
        values (${id}, ${id}, ${CID}, ${lead}, ${`owner@${lead}.test`}, ${`owner@${lead}.test`}, 'plumbing', 'x', 1, 4, 'four-step', ${status}, now() - interval '1 day', now(), now(), '{}')`;
      const rp = (id, lead, email) => tx`insert into replies (id, blob_key, campaign_id, lead_id, original_email_id, from_address, from_key, subject, body_text, received_at, handled, opt_out, is_test, kind, data)
        values (${id}, ${`${CID}/${id}`}, ${CID}, ${lead}, ${email}, ${`owner@${lead}.test`}, ${`owner@${lead}.test`}, 'Re: plumbing', 'text', now() - interval '12 hours', false, false, false, 'person', '{}')`;
      for (const k of ["k", "l"]) await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, stop_state, do_not_contact, created_at, data)
        values (${`rjg-${k}`}, ${CID}, ${`rjg-${k}`}, ${`Made-up Plumbing ${k}`}, ${`owner@rjg-${k}.test`}, ${`owner@rjg-${k}.test`}, 'Plumber', 'none', false, now(), '{}')`;
      await em("rjg-k1", "rjg-k", "replied"); await rp("rjg-r-k1", "rjg-k", "rjg-k1"); await rp("rjg-r-k2", "rjg-k", "rjg-k1"); // one person, two replies
      await em("rjg-l1", "rjg-l", "replied");                                                                                  // no reply row (old import)
      const a = await overview(tx);
      const sumSteps = (o) => o.by_step.reduce((x, s) => x + s.replied, 0);
      assert.equal(a.totals.replies - b.totals.replies, 2, "two emails answered, not three replies");
      assert.equal(a.totals.replies - b.totals.replies, sumSteps(a) - sumSteps(b), "tile = step table");
      assert.equal(a.totals.replies, sumSteps(a), "and in total, not only the change");
      const split = (o) => o.replies_split.interested + o.replies_split.not_now + o.replies_split.do_not_contact + o.replies_split.replied;
      assert.equal(split(a), a.totals.replies, "the split adds up to the tile");
      const camp = a.campaigns.find((c) => c.id === CID);
      assert.equal(camp.emails_replied - b.campaigns.find((c) => c.id === CID).emails_replied, 2, "the campaign column");
      const weeks = a.by_week.reduce((x, w) => x + w.replies, 0) - b.by_week.reduce((x, w) => x + w.replies, 0);
      assert.equal(weeks, 2, "the weeks");
    });
  });
});

// UAT 3: Analytics leaves out test leads and their emails, as the Outreach page does (it showed 587/166/12 where Outreach showed 571/153/10).
describe("UAT 3 test leads are left out of Analytics", () => {
  test("a test lead, its sent, delivered and bounced emails and its reply change no total", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      const b = await overview(tx), bs = await tx`select 1`;
      assert.ok(bs);
      await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, stop_state, do_not_contact, is_test, created_at, data)
        values ('rjt-lead', ${CID}, 'rjt-lead', 'Made-up Test Lead', 'owner@rjt.test', 'owner@rjt.test', 'Plumber', 'none', false, true, now(), '{}')`;
      const em = (id, status, step) => tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, subject, body_text, step, sequence_total, framework, status, sent_at, created_at, updated_at, data)
        values (${id}, ${id}, ${CID}, 'rjt-lead', 'owner@rjt.test', 'owner@rjt.test', 'plumbing', 'x', ${step}, 4, 'four-step', ${status}, now() - interval '1 day', now(), now(), '{}')`;
      await em("rjt-1", "delivered", 1); await em("rjt-2", "bounced", 2); await em("rjt-3", "replied", 3);
      await tx`insert into replies (id, blob_key, campaign_id, lead_id, original_email_id, from_address, from_key, subject, body_text, received_at, handled, opt_out, is_test, kind, data)
        values ('rjt-r', 'rjt-r', ${CID}, 'rjt-lead', 'rjt-3', 'owner@rjt.test', 'owner@rjt.test', 'Re: x', 'text', now(), false, false, false, 'person', '{}')`;
      const a = await overview(tx);
      assert.deepEqual(a.totals, b.totals, "totals (leads, sent, delivered, bounced, replies) are the same with the test lead present");
      assert.deepEqual(a.by_step, b.by_step);
      const camp = (o) => o.campaigns.find((c) => c.id === CID);
      assert.deepEqual([camp(a).emails_sent, camp(a).emails_replied], [camp(b).emails_sent, camp(b).emails_replied], "the campaign list too");
    });
  });
});

// F3 (part F): the Replies tile and "Email 1 replied" count the same way, a person's replies only. An email marked replied whose only
// replies are system messages or a bounce report is not answered by a person, so it is not in the step table either.
describe("F3 the Replies tile and Email 1 replied agree", () => {
  test("a system message and a bounce report do not make an email 'replied' in the step table; a person's reply does", async () => {
    await n.callWrite(async (tx) => {
      const b = await overview(tx);
      await seed(tx);
      const mid = await overview(tx);
      const em = (id, lead, status) => tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, subject, body_text, step, sequence_total, framework, status, sent_at, created_at, updated_at, data)
        values (${id}, ${id}, ${CID}, ${lead}, ${`owner@${lead}.test`}, ${`owner@${lead}.test`}, 'plumbing', 'x', 1, 4, 'four-step', ${status}, '2026-11-02T15:00:00Z', now(), now(), '{}')`;
      const rp = (id, lead, email, kind) => tx`insert into replies (id, blob_key, campaign_id, lead_id, original_email_id, from_address, from_key, subject, body_text, received_at, handled, opt_out, is_test, kind, data)
        values (${id}, ${`${CID}/${id}`}, ${CID}, ${lead}, ${email}, ${`owner@${lead}.test`}, ${`owner@${lead}.test`}, 'Re: plumbing', 'text', '2026-11-10T16:00:00Z', false, false, false, ${kind}, '{}')`;
      for (const k of ["h", "i", "j"]) await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, stop_state, do_not_contact, created_at, data)
        values (${`rja-${k}`}, ${CID}, ${`rja-${k}`}, ${`Made-up Plumbing ${k}`}, ${`owner@rja-${k}.test`}, ${`owner@rja-${k}.test`}, 'Plumber', 'none', false, now(), '{}')`;
      await em("rja-h1", "rja-h", "replied"); await rp("rja-r-h", "rja-h", "rja-h1", "system");
      await em("rja-i1", "rja-i", "replied"); await rp("rja-r-i", "rja-i", "rja-i1", "bounce_report");
      await em("rja-j1", "rja-j", "replied"); await rp("rja-r-j", "rja-j", "rja-j1", "person");
      const a = await overview(tx);
      assert.equal(a.totals.replies - mid.totals.replies, 1, "only the person's reply is in the tile");
      assert.equal(step(a, 1).replied - step(mid, 1).replied, 1, "and only that email is 'replied' in the step table (was 3)");
      const sumSteps = a.by_step.reduce((x, s) => x + s.replied, 0), sumSteps0 = b.by_step.reduce((x, s) => x + s.replied, 0);
      assert.equal(a.totals.replies - b.totals.replies, sumSteps - sumSteps0, "the tile and the step table move together");
    });
  });
});
