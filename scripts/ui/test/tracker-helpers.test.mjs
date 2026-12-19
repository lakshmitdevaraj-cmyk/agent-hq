// P3 run I: the Lead tracker's plain helpers (src/lib/tracker.ts): the filters sent to the database, the range text,
// what is remembered, the status colours, and the CSV. No browser, no network. All data is made up.
import test from "node:test";
import assert from "node:assert/strict";

const t = await import("../../../src/lib/tracker.ts");
const nav = await import("../../../src/lib/nav.ts");

test("defaults: All good leads, any social, all campaigns, newest gap first, 50 per page, page 1", () => {
  const f = t.DEFAULT_FILTERS;
  assert.equal(f.status, "all_good"); assert.equal(f.social, "all"); assert.equal(f.campaign_id, ""); assert.equal(f.q, "");
  assert.equal(f.sort, "gap"); assert.equal(f.dir, "desc"); assert.equal(f.limit, 50); assert.equal(f.page, 1);
  assert.deepEqual(f.has, []); assert.equal(f.show_test, false);
});

test("the Status and Social choices are the agreed ones, in order", () => {
  assert.deepEqual(t.STATUS_OPTIONS.map((o) => o.label), ["All good leads", "Not emailed yet", "Emailed, no reply", "All 4 emails sent, no reply", "Finished: no reply", "Interested", "Not now", "Replied", "Bounced", "Do not contact", "No email address", "Not a fit"]);
  assert.deepEqual(t.STATUS_OPTIONS.map((o) => o.value), ["all_good", "not_emailed", "emailed_no_reply", "all_4_no_reply", "finished", "interested", "not_now", "replied", "bounced", "do_not_contact", "no_email", "not_a_fit"]);
  assert.deepEqual(t.SOCIAL_OPTIONS.map((o) => o.label), ["All", "Message sent", "Has a page, not messaged yet", "No social page"]);
  assert.deepEqual(t.HAS_OPTIONS.map((o) => o.label), ["LinkedIn", "Facebook", "Instagram", "WhatsApp", "Contact form", "Email", "Phone"]);
  assert.deepEqual(t.LAST_CONTACT_OPTIONS.map((o) => o.value), [3, 7, 14, 30]);
});

test("toRequest: page 3 of 25 asks for offset 50; empty filters are left out", () => {
  const r = t.toRequest({ ...t.DEFAULT_FILTERS, limit: 25, page: 3 });
  assert.equal(r.offset, 50); assert.equal(r.limit, 25); assert.equal(r.status, "all_good");
  for (const k of ["q", "campaign_id", "has", "niche", "high_gap", "last_contact_days", "facebook", "fb_checked", "lead_gen", "show_test"]) assert.ok(!(k in r), `${k} is not sent when empty`);
  const g = t.toRequest({ ...t.DEFAULT_FILTERS, q: "  sample  ", campaign_id: "c1", social: "sent", has: ["facebook", "phone"], niche: "Roofer", high_gap: true, last_contact_days: 14, facebook: "real", lead_gen: true, show_test: true, sort: "name", dir: "asc" });
  assert.deepEqual(g, { status: "all_good", social: "sent", q: "sample", campaign_id: "c1", has: ["facebook", "phone"], niche: "Roofer", high_gap: true, last_contact_days: 14, facebook: "real", lead_gen: true, show_test: true, sort: "name", dir: "asc", limit: 50, offset: 0 });
});

test("the range text: Showing 51–100 of N, the last short page, and nothing", () => {
  assert.equal(t.rangeText(50, 50, 637), "Showing 51–100 of 637");
  assert.equal(t.rangeText(600, 37, 637), "Showing 601–637 of 637");
  assert.equal(t.rangeText(0, 1, 1), "Showing 1–1 of 1");
  assert.equal(t.rangeText(0, 0, 0), "No leads match");
  assert.equal(t.pageCount(637, 50), 13); assert.equal(t.pageCount(0, 50), 1); assert.equal(t.pageCount(100, 50), 2);
});

test("pageWindow: numbered pages with gaps for the long list", () => {
  assert.deepEqual(t.pageWindow(1, 3), [1, 2, 3]);
  assert.deepEqual(t.pageWindow(1, 13), [1, 2, 3, "…", 13]);
  assert.deepEqual(t.pageWindow(7, 13), [1, "…", 6, 7, 8, "…", 13]);
  assert.deepEqual(t.pageWindow(13, 13), [1, "…", 11, 12, 13]);
});

