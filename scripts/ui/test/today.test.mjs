// P3 run H: the screen logic for Today, the Outreach list and the campaign tabs (plain helpers in src/lib/today.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { badgeFor, approvalPath, isQuiet, outreachParams, OUTREACH_FILTERS, OUTREACH_SORTS, searchRows, planGroups } from "../../../src/lib/today.ts";

test("the menu badges: follow-ups and Inbox show a number, nothing shows for zero or while loading", () => {
  const c = { followups_due: 4, replies_waiting: 2, approvals_pending: 1 };
  assert.equal(badgeFor("/followups", c), 4);
  assert.equal(badgeFor("/inbox", c), 2);
  assert.equal(badgeFor("/", c), 1, "Today shows the approvals waiting");
  assert.equal(badgeFor("/outreach", c), null);
  assert.equal(badgeFor("/followups", { ...c, followups_due: 0 }), null);
  assert.equal(badgeFor("/followups", null), null);
});

test("the approve link only ever points at /approve/<one safe id>", () => {
  assert.equal(approvalPath("AbC_123-xyz"), "/approve/AbC_123-xyz");
  for (const bad of ["", "../admin", "a/b", "a b", "x?y=1", "https://evil.test/x", "a#b"]) assert.equal(approvalPath(bad), null, bad);
});

test("Outreach filters and sorts: the five filters, Archived last, and only the set ones are sent", () => {
  assert.deepEqual(OUTREACH_FILTERS.map((f) => f.id), ["", "active", "has_replies", "followups_due", "archived"]);
  assert.deepEqual(OUTREACH_SORTS.map((s) => s.id), ["newest", "name", "replies"]);
  assert.deepEqual(outreachParams({ q: "  ", filter: "", sort: "newest" }), { sort: "newest" });
  assert.deepEqual(outreachParams({ q: " roof ", filter: "archived", sort: "name" }), { q: "roof", filter: "archived", sort: "name" });
  assert.deepEqual(outreachParams({ q: "", filter: "nonsense", sort: "weird" }), { sort: "newest" }, "an unknown value is dropped, not sent");
});

test("search inside a tab: every word must appear, in any of the picked fields, any case", () => {
  const rows = [{ n: "Sample Plumbing Co", e: "info@sample.test", c: "Pearland" }, { n: "Sample Roofing", e: null, c: "Austin" }];
  const pick = (r) => [r.n, r.e, r.c];
  assert.equal(searchRows(rows, "", pick).length, 2, "empty search keeps everything");
  assert.deepEqual(searchRows(rows, "plumb pearland", pick).map((r) => r.n), ["Sample Plumbing Co"]);
  assert.deepEqual(searchRows(rows, "SAMPLE.TEST", pick).map((r) => r.n), ["Sample Plumbing Co"]);
  assert.equal(searchRows(rows, "plumb austin", pick).length, 0, "all words, not any");
  assert.equal(searchRows(rows, "  ", pick).length, 2);
});

test("the send plan groups: counts come from the answer, and a long list says how many more", () => {
  const g = planGroups({ ready: [{}, {}], ready_count: 2, not_ready: [{}], not_ready_count: 120, blocked: [], blocked_count: 0 });
  assert.deepEqual(g.map((x) => [x.id, x.count, x.more]), [["ready", 2, 0], ["not_ready", 120, 119], ["blocked", 0, 0]]);
  assert.deepEqual(g.map((x) => x.tone), ["ok", "warn", "bad"], "green ready, amber needs a look, red blocked");
});

test("Today is quiet only when nothing at all is waiting", () => {
  const t = { replies: { waiting: 0 }, followups: { email_due: 0, social_due: 0, overdue: 0 }, plan: { ready_count: 0, not_ready_count: 0, blocked_count: 0 }, social: { by_channel: { facebook: { drafts: 0, ready: 0 }, instagram: { drafts: 0, ready: 0 }, linkedin: { drafts: 0, ready: 0 } } }, approvals: [], alerts: [] };
  assert.equal(isQuiet(t), true);
  assert.equal(isQuiet({ ...t, replies: { waiting: 1 } }), false);
  assert.equal(isQuiet({ ...t, alerts: [{}] }), false);
  assert.equal(isQuiet({ ...t, approvals: [{}] }), false);
  assert.equal(isQuiet({ ...t, social: { by_channel: { ...t.social.by_channel, linkedin: { drafts: 1, ready: 0 } } } }), false);
});
