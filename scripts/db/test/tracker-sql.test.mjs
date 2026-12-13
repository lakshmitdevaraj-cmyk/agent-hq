// P3 run I on Neon dev (every write rolled back; every name and address made up; AgentMail is a stand-in and a real fetch is refused):
//   1. the Lead tracker list: Status (one status per lead), Social, Campaign, More filters, search, sort, paging, ids, all, side panel
//   2. reply status: Interested, Not now (check-back date), Do not contact, Replied, and undoing a Do not contact
//   3. a bounced lead whose email is changed to a different address can be emailed again
//   4. Check back rows on Follow-ups, and the menu badge equal to Today's email + social follow-ups
//   5. polite no's on the SQL reply path (a near miss is not caught)
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { emptyWorld } from "./empty-world.mjs";

const ROLLBACK = Symbol("rollback");
let tr, c, ld, send, rules, fu, td, rp, sql, closeDb, realFetch;
async function inTx(fn) {
  let out;
  try { await sql.begin(async (tx) => { await emptyWorld(tx); out = await fn(tx); throw ROLLBACK; }); } catch (e) { if (e !== ROLLBACK) throw e; }
  return out;
}
const ctx = { newId: () => "ri-" + Math.random().toString(36).slice(2, 9), createdBy: null };
let seq = 0;

before(async () => {
  const { localVar } = await import("../env.mjs");
  process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
  const client = await import("../../../netlify/functions/lib/db/client.ts");
  sql = client.db(); closeDb = client.closeDb;
  await import("../equiv/new-path.mjs");
  tr = await import("../../../netlify/functions/lib/sql/tracker.ts");
  c = await import("../../../netlify/functions/lib/sql/campaigns.ts");
  ld = await import("../../../netlify/functions/lib/sql/leads.ts");
  send = await import("../../../netlify/functions/lib/sql/send.ts");
  fu = await import("../../../netlify/functions/lib/sql/followups.ts");
  td = await import("../../../netlify/functions/lib/sql/today.ts");
  rp = await import("../../../netlify/functions/lib/sql/replies.ts");
  rules = await import("../../../netlify/functions/lib/messagerules.ts");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
});
after(() => { globalThis.fetch = realFetch; return closeDb?.(); });

const camp = (tx, name = "Sample Plumbing Campaign") => c.create(tx, { name, query: "sample plumbers", structured_query: { location: "Pearland, Texas, USA" } }, ctx);
let n = 0;
async function lead(tx, id, cid, o = {}) {
  const email = o.email === undefined ? `${id}@sample.test` : o.email;
  await tx`insert into leads (id, campaign_id, name, owner_name, email, email_key, phone, website, category, gap_score, is_test, excluded, do_not_contact, merged_into, stop_state, site_check, data, created_at)
           values (${id}, ${cid}, ${o.name ?? "Sample " + id}, ${o.owner ?? null}, ${email}, ${email}, ${o.phone ?? null}, ${o.website ?? null}, ${o.category ?? "Plumber"}, ${o.gap ?? null},
                   ${o.is_test ?? false}, ${o.excluded ?? false}, ${o.dnc ?? false}, ${o.merged_into ?? null}, ${o.stop ?? "none"}, ${o.site_check ? tx.json(o.site_check) : null}, ${tx.json(o.data ?? {})},
                   ${new Date(Date.UTC(2026, 0, 1, 0, 0, ++n))})`;
  return id;
}
async function email(tx, id, leadId, cid, step, status, o = {}) {
  const at = o.daysAgo === undefined ? new Date() : new Date(Date.now() - o.daysAgo * 86400000);
  await tx`insert into emails (id, campaign_id, lead_id, to_email, to_key, subject, body_text, step, framework, status, review_status, sent_at, created_at, updated_at)
           values (${id}, ${cid}, ${leadId}, ${leadId + "@sample.test"}, ${leadId + "@sample.test"}, 'Sample', 'Sample body', ${step}, 'four-step', ${status}, ${o.review ?? null},
                   ${["sent", "delivered", "opened", "replied", "bounced"].includes(status) ? at : null}, '2000-01-01', now())`;
}
const link = (tx, leadId, kind, url) => tx`insert into lead_social_links (lead_id, kind, url, source) values (${leadId}, ${kind}, ${url}, 'manual')`;
const ids = (r) => r.rows.map((x) => x.id).sort();
const list = (tx, cid, p = {}) => tr.runTrackerAction(tx, "outreach.tracker.list", { campaign_id: cid, status: "all_good", ...p });

describe("All 4 emails sent, no reply", () => {
  test("only leads whose email 4 went out and who did not reply, bounce or ask to stop", () => inTx(async (tx) => {
    const { id: cid } = await camp(tx);
    const four = async (leadId, o = {}, last = "delivered") => { await lead(tx, leadId, cid, o); for (const s of [1, 2, 3]) await email(tx, `${leadId}-${s}`, leadId, cid, s, "sent"); await email(tx, `${leadId}-4`, leadId, cid, 4, last); };
    await four("a4-yes");
    await four("a4-bnc", { stop: "bounced" }, "bounced");
    await four("a4-rep", { stop: "replied" });
    await four("a4-dnc", { stop: "do_not_contact", dnc: true });
    await four("a4-draft", {}, "drafted");
    await lead(tx, "a4-three", cid); await email(tx, "a4-three-3", "a4-three", cid, 3, "sent");
    assert.deepEqual(ids(await list(tx, cid, { status: "all_4_no_reply" })), ["a4-yes"]);
  }));
});

