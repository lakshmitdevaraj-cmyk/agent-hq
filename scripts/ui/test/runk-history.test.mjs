// P3 run K (brief A): the History page's plain helpers. No browser, no network. All data is made up.
import test from "node:test";
import assert from "node:assert/strict";

const h = await import("../../../src/lib/history.ts");

test("Type choices: All, then the categories", () => {
  assert.deepEqual(h.TYPE_OPTIONS.map((t) => t.label), ["All", "Outreach", "Email", "Research", "Content", "Decision", "Task", "Error", "System"]);
  assert.equal(h.TYPE_OPTIONS[0].value, "");
  assert.equal(h.TYPE_OPTIONS[1].value, "outreach");
});

test("historyRequest: empty values are left out", () => {
  assert.deepEqual(h.historyRequest(h.EMPTY_FILTERS, null, 50), { limit: 50 });
  assert.deepEqual(h.historyRequest({ category: "email", campaign_id: "c1", search: "  gutters ", from: "2026-11-01", to: "2026-11-30" }, "2026-11-20T10:00:00.000Z", 50),
    { limit: 50, category: "email", campaign_id: "c1", search: "gutters", from: "2026-11-01", to: "2026-11-30", before: "2026-11-20T10:00:00.000Z" });
  assert.deepEqual(h.historyRequest({ ...h.EMPTY_FILTERS, search: "   " }, null, 25), { limit: 25 });
});

test("date presets are worked out from a given today", () => {
  assert.deepEqual(h.presetRange("7d", "2026-12-05"), { from: "2026-11-29", to: "2026-12-05" });
  assert.deepEqual(h.presetRange("30d", "2026-12-05"), { from: "2026-11-06", to: "2026-12-05" });
  assert.deepEqual(h.presetRange("all", "2026-12-05"), { from: "", to: "" });
  assert.deepEqual(h.presetRange("7d", "2026-01-03"), { from: "2025-12-28", to: "2026-01-03" }, "across a year end");
  assert.deepEqual(h.presetRange("30d", "2024-03-10"), { from: "2024-02-10", to: "2024-03-10" }, "a leap year");
});

test("oldest: the oldest created_at shown", () => {
  assert.equal(h.oldest([]), null);
  assert.equal(h.oldest([{ created_at: "2026-12-04T10:00:00.000Z" }, { created_at: "2026-12-01T09:00:00.000Z" }, { created_at: "2026-12-03T00:00:00.000Z" }]), "2026-12-01T09:00:00.000Z");
});

test("emptyText: an empty log and a filter with no match read differently", () => {
  assert.equal(h.emptyText(h.EMPTY_FILTERS), "Nothing in the History yet.");
  assert.equal(h.emptyText({ ...h.EMPTY_FILTERS, category: "error" }), "Nothing matches these filters.");
  assert.equal(h.emptyText({ ...h.EMPTY_FILTERS, search: " x " }), "Nothing matches these filters.");
  assert.equal(h.emptyText({ ...h.EMPTY_FILTERS, search: "  " }), "Nothing in the History yet.");
});

test("cleanupLine: never run, nothing removed, plural and singular", () => {
  assert.equal(h.cleanupLine(null), "No cleanup has run yet. It runs once a day after the site is live.");
  assert.equal(h.cleanupLine({ at: "2026-12-04T03:00:00.000Z", removed: { webhook_events: 12, activity_webhook_received: 0, activity_system: 3 }, total: 15 }),
    "Last cleanup: 4 Dec 2026, removed 12 webhook events and 3 old system entries");
  assert.equal(h.cleanupLine({ at: "2026-12-04T03:00:00.000Z", removed: { webhook_events: 0, activity_webhook_received: 0, activity_system: 0 }, total: 0 }),
    "Last cleanup: 4 Dec 2026, nothing to remove");
  assert.equal(h.cleanupLine({ at: "2026-12-04T03:00:00.000Z", removed: { webhook_events: 1, activity_webhook_received: 0, activity_system: 1 }, total: 2 }),
    "Last cleanup: 4 Dec 2026, removed 1 webhook event and 1 old system entry");
  assert.equal(h.cleanupLine({ at: "2026-12-04T03:00:00.000Z", removed: { webhook_events: 5, activity_webhook_received: 2, activity_system: 1 }, total: 8 }),
    "Last cleanup: 4 Dec 2026, removed 5 webhook events, 2 old webhook entries and 1 old system entry");
  assert.equal(h.cleanupLine({ at: "2026-12-04T03:00:00.000Z", removed: { activity_system: 7 }, total: 7 }), "Last cleanup: 4 Dec 2026, removed 7 old system entries");
  assert.equal(h.cleanupLine({ at: "garbage", removed: {}, total: 0 }), "Last cleanup: nothing to remove");
});
