// P3 run I fixes: the plain helpers for the Follow-ups headings, the Facebook filter choice and the plain date. Made-up data.
import test from "node:test";
import assert from "node:assert/strict";
const f = await import("../../../src/lib/followups.ts");
const t = await import("../../../src/lib/tracker.ts");
const u = await import("../../../src/lib/ui.ts");

test("1. Follow-ups tabs say how many are due, with no 'this week'", () => {
  assert.equal(f.tabLabel("email", 91), "Email (91 due)");
  assert.equal(f.tabLabel("social", 14), "Social media (14 due)");
  assert.equal(f.tabLabel("email", 0), "Email (0 due)");
  assert.ok(!/week|today/i.test(f.tabLabel("email", 5)));
});
test("1. The two buttons: Due now, and Coming up in the next 7 days", () => {
  assert.equal(f.dueNowLabel(91), "Due now (91)");
  assert.equal(f.comingUpLabel(0), "Coming up, next 7 days (0)");
  assert.equal(f.comingUpLabel(12), "Coming up, next 7 days (12)");
});
test("1. The late line shows only when some rows are late", () => {
  assert.equal(f.lateLine(0), "");
  assert.equal(f.lateLine(1), "1 of these is late");
  assert.equal(f.lateLine(7), "7 of these are late");
});
test("1. Due and late counts come from the rows: due = today or late, coming up = next 7 days", () => {
  const rows = [
    { channel: "email", bucket: "overdue" }, { channel: "email", bucket: "today" }, { channel: "email", bucket: "week" },
    { channel: "facebook", bucket: "today" }, { channel: "instagram", bucket: "overdue" }, { channel: "linkedin", bucket: "later" },
    { channel: "email", bucket: "stopped" }, { channel: "facebook", bucket: "waiting" },
  ];
  assert.deepEqual(f.countRows(rows, "email"), { due: 2, late: 1, coming: 1 });
  assert.deepEqual(f.countRows(rows, "social"), { due: 2, late: 1, coming: 0 });
});

test("3. Facebook is a choice: Any, Has a page not checked yet, Real page, Page gone, Not a fit", () => {
  assert.deepEqual(t.FACEBOOK_OPTIONS.map((o) => o.label), ["Any", "Has a page, not checked yet", "Real page", "Page gone", "Not a fit"]);
  assert.deepEqual(t.FACEBOOK_OPTIONS.map((o) => o.value), ["any", "unchecked", "real", "gone", "not_fit"]);
  assert.equal(t.DEFAULT_FILTERS.facebook, "any");
});
test("3. The choice is sent only when it is not Any, and counts as one More filter", () => {
  assert.ok(!("facebook" in t.toRequest(t.DEFAULT_FILTERS)));
  assert.ok(!("fb_checked" in t.toRequest(t.DEFAULT_FILTERS)));
  for (const v of ["unchecked", "real", "gone", "not_fit"]) {
    const f2 = { ...t.DEFAULT_FILTERS, facebook: v };
    assert.equal(t.toRequest(f2).facebook, v);
    assert.equal(t.moreCount(f2), 1);
  }
  assert.equal(t.moreCount(t.DEFAULT_FILTERS), 0);
});
test("3. The remembered choice is kept; a stored old tick box or a bad value goes back to Any", () => {
  const mem = new Map(); const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  t.saveFilters(store, { ...t.DEFAULT_FILTERS, facebook: "gone" });
  assert.equal(t.loadFilters(store).facebook, "gone");
  mem.set("alcance:leads:filters", JSON.stringify({ fb_checked: true }));
  assert.equal(t.loadFilters(store).facebook, "any");
  mem.set("alcance:leads:filters", JSON.stringify({ facebook: "maybe" }));
  assert.equal(t.loadFilters(store).facebook, "any");
});

test("4. Dates in plain words: 2027-03-04 is 4 Mar 2027", () => {
  assert.equal(u.plainDate("2027-03-04"), "4 Mar 2027");
  assert.equal(u.plainDate("2026-12-25"), "25 Dec 2026");
  assert.equal(u.plainDate("2027-01-01"), "1 Jan 2027");
  assert.equal(u.plainDate("2027-09-09"), "9 Sep 2027");
  assert.equal(u.plainDate("2027-03-04T23:30:00.000Z"), "4 Mar 2027");
});
test("4. A missing or odd date gives nothing to show", () => {
  for (const v of [null, undefined, "", "soon", "2027-13-40"]) assert.equal(u.plainDate(v), "");
});