/** One lead for each status, all in one made-up campaign. */
async function statuses(tx) {
  const cp = await camp(tx);
  const cid = cp.id;
  await lead(tx, "ri-not", cid, { gap: 80 });
  await lead(tx, "ri-e1", cid, { gap: 70 }); await email(tx, "ri-e1-1", "ri-e1", cid, 1, "delivered");
  await lead(tx, "ri-e2", cid, { gap: 65 }); await email(tx, "ri-e2-1", "ri-e2", cid, 1, "sent", { daysAgo: 20 }); await email(tx, "ri-e2-2", "ri-e2", cid, 2, "opened", { daysAgo: 10 });
  await lead(tx, "ri-int", cid, { stop: "replied", data: { reply_status: "interested" } }); await email(tx, "ri-int-1", "ri-int", cid, 1, "replied");
  await lead(tx, "ri-now", cid, { stop: "replied", data: { reply_status: "not_now", check_back_on: "2027-03-01" } }); await email(tx, "ri-now-1", "ri-now", cid, 1, "replied");
  await lead(tx, "ri-rep", cid, { stop: "replied" }); await email(tx, "ri-rep-1", "ri-rep", cid, 1, "replied");
  await lead(tx, "ri-bnc", cid, { stop: "bounced" }); await email(tx, "ri-bnc-1", "ri-bnc", cid, 1, "bounced");
  await lead(tx, "ri-dnc", cid, { stop: "do_not_contact", dnc: true }); await email(tx, "ri-dnc-1", "ri-dnc", cid, 1, "replied");
  await lead(tx, "ri-noe", cid, { email: null });
  await lead(tx, "ri-nf", cid, { excluded: true });
  await lead(tx, "ri-test", cid, { is_test: true });
  await lead(tx, "ri-gone", cid, { merged_into: "ri-not" });
  return cp;
}

// ── 1. the list ───────────────────────────────────────────────────────────