test("moreCount: how many of the More filters are on (shown on the button)", () => {
  assert.equal(t.moreCount(t.DEFAULT_FILTERS), 0);
  assert.equal(t.moreCount({ ...t.DEFAULT_FILTERS, has: ["facebook"], high_gap: true, show_test: true, niche: "Roofer" }), 4);
  assert.equal(t.moreCount({ ...t.DEFAULT_FILTERS, status: "bounced", q: "x", campaign_id: "c" }), 0, "top row filters are not counted");
});

test("changing a filter goes back to page 1; changing the page does not", () => {
  const f = { ...t.DEFAULT_FILTERS, page: 4 };
  assert.equal(t.withFilter(f, { status: "bounced" }).page, 1);
  assert.equal(t.withFilter(f, { limit: 25 }).page, 1);
  assert.equal(t.withFilter(f, { page: 5 }).page, 5);
});

test("remembered: saved and loaded again; a broken or foreign value falls back to the defaults", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  t.saveFilters(storage, { ...t.DEFAULT_FILTERS, status: "bounced", page: 3, limit: 25, has: ["phone"] });
  const back = t.loadFilters(storage);
  assert.equal(back.status, "bounced"); assert.equal(back.page, 3); assert.equal(back.limit, 25); assert.deepEqual(back.has, ["phone"]);
  store.set("alcance:leads:filters", "{not json");
  assert.deepEqual(t.loadFilters(storage), t.DEFAULT_FILTERS);
  store.set("alcance:leads:filters", JSON.stringify({ status: "nonsense", limit: 7, page: -2, sort: "owner", has: "x" }));
  const bad = t.loadFilters(storage);
  assert.equal(bad.status, "all_good"); assert.equal(bad.limit, 50); assert.equal(bad.page, 1); assert.equal(bad.sort, "gap"); assert.deepEqual(bad.has, []);
  assert.deepEqual(t.loadFilters(null), t.DEFAULT_FILTERS);
});

test("status colours follow the app's rule: green good news, amber needs a look, red blocked", () => {
  assert.equal(t.statusTone("interested"), "ok");
  assert.equal(t.statusTone("replied"), "ok");
  assert.equal(t.statusTone("not_now"), "warn");
  assert.equal(t.statusTone("emailed_1"), "info");
  assert.equal(t.statusTone("emailed_4"), "info");
  assert.equal(t.statusTone("bounced"), "bad");
  assert.equal(t.statusTone("do_not_contact"), "bad");
  assert.equal(t.statusTone("no_email"), "warn");
  assert.equal(t.statusTone("not_emailed"), "muted");
});

test("the export: leads-<date>.csv, the 7 columns plus contact details, formulas made harmless, BOM for Excel", () => {
  assert.equal(t.csvName(new Date("2026-12-04T10:00:00Z")), "leads-2026-12-04.csv");
  const csv = t.trackerCsv([
    { id: "a", name: "=Sample Plumbing", owner_name: "Sam Sample", campaign_name: "Sample Campaign", status_label: "Email 2 sent", social_label: "Facebook sent", email: "a@sample.test", phone: "555-0100", website: "https://sample.test", gap_score: 72, links: { facebook: "https://facebook.test/a" }, reply_status: null, check_back_on: null },
    { id: "b", name: 'Say "hi", Co', owner_name: null, campaign_name: null, status_label: "Not now", social_label: "No social page", email: null, phone: null, website: null, gap_score: null, links: {}, reply_status: "not_now", check_back_on: "2027-03-04" },
  ]);
  assert.ok(csv.startsWith("﻿"));
  const lines = csv.slice(1).split("\r\n");
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^"Business","Owner","Campaign","Status","Social","Gap"/);
  assert.match(lines[1], /"'=Sample Plumbing"/);
  assert.match(lines[2], /"Say ""hi"", Co"/);
  assert.match(lines[2], /"2027-03-04"/);
});

test("the address is /leads; /prospects (and a search hit) still work by redirect", () => {
  assert.deepEqual(nav.MENU.map((m) => m.label), ["Today", "Outreach", "Lead tracker", "Follow-ups", "Inbox", "Analytics", "Settings"]);
  assert.equal(nav.MENU.find((m) => m.label === "Lead tracker").to, "/leads");
  assert.equal(nav.redirectFor("/prospects"), "/leads");
  assert.equal(nav.searchPath({ kind: "lead", id: "x y" }), "/leads?lead=x%20y");
  assert.equal(nav.searchPath({ kind: "campaign", id: "c1" }), "/outreach/c1");
  assert.equal(nav.redirectFor("/leads"), null);
});

test("checkBackDefault: three months on, like the server", () => {
  assert.equal(t.checkBackDefault(new Date("2026-12-04T12:00:00Z")), "2027-03-04");
  assert.equal(t.checkBackDefault(new Date("2026-11-30T12:00:00Z")), "2027-02-28");
});