describe("1. Lead tracker list", () => {
  test("every Status choice returns exactly its leads, and each lead is in exactly one", () => inTx(async (tx) => {
    const cp = await statuses(tx);
    const want = {
      not_emailed: ["ri-not"], emailed_no_reply: ["ri-e1", "ri-e2"], interested: ["ri-int"], not_now: ["ri-now"], replied: ["ri-rep"],
      bounced: ["ri-bnc"], do_not_contact: ["ri-dnc"], no_email: ["ri-noe"], not_a_fit: ["ri-nf"],
    };
    const seen = [];
    for (const [status, expect] of Object.entries(want)) {
      const r = await list(tx, cp.id, { status });
      assert.deepEqual(ids(r), expect.sort(), status);
      assert.equal(r.total, expect.length, status + " total");
      seen.push(...ids(r));
    }
    assert.equal(new Set(seen).size, seen.length, "no lead in two statuses");
    // the default hides Not a fit, test leads and merged duplicates
    const all = await list(tx, cp.id);
    assert.deepEqual(ids(all), ["ri-bnc", "ri-dnc", "ri-e1", "ri-e2", "ri-int", "ri-not", "ri-noe", "ri-now", "ri-rep"].sort());
  }));

  test("rows carry one coloured phrase for the email status and no date", () => inTx(async (tx) => {
    const cp = await statuses(tx);
    const r = await list(tx, cp.id);
    const by = Object.fromEntries(r.rows.map((x) => [x.id, x]));
    assert.equal(by["ri-not"].status_label, "Not emailed yet");
    assert.equal(by["ri-e1"].status_label, "Email 1 sent");
    assert.equal(by["ri-e2"].status_label, "Email 2 sent");
    assert.equal(by["ri-int"].status_label, "Interested");
    assert.equal(by["ri-now"].status_label, "Not now");
    assert.equal(by["ri-rep"].status_label, "Replied");
    assert.equal(by["ri-bnc"].status_label, "Bounced");
    assert.equal(by["ri-dnc"].status_label, "Do not contact");
    assert.equal(by["ri-noe"].status_label, "No email address");
    for (const x of r.rows) assert.ok(!/\d{4}-\d{2}-\d{2}/.test(x.status_label), "no date in the phrase");
  }));

  test("the highest email step that went out counts, and a drafted step does not", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-s3", cp.id);
    await email(tx, "ri-s3-1", "ri-s3", cp.id, 1, "delivered"); await email(tx, "ri-s3-2", "ri-s3", cp.id, 2, "delivered"); await email(tx, "ri-s3-3", "ri-s3", cp.id, 3, "drafted", { review: "ready" });
    const r = await list(tx, cp.id);
    assert.equal(r.rows[0].status_label, "Email 2 sent");
  }));

  test("Social: message sent, has a page but not messaged, no social page (any channel)", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-ss", cp.id); await link(tx, "ri-ss", "facebook", "https://facebook.test/ss");
    await tx`insert into social_messages (id, record_id, campaign_id, lead_id, channel, step_key, step, body, status, sent_at, created_at, updated_at) values ('ri-sm-1', 'ri-sm-1', ${cp.id}, 'ri-ss', 'facebook', 'message', 1, 'Sample', 'sent', now(), now(), now())`;
    await lead(tx, "ri-sp", cp.id); await link(tx, "ri-sp", "instagram", "https://instagram.test/sp");
    await lead(tx, "ri-sn", cp.id); await link(tx, "ri-sn", "yelp", "https://yelp.test/sn"); // Yelp is not a social page for messaging
    await lead(tx, "ri-st", cp.id); await link(tx, "ri-st", "linkedin_company", "https://linkedin.test/st");
    await tx`insert into touches (id, lead_id, campaign_id, channel, kind, sent_at, source) values ('ri-t-1', 'ri-st', ${cp.id}, 'linkedin', 'message', now(), 'manual')`;
    assert.deepEqual(ids(await list(tx, cp.id, { social: "sent" })), ["ri-ss", "ri-st"]);
    assert.deepEqual(ids(await list(tx, cp.id, { social: "page_not_messaged" })), ["ri-sp"]);
    assert.deepEqual(ids(await list(tx, cp.id, { social: "none" })), ["ri-sn"]);
    assert.equal((await list(tx, cp.id, { social: "all" })).total, 4);
    const by = Object.fromEntries((await list(tx, cp.id)).rows.map((x) => [x.id, x]));
    assert.match(by["ri-ss"].social_label, /^Facebook sent$/);
    assert.match(by["ri-sp"].social_label, /^Has page, not messaged$/);
    assert.match(by["ri-sn"].social_label, /^No social page$/);
    assert.equal(by["ri-ss"].links.facebook, "https://facebook.test/ss");
  }));

  test("Campaign filter keeps to one campaign", () => inTx(async (tx) => {
    const a = await camp(tx, "Sample Campaign A"), b = await camp(tx, "Sample Campaign B");
    await lead(tx, "ri-ca", a.id); await lead(tx, "ri-cb", b.id);
    assert.deepEqual(ids(await list(tx, a.id)), ["ri-ca"]);
    const both = await tr.runTrackerAction(tx, "outreach.tracker.list", { status: "all_good", q: "sample ri-c" });
    assert.deepEqual(ids(both), ["ri-ca", "ri-cb"]);
    assert.equal(both.rows.find((x) => x.id === "ri-cb").campaign_name, "Sample Campaign B");
  }));

  test("search: business, owner, email, phone, website, city", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-q1", cp.id, { name: "Zorblat Plumbing Co", owner: "Quentin Marbles", phone: "555-0142", website: "https://zorblat.test" });
    await lead(tx, "ri-q2", cp.id, { name: "Other Co" });
    for (const q of ["zorblat plumb", "marbles", "ri-q1@sample", "555-0142", "zorblat.test"]) assert.deepEqual(ids(await list(tx, cp.id, { q })), ["ri-q1"], q);
    assert.equal((await list(tx, cp.id, { q: "no-such-thing-xyz" })).total, 0);
    // wildcards typed by hand are literal
    assert.equal((await list(tx, cp.id, { q: "%" })).total, 0);
  }));

  test("More filters: Has (any of), Niche, High gap, Last contact, Facebook checked, Possible lead-gen, Show test leads", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-h1", cp.id, { phone: "555-0101", category: "Roofer", gap: 75, site_check: { whatsapp_url: "https://wa.me/15550101" } }); await link(tx, "ri-h1", "facebook", "https://facebook.test/h1");
    await lead(tx, "ri-h2", cp.id, { category: "Plumber", gap: 20, site_check: { contact_form_url: "https://h2.test/contact" } }); await link(tx, "ri-h2", "linkedin_person", "https://linkedin.test/h2");
    await lead(tx, "ri-h3", cp.id, { email: null, category: "Plumber", gap: 60, data: { fb_checked: { at: "2026-12-01T00:00:00Z", result: "real", note: "" } } }); await link(tx, "ri-h3", "instagram", "https://instagram.test/h3");
    await lead(tx, "ri-h4", cp.id, { is_test: true, category: "Plumber" });
    const has = (h) => list(tx, cp.id, { has: h }).then(ids);
    assert.deepEqual(await has(["facebook"]), ["ri-h1"]);
    assert.deepEqual(await has(["linkedin"]), ["ri-h2"]);
    assert.deepEqual(await has(["instagram"]), ["ri-h3"]);
    assert.deepEqual(await has(["whatsapp"]), ["ri-h1"]);
    assert.deepEqual(await has(["contact_form"]), ["ri-h2"]);
    assert.deepEqual(await has(["phone"]), ["ri-h1"]);
    assert.deepEqual(await has(["email"]), ["ri-h1", "ri-h2"]);
    assert.deepEqual(await has(["facebook", "instagram"]), ["ri-h1", "ri-h3"], "has any of");
    assert.deepEqual(ids(await list(tx, cp.id, { niche: "Roofer" })), ["ri-h1"]);
    assert.deepEqual(ids(await list(tx, cp.id, { high_gap: true })), ["ri-h1", "ri-h3"]);
    assert.deepEqual(ids(await list(tx, cp.id, { fb_checked: true })), ["ri-h3"]);
    assert.deepEqual(ids(await list(tx, cp.id, { show_test: true })), ["ri-h1", "ri-h2", "ri-h3", "ri-h4"]);
    assert.deepEqual(ids(await list(tx, cp.id)), ["ri-h1", "ri-h2", "ri-h3"], "test leads are hidden by default");
  }));

  test("Last contact more than 3 / 7 / 14 / 30 days ago", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-d2", cp.id); await email(tx, "ri-d2-1", "ri-d2", cp.id, 1, "sent", { daysAgo: 2 });
    await lead(tx, "ri-d9", cp.id); await email(tx, "ri-d9-1", "ri-d9", cp.id, 1, "sent", { daysAgo: 9 });
    await lead(tx, "ri-d20", cp.id); await email(tx, "ri-d20-1", "ri-d20", cp.id, 1, "sent", { daysAgo: 20 });
    await lead(tx, "ri-d40", cp.id); await email(tx, "ri-d40-1", "ri-d40", cp.id, 1, "sent", { daysAgo: 40 });
    await lead(tx, "ri-dn", cp.id); // never contacted: not "last contact"
    const d = (days) => list(tx, cp.id, { last_contact_days: days }).then(ids);
    assert.deepEqual(await d(3), ["ri-d20", "ri-d40", "ri-d9"]);
    assert.deepEqual(await d(7), ["ri-d20", "ri-d40", "ri-d9"]);
    assert.deepEqual(await d(14), ["ri-d20", "ri-d40"]);
    assert.deepEqual(await d(30), ["ri-d40"]);
    await assert.rejects(list(tx, cp.id, { last_contact_days: 5 }), (e) => e.status === 400);
  }));

  test("Not a fit by the app's own rule: hidden when nobody contacted the lead, kept when someone did; Possible lead-gen is a flag, not hidden", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-a1", cp.id, { site_check: { not_home_service: "A wholesale supplier, not a home service" } });
    await lead(tx, "ri-a2", cp.id, { site_check: { not_home_service: "A wholesale supplier, not a home service" } }); await email(tx, "ri-a2-1", "ri-a2", cp.id, 1, "delivered");
    await lead(tx, "ri-a3", cp.id);
    assert.deepEqual(ids(await list(tx, cp.id)), ["ri-a2", "ri-a3"]);
    assert.deepEqual(ids(await list(tx, cp.id, { status: "not_a_fit" })), ["ri-a1"]);
  }));

  test("sort: gap (default, none last), name, newest, either direction", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-o1", cp.id, { name: "Bravo", gap: 10 }); await lead(tx, "ri-o2", cp.id, { name: "Alpha", gap: 90 }); await lead(tx, "ri-o3", cp.id, { name: "Charlie", gap: null });
    const order = async (p) => (await list(tx, cp.id, p)).rows.map((x) => x.id);
    assert.deepEqual(await order({}), ["ri-o2", "ri-o1", "ri-o3"]);
    assert.deepEqual(await order({ sort: "gap", dir: "asc" }), ["ri-o1", "ri-o2", "ri-o3"]);
    assert.deepEqual(await order({ sort: "name" }), ["ri-o2", "ri-o1", "ri-o3"]);
    assert.deepEqual(await order({ sort: "name", dir: "desc" }), ["ri-o3", "ri-o1", "ri-o2"]);
    assert.deepEqual(await order({ sort: "newest" }), ["ri-o3", "ri-o2", "ri-o1"]);
    await assert.rejects(list(tx, cp.id, { sort: "owner" }), (e) => e.status === 400);
  }));

  test("paging: pages never repeat or skip a lead; total and the range come from the database; 25 / 50 / 100 and small test pages", () => inTx(async (tx) => {
    const cp = await camp(tx);
    for (let i = 1; i <= 7; i++) await lead(tx, `ri-pg${i}`, cp.id, { gap: i % 3 ? i : null });
    const seen = [];
    for (let off = 0; off < 7; off += 3) {
      const r = await list(tx, cp.id, { limit: 3, offset: off });
      assert.equal(r.total, 7); assert.equal(r.offset, off); assert.equal(r.limit, 3);
      assert.equal(r.rows.length, Math.min(3, 7 - off));
      seen.push(...r.rows.map((x) => x.id));
    }
    assert.equal(new Set(seen).size, 7);
    assert.equal((await list(tx, cp.id, { limit: 100 })).rows.length, 7);
    assert.equal((await list(tx, cp.id)).limit, 50, "50 by default");
    assert.deepEqual((await list(tx, cp.id, { offset: 500 })).rows, [], "past the end is an empty page");
    for (const bad of [{ limit: 0 }, { limit: 101 }, { limit: 2.5 }, { offset: -1 }, { offset: "x" }]) await assert.rejects(list(tx, cp.id, bad), (e) => e.status === 400, JSON.stringify(bad));
  }));

  test("ids: every id matching the filters (select all matching); all: every matching row, all pages (export)", () => inTx(async (tx) => {
    const cp = await camp(tx);
    for (let i = 1; i <= 7; i++) await lead(tx, `ri-ex${i}`, cp.id);
    await lead(tx, "ri-exnf", cp.id, { excluded: true });
    const r = await tr.runTrackerAction(tx, "outreach.tracker.list", { campaign_id: cp.id, status: "all_good", limit: 3, ids: true });
    assert.equal(r.ids.length, 7); assert.equal(r.total, 7);
    const all = await tr.runTrackerAction(tx, "outreach.tracker.list", { campaign_id: cp.id, status: "all_good", limit: 3, all: true });
    assert.equal(all.rows.length, 7, "the whole filtered set, not the page");
    const nf = await tr.runTrackerAction(tx, "outreach.tracker.list", { campaign_id: cp.id, status: "not_a_fit", all: true });
    assert.deepEqual(ids(nf), ["ri-exnf"], "export follows the filters (Not a fit is exported when asked for)");
  }));

  test("rows leave out the heavy parts (no site check, no draft text)", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-lt", cp.id, { site_check: { x: "y".repeat(2000) } });
    const row = (await list(tx, cp.id)).rows[0];
    assert.ok(!("site_check" in row) && !("body_text" in row));
    assert.ok(JSON.stringify(row).length < 2500);
  }));

  test("the side panel call gives the full lead (touches, drafts, facts, site check) plus its reply status; a merged or missing lead is 404", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-pn", cp.id, { stop: "replied", data: { reply_status: "not_now", check_back_on: "2027-03-01" }, site_check: { checked_at: "2026-12-01T00:00:00Z" } });
    await email(tx, "ri-pn-1", "ri-pn", cp.id, 1, "replied");
    const r = await tr.runTrackerAction(tx, "outreach.tracker.lead", { lead_id: "ri-pn" });
    assert.equal(r.id, "ri-pn"); assert.equal(r.reply_status, "not_now"); assert.equal(r.check_back_on, "2027-03-01");
    assert.ok(r.touches && typeof r.touches.total === "number"); assert.ok(Array.isArray(r.facts)); assert.equal(r.campaign_name, "Sample Plumbing Campaign");
    await lead(tx, "ri-pm", cp.id, { merged_into: "ri-pn" });
    await assert.rejects(tr.runTrackerAction(tx, "outreach.tracker.lead", { lead_id: "ri-pm" }), (e) => e.status === 404);
    await assert.rejects(tr.runTrackerAction(tx, "outreach.tracker.lead", { lead_id: "nope-x" }), (e) => e.status === 404);
    await assert.rejects(tr.runTrackerAction(tx, "outreach.tracker.lead", {}), (e) => e.status === 400);
  }));

  test("facets (first load): campaigns and niches for the dropdowns", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-fc", cp.id, { category: "Zzz Sample Niche" });
    const r = await tr.runTrackerAction(tx, "outreach.tracker.list", { campaign_id: cp.id, facets: true });
    assert.ok(r.facets.campaigns.some((x) => x.id === cp.id && x.name === "Sample Plumbing Campaign"));
    assert.ok(r.facets.niches.includes("Zzz Sample Niche"));
    assert.equal((await list(tx, cp.id)).facets, undefined);
  }));
});

// ── 2. reply status ───────────────────────────────────────────────────────

const setStatus = (tx, lead_id, status, extra = {}) => tr.runTrackerAction(tx, "outreach.lead.reply_status", { lead_id, status, ...extra });
const leadRow = async (tx, id) => (await tx`select stop_state, do_not_contact, stop_reason, data from leads where id = ${id}`)[0];

describe("2. reply status", () => {
  test("Interested: stopped for cold outreach, shown as Interested", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-r1", cp.id); await email(tx, "ri-r1-1", "ri-r1", cp.id, 1, "replied");
    const r = await setStatus(tx, "ri-r1", "interested");
    assert.equal(r.reply_status, "interested");
    const row = await leadRow(tx, "ri-r1");
    assert.equal(row.stop_state, "replied"); assert.equal(row.do_not_contact, false); assert.equal(row.data.reply_status, "interested");
    assert.equal((await list(tx, cp.id)).rows[0].status_label, "Interested");
  }));

  test("Not now: stopped, with a check-back date (3 months by default, editable, must be a real date)", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-r2", cp.id);
    const r = await setStatus(tx, "ri-r2", "not_now");
    assert.match(r.check_back_on, /^\d{4}-\d{2}-\d{2}$/);
    const [{ ok }] = await tx`select (${r.check_back_on}::date between current_date + 85 and current_date + 95) as ok`;
    assert.ok(ok, "about 3 months out");
    assert.equal((await leadRow(tx, "ri-r2")).stop_state, "replied");
    const r2 = await setStatus(tx, "ri-r2", "not_now", { check_back_on: "2027-06-15" });
    assert.equal(r2.check_back_on, "2027-06-15");
    assert.equal((await leadRow(tx, "ri-r2")).data.check_back_on, "2027-06-15");
    for (const bad of ["tomorrow", "2027-02-31", "2020-01-01"]) await assert.rejects(setStatus(tx, "ri-r2", "not_now", { check_back_on: bad }), (e) => e.status === 400, bad);
    // another status drops the date
    await setStatus(tx, "ri-r2", "interested");
    assert.equal((await leadRow(tx, "ri-r2")).data.check_back_on, undefined);
  }));

  test("Do not contact: never contacted again, unsent drafts removed, sent emails kept; same as an opt-out", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-r3", cp.id); await email(tx, "ri-r3-1", "ri-r3", cp.id, 1, "delivered"); await email(tx, "ri-r3-2", "ri-r3", cp.id, 2, "drafted", { review: "ready" });
    await tx`insert into social_messages (id, record_id, campaign_id, lead_id, channel, step_key, step, body, status, created_at, updated_at) values ('ri-sm-r3', 'ri-sm-r3', ${cp.id}, 'ri-r3', 'facebook', 'message', 1, 'Sample', 'drafted', now(), now())`;
    const r = await setStatus(tx, "ri-r3", "do_not_contact");
    assert.equal(r.reply_status, "do_not_contact"); assert.equal(r.drafts_removed, 1);
    const row = await leadRow(tx, "ri-r3");
    assert.equal(row.do_not_contact, true); assert.equal(row.stop_state, "do_not_contact");
    assert.equal((await tx`select count(*)::int n from emails where lead_id = 'ri-r3'`)[0].n, 1, "the sent email stays");
    assert.equal((await tx`select skipped from social_messages where id = 'ri-sm-r3'`)[0].skipped, true, "the social draft is stopped too (migration 0015)");
    assert.equal((await list(tx, cp.id)).rows[0].status_label, "Do not contact");
  }));

  test("she can change her mind, including undoing a Do not contact (even an automatic one)", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-r4", cp.id, { stop: "do_not_contact", dnc: true, data: { do_not_contact_reply_id: "x" } }); await email(tx, "ri-r4-1", "ri-r4", cp.id, 1, "replied");
    const r = await setStatus(tx, "ri-r4", "replied");
    assert.equal(r.reply_status, "replied");
    const row = await leadRow(tx, "ri-r4");
    assert.equal(row.do_not_contact, false); assert.equal(row.stop_state, "replied");
    assert.equal(row.data.reply_status, undefined, "Replied = not sorted yet: no stored sort");
    assert.equal((await list(tx, cp.id)).rows[0].status_label, "Replied");
    const r2 = await setStatus(tx, "ri-r4", "interested");
    assert.equal(r2.reply_status, "interested");
  }));

  test("Do not contact also stops every other lead on the same address (an opt-out stops the address)", () => inTx(async (tx) => {
    const a = await camp(tx, "Sample A"), b = await camp(tx, "Sample B");
    await lead(tx, "ri-r5a", a.id, { email: "same@sample.test" }); await lead(tx, "ri-r5b", b.id, { email: "same@sample.test" });
    await setStatus(tx, "ri-r5a", "do_not_contact");
    assert.equal((await leadRow(tx, "ri-r5b")).do_not_contact, true);
  }));

  test("refusals: unknown status, missing lead, merged lead, missing id", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-r6", cp.id); await lead(tx, "ri-r6m", cp.id, { merged_into: "ri-r6" });
    await assert.rejects(setStatus(tx, "ri-r6", "maybe"), (e) => e.status === 400);
    await assert.rejects(setStatus(tx, "nope-x", "interested"), (e) => e.status === 404);
    await assert.rejects(setStatus(tx, "ri-r6m", "interested"), (e) => e.status === 404);
    await assert.rejects(tr.runTrackerAction(tx, "outreach.lead.reply_status", { status: "interested" }), (e) => e.status === 400);
    assert.equal((await leadRow(tx, "ri-r6")).stop_state, "none", "nothing changed");
  }));

  test("the scope: reply status needs the drafts scope, the tracker reads need read only", async () => {
    const ac = await import("../../../netlify/functions/lib/sql/access.ts");
    assert.equal(ac.actionClass("outreach.tracker.list"), "read");
    assert.equal(ac.actionClass("outreach.tracker.lead"), "read");
    assert.equal(ac.actionClass("outreach.lead.reply_status"), "drafts");
    const readKey = { kind: "agent", scope: "read" };
    assert.equal(ac.scopeRefusal(readKey, "outreach.lead.reply_status")?.status, 403, "a read-only key is refused");
    assert.equal(ac.scopeRefusal(readKey, "outreach.tracker.list"), null);
  });
});

// ── 3. bounced, then a new address ───────────────────────────────────────

const BODY = "Hello Made-up Plumbing team. I noticed your plumbing crew works around Katy. Would you like me to send a short recording of an assistant answering a call?";
const HTML = '<p>Hello Made-up Plumbing team. See <a href="https://madeup-link.test/page">this page</a>.</p>';
function stub() {
  const calls = [];
  return { calls, inbox: async () => ({ inbox_id: "inbox-made-up", email: "inbox@madeup-own.test", display_name: "Made-up Sender" }), setDisplayName: async () => {},
    post: async (path, body) => { calls.push({ path, body }); const no = calls.length; return { ok: true, message_id: `am-msg-${no}`, thread_id: `am-thread-${no}` }; } };
}
const doSend = (tx, am, params) => { let k = 0; return send.runSendAction((fn) => fn(tx), "outreach.emails.send", params, { agentmail: am, baseUrl: "https://made-up.test", ownAddresses: ["me@madeup-own.test"], newId: () => `ri-${++seq}-${++k}` }); };

async function bouncedFixture(tx) {
  const cp = await camp(tx);
  await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ postal_address: "1 Made Up Street, Katy, TX 77449", time_zone: "America/Chicago", daily_send_limit: 30, follow_up_gaps_email: [3, 8, 15] })})
           on conflict (key) do update set data = outreach_settings.data || excluded.data`;
  const old = "ri-bn@madeup-test.com";
  await lead(tx, "ri-bn", cp.id, { email: old, stop: "bounced" });
  await tx`insert into contacts (blob_key, kind, email, campaign_id, value) values (${"bounced/" + old}, 'bounced', ${old}, '', now()::text)`;
  await tx`insert into emails (id, campaign_id, lead_id, to_email, to_key, to_name, subject, body_text, body_html, sender_name, step, sequence_total, framework, status, review_status, reviewed_by, rules_version, created_at, updated_at)
           values ('ri-bn-e', ${cp.id}, 'ri-bn', ${old}, ${old}, 'Made-up Plumbing', 'plumbing', ${BODY}, ${HTML}, 'Made-up Sender', 1, 1, 'one-off', 'drafted', 'ready', 'lakshmi', ${rules.RULES_VERSION}, now(), now())`;
  return { cp, old };
}

describe("3. bounced, then a new email address", () => {
  test("control: while the address is the bounced one, nothing is sent", () => inTx(async (tx) => {
    const { cp } = await bouncedFixture(tx);
    const am = stub();
    const r = await doSend(tx, am, { campaign_id: cp.id });
    assert.equal(r.sent, 0); assert.equal(am.calls.length, 0);
  }));

  test("a different address clears Bounced for that lead, and it can be emailed again; the old address stays on the bounced list", () => inTx(async (tx) => {
    const { cp, old } = await bouncedFixture(tx);
    const r = await ld.setEmail(tx, { campaign_id: cp.id, lead_id: "ri-bn", email: "ri-bn-new@madeup-test.com" });
    assert.equal(r.email, "ri-bn-new@madeup-test.com");
    assert.equal((await leadRow(tx, "ri-bn")).stop_state, "none");
    assert.equal((await tx`select count(*)::int n from contacts where kind = 'bounced' and email = ${old}`)[0].n, 1, "old address still listed");
    assert.equal((await list(tx, cp.id, { status: "all_good" })).rows[0].status_label, "Not emailed yet");
    const am = stub();
    const sent = await doSend(tx, am, { campaign_id: cp.id });
    assert.equal(sent.sent, 1, "the lead is sent to again");
  }));

  test("editing back to the bounced address blocks it again", () => inTx(async (tx) => {
    const { cp, old } = await bouncedFixture(tx);
    await ld.setEmail(tx, { campaign_id: cp.id, lead_id: "ri-bn", email: "ri-bn-new@madeup-test.com" });
    await ld.setEmail(tx, { campaign_id: cp.id, lead_id: "ri-bn", email: old });
    assert.equal((await leadRow(tx, "ri-bn")).stop_state, "bounced");
    const am = stub();
    assert.equal((await doSend(tx, am, { campaign_id: cp.id })).sent, 0);
    assert.equal(am.calls.length, 0);
  }));

  test("a new address that is itself on the bounced list does not clear it; the same address typed again does not clear it; update with email behaves the same", () => inTx(async (tx) => {
    const { cp, old } = await bouncedFixture(tx);
    const other = "ri-other-bounced@madeup-test.com";
    await tx`insert into contacts (blob_key, kind, email, campaign_id, value) values (${"bounced/" + other}, 'bounced', ${other}, '', now()::text)`;
    await ld.setEmail(tx, { campaign_id: cp.id, lead_id: "ri-bn", email: other });
    assert.equal((await leadRow(tx, "ri-bn")).stop_state, "bounced");
    await ld.setEmail(tx, { campaign_id: cp.id, lead_id: "ri-bn", email: other });
    assert.equal((await leadRow(tx, "ri-bn")).stop_state, "bounced");
    await ld.update(tx, { campaign_id: cp.id, lead_id: "ri-bn", email: "ri-bn-third@madeup-test.com" });
    assert.equal((await leadRow(tx, "ri-bn")).stop_state, "none");
    void old;
  }));

  test("only Bounced is cleared: a replied or do-not-contact lead keeps its stop when the address changes", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-k1", cp.id, { stop: "replied" }); await lead(tx, "ri-k2", cp.id, { stop: "do_not_contact", dnc: true });
    await ld.setEmail(tx, { campaign_id: cp.id, lead_id: "ri-k1", email: "ri-k1-new@sample.test" });
    await ld.setEmail(tx, { campaign_id: cp.id, lead_id: "ri-k2", email: "ri-k2-new@sample.test" });
    assert.equal((await leadRow(tx, "ri-k1")).stop_state, "replied");
    assert.equal((await leadRow(tx, "ri-k2")).stop_state, "do_not_contact");
  }));
});

// ── 4. Check back on Follow-ups; the menu badge ──────────────────────────

const localDay = async (tx) => (await tx`select (now() at time zone settings_time_zone())::date::text as d`)[0].d;
const counts = async (tx) => ({
  menu: await td.runTodayAction(tx, "outreach.menu.counts", {}, { ownAddresses: [] }),
  today: await td.runTodayAction(tx, "outreach.today", {}, { ownAddresses: [] }),
});

describe("4. Follow-ups and the menu badge", () => {
  test("the menu badge equals Today's Email follow-ups due + Social messages due", () => inTx(async (tx) => {
    const { menu, today } = await counts(tx);
    assert.equal(menu.followups_due, today.tiles.email_followups_due + today.tiles.social_due.total);
  }));

  test("still equal with a Check back due and an overdue one added", () => inTx(async (tx) => {
    const before = await counts(tx);
    const cp = await camp(tx);
    const d = await localDay(tx);
    await lead(tx, "ri-cb1", cp.id, { stop: "replied", data: { reply_status: "not_now", check_back_on: d } });
    await lead(tx, "ri-cb2", cp.id, { stop: "replied", data: { reply_status: "not_now", check_back_on: "2026-01-02" } });
    await lead(tx, "ri-cb3", cp.id, { stop: "replied", data: { reply_status: "not_now", check_back_on: "2099-01-01" } });
    await lead(tx, "ri-cb4", cp.id, { stop: "do_not_contact", dnc: true, data: { reply_status: "not_now", check_back_on: d } }); // a later Do not contact wins
    const after = await counts(tx);
    assert.equal(after.menu.followups_due, after.today.tiles.email_followups_due + after.today.tiles.social_due.total);
    assert.equal(after.today.tiles.email_followups_due - before.today.tiles.email_followups_due, 2, "two Check backs are due");
    assert.equal(after.menu.followups_due - before.menu.followups_due, 2);
  }));

  test("Follow-ups shows a Check back row (Email tab), due or late, and the future one as later; counts include them", () => inTx(async (tx) => {
    const cp = await camp(tx);
    const d = await localDay(tx);
    await lead(tx, "ri-cf1", cp.id, { name: "Sample Check Back Co", stop: "replied", data: { reply_status: "not_now", check_back_on: d } });
    await lead(tx, "ri-cf2", cp.id, { name: "Sample Late Check Back", stop: "replied", data: { reply_status: "not_now", check_back_on: "2026-01-02" } });
    const r = await fu.runFollowupAction(tx, "followups.list", {}, {});
    const rows = r.rows.filter((x) => x.step_key === "check_back");
    const a = rows.find((x) => x.lead_id === "ri-cf1"), b = rows.find((x) => x.lead_id === "ri-cf2");
    assert.ok(a && b, "both rows are there");
    assert.equal(a.channel, "email"); assert.equal(a.step_label, "Check back"); assert.equal(a.bucket, "today"); assert.equal(a.due_date, d);
    assert.equal(b.bucket, "overdue");
    assert.equal(a.campaign_name, "Sample Plumbing Campaign");
    assert.equal(a.can_mark, false);
    assert.ok(r.counts.email >= 2);
  }));
});

// ── 5. polite no's on the SQL reply path ─────────────────────────────────

describe("5. a polite no on the reply path", () => {
  const ingestReply = async (tx, leadId, cid, text) => {
    await tx`insert into emails (id, campaign_id, lead_id, to_email, to_key, subject, body_text, step, framework, status, agentmail_thread_id, sent_at, created_at, updated_at)
             values (${"ri-pe-" + leadId}, ${cid}, ${leadId}, ${leadId + "@sample.test"}, ${leadId + "@sample.test"}, 'Sample', 'Sample body', 1, 'four-step', 'delivered', ${"th-" + leadId}, now(), now(), now())`;
    const deps = { newId: () => ctx.newId(), ownAddresses: [], baseUrl: "https://made-up.test" };
    return rp.ingest(tx, { eventType: "message.received", alert: false, message: { message_id: "msg-" + leadId, thread_id: "th-" + leadId, from: `Sample <${leadId}@sample.test>`, subject: "Re: Sample", text, inbox_id: "inbox-made-up" } }, deps);
  };
  test("'No thanks, we're all set.' marks the lead Do not contact, like an opt-out", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-pn1", cp.id);
    const r = await ingestReply(tx, "ri-pn1", cp.id, "No thanks, we're all set.");
    assert.equal(r.opt_out, true);
    assert.equal((await leadRow(tx, "ri-pn1")).do_not_contact, true);
    assert.equal((await list(tx, cp.id)).rows[0].status_label, "Do not contact");
  }));
  test("'No problem, call me Thursday' is a person's reply, not a decline", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-pn2", cp.id);
    const r = await ingestReply(tx, "ri-pn2", cp.id, "No problem, call me Thursday");
    assert.equal(r.opt_out, false);
    const row = await leadRow(tx, "ri-pn2");
    assert.equal(row.do_not_contact, false); assert.equal(row.stop_state, "replied");
    assert.equal((await list(tx, cp.id)).rows[0].status_label, "Replied");
  }));
});

// ── 6. Add lead: mapped rows and the preview (A1) ────────────────────────

describe("6. Add lead: rows and the preview", () => {
  const add = async (tx, cid, extra) => (await import("../../../netlify/functions/lib/sql/addlead.ts")).addLeads(tx, { campaign_id: cid, ...extra }, { newId: () => ctx.newId() });
  test("format rows adds already-mapped rows; dry_run checks everything and adds nothing", () => inTx(async (tx) => {
    const cp = await camp(tx);
    await lead(tx, "ri-dup", cp.id, { email: "dup@sample.test" });
    const rows = [{ name: "Sample New One", email: "new1@sample.test" }, { name: "Sample Dup", email: "dup@sample.test" }, { name: "", email: "x@sample.test" }, { name: "Sample Two", phone: "555-010-0199" }];
    const before = (await tx`select count(*)::int n from leads where campaign_id = ${cp.id}`)[0].n;
    const dry = await add(tx, cp.id, { format: "rows", rows, dry_run: true });
    assert.equal(dry.dry_run, true);
    assert.equal(dry.added.length, 2); assert.equal(dry.duplicates.length, 1); assert.equal(dry.refused.length, 1);
    assert.equal(dry.duplicates[0].match.on, "email");
    assert.equal((await tx`select count(*)::int n from leads where campaign_id = ${cp.id}`)[0].n, before, "the preview added nothing");
    const real = await add(tx, cp.id, { format: "rows", rows });
    assert.equal(real.added.length, 2);
    assert.equal((await tx`select count(*)::int n from leads where campaign_id = ${cp.id}`)[0].n, before + 2);
    await assert.rejects(add(tx, cp.id, { format: "rows", rows: [] }), (e) => e.status === 400);
  }));
});

describe("Website not checked (13 Dec, item 39)", () => {
  test("a website with no check or a failed one; not a checked lead, not a lead without a website", () => inTx(async (tx) => {
    const { id: cid } = await camp(tx);
    await lead(tx, "wc-no", cid, { website: "https://wc-no.test", gap: 30 });
    await lead(tx, "wc-ok", cid, { website: "https://wc-ok.test", site_check: { checked_at: "2026-12-01T00:00:00Z" } });
    await lead(tx, "wc-none", cid);
    await lead(tx, "wc-fail", cid, { website: "https://wc-fail.test", site_check: { checked_at: "2026-12-01T00:00:00Z", error: "website did not load" }, gap: 40 });
    const only = await list(tx, cid, { site_unchecked: true });
    assert.deepEqual(ids(only), ["wc-fail", "wc-no"]);
    assert.equal(only.total, 2, "counted in the database, so paging stays right");
    const all = await list(tx, cid);
    assert.deepEqual(Object.fromEntries(all.rows.map((r) => [r.id, r.site_unchecked])), { "wc-no": true, "wc-ok": false, "wc-none": false, "wc-fail": true });
    const other = await camp(tx, "Sample Other Campaign");
    assert.deepEqual(ids(await list(tx, other.id, { site_unchecked: true })), []);
  }));
});

describe("Stopped leads (13 Dec, items 33b and 33e)", () => {
  test("one line in date order for a stopped lead; the separate fields stay; a lead that is not stopped has none", () => inTx(async (tx) => {
    const { id: cid } = await camp(tx);
    await lead(tx, "st-dnc", cid, { stop: "do_not_contact", dnc: true });
    await tx`update leads set do_not_contact_at = '2026-12-12T15:00:00Z', stopped_at = '2026-12-12T15:00:00Z' where id = 'st-dnc'`;
    await tx`insert into touches (id, lead_id, campaign_id, channel, kind, sent_at, body, source) values ('st-t1', 'st-dnc', ${cid}, 'facebook', 'first', '2026-12-10T15:00:00Z', 'Made-up.', 'manual')`;
    await lead(tx, "st-open", cid);
    const rows = Object.fromEntries((await list(tx, cid, { status: "do_not_contact" })).rows.map((r) => [r.id, r]));
    assert.equal(rows["st-dnc"].stop_line, "Facebook sent 10 Dec · Do not contact 12 Dec");
    assert.equal(rows["st-dnc"].status_label, "Do not contact");
    assert.equal((await list(tx, cid)).rows.find((r) => r.id === "st-open").stop_line, null);
  }));

  test("where they said no: the channel and a note are kept and shown; an unknown channel is refused; the block is unchanged", () => inTx(async (tx) => {
    const { id: cid } = await camp(tx);
    await lead(tx, "st-a", cid, { email: "same-st@sample.test" });
    await lead(tx, "st-b", cid, { email: "same-st@sample.test" });
    await assert.rejects(setStatus(tx, "st-a", "do_not_contact", { stop_channel: "fax" }), (e) => e.status === 400);
    const r = await setStatus(tx, "st-a", "do_not_contact", { stop_channel: "facebook", stop_note: "  Made-up: asked on their page.  " });
    assert.equal(r.do_not_contact, true);
    const rows = await tx`select id, stop_state, data->>'stop_channel' c, data->>'stop_note' nt from leads where id in ('st-a', 'st-b') order by id`;
    assert.deepEqual(rows.map((x) => [x.stop_state, x.c, x.nt]), [["do_not_contact", "facebook", "Made-up: asked on their page."], ["do_not_contact", "facebook", "Made-up: asked on their page."]]);
    const row = (await list(tx, cid, { status: "do_not_contact" })).rows.find((x) => x.id === "st-a");
    assert.equal(row.stop_channel, "facebook");
    assert.equal(row.stop_note, "Made-up: asked on their page.");
    assert.match(row.stop_date, /^\d{4}-\d{2}-\d{2}/);
    await setStatus(tx, "st-a", "interested");
    assert.equal((await tx`select data->>'stop_channel' c from leads where id = 'st-a'`)[0].c, null);
  }));
});
