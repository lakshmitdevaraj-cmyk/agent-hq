// P3 run K (brief A): the plain helpers behind Country profiles, Blackout dates and the Links library. No browser, no network. All data is made up.
import test from "node:test";
import assert from "node:assert/strict";

const cp = await import("../../../src/lib/countryProfile.ts");

const base = {
  code: "US", name: "United States", default_time_zone: "America/Chicago", time_zones: { TX: "America/Chicago", CA: "America/Los_Angeles" },
  send_window_start: "08:00", send_window_end: "10:00", working_days: [1, 2, 3, 4, 5], spelling: "en-US",
  footer_signoff: "Thanks", footer_signature: "Sample Team", opt_out_line: "Reply STOP to opt out.", postal_address_required: true,
};

test("plainRange: one day, a range, and a range with no end", () => {
  assert.equal(cp.plainRange("2026-12-24", "2026-12-24"), "24 Dec 2026");
  assert.equal(cp.plainRange("2026-12-24", null), "24 Dec 2026");
  assert.equal(cp.plainRange("2026-12-24", "2027-01-01"), "24 Dec 2026 – 1 Jan 2027");
  assert.equal(cp.plainRange("nonsense", "2027-01-01"), "");
});

test("diffProfile: nothing changed is no call, one field is one field", () => {
  assert.deepEqual(cp.diffProfile(base, { ...base }), {});
  assert.deepEqual(cp.diffProfile(base, { ...base, spelling: "en-GB" }), { spelling: "en-GB" });
  assert.deepEqual(cp.diffProfile(base, { ...base, postal_address_required: false }), { postal_address_required: false });
});

test("diffProfile: a state table change sends the whole table; working days go in sorted; same days in another order is no change", () => {
  const tz = { ...base.time_zones, NY: "America/New_York" };
  assert.deepEqual(cp.diffProfile(base, { ...base, time_zones: tz }), { time_zones: tz });
  assert.deepEqual(cp.diffProfile(base, { ...base, working_days: [5, 1, 3, 2, 4, 6] }), { working_days: [1, 2, 3, 4, 5, 6] });
  assert.deepEqual(cp.diffProfile(base, { ...base, working_days: [5, 4, 3, 2, 1] }), {});
  assert.deepEqual(cp.diffProfile(base, { ...base, time_zones: { CA: "America/Los_Angeles", TX: "America/Chicago" } }), {}, "same pairs in another order");
});

test("diffProfile: text is trimmed before it is compared", () => {
  assert.deepEqual(cp.diffProfile(base, { ...base, footer_signoff: "  Thanks " }), {});
  assert.deepEqual(cp.diffProfile(base, { ...base, footer_signoff: " Best " }), { footer_signoff: "Best" });
});

test("windowProblem: must end after it starts", () => {
  assert.equal(cp.windowProblem("08:00", "10:00"), null);
  assert.equal(cp.windowProblem("10:00", "10:00"), "The send window must end after it starts.");
  assert.equal(cp.windowProblem("11:00", "10:00"), "The send window must end after it starts.");
  assert.equal(cp.windowProblem("", "10:00"), "Pick a start and an end time for the send window.");
});

test("toggleDay: adds and removes, always sorted", () => {
  assert.deepEqual(cp.toggleDay([1, 2, 3], 6), [1, 2, 3, 6]);
  assert.deepEqual(cp.toggleDay([1, 2, 3, 6], 2), [1, 3, 6]);
  assert.deepEqual(cp.toggleDay([5, 1], 3), [1, 3, 5]);
  assert.deepEqual(cp.WEEKDAYS.map((d) => d.label), ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  assert.deepEqual(cp.WEEKDAYS.map((d) => d.value), [1, 2, 3, 4, 5, 6, 7]);
});

test("state rows: to and from the table, upper-case codes, no blanks, no repeats", () => {
  assert.deepEqual(cp.zoneRows({ TX: "America/Chicago", CA: "America/Los_Angeles" }), [{ state: "CA", zone: "America/Los_Angeles" }, { state: "TX", zone: "America/Chicago" }]);
  assert.deepEqual(cp.rowsToZones([{ state: " tx ", zone: " America/Chicago " }]), { zones: { TX: "America/Chicago" }, problem: null });
  assert.match(cp.rowsToZones([{ state: "", zone: "America/Chicago" }]).problem, /state/i);
  assert.match(cp.rowsToZones([{ state: "TX", zone: "" }]).problem, /time zone/i);
  assert.match(cp.rowsToZones([{ state: "TX", zone: "a" }, { state: "tx", zone: "b" }]).problem, /twice/i);
});

test("footerPreview: sign-off, signature, then the opt-out line", () => {
  assert.equal(cp.footerPreview("Thanks", "Sample Team", "Reply STOP to opt out."), "Thanks, Sample Team. Reply STOP to opt out.");
  assert.equal(cp.footerPreview("", "", "Reply STOP."), "Reply STOP.");
  assert.equal(cp.footerPreview("Thanks", "", ""), "Thanks");
});

test("blackoutProblem: a start is needed and the end cannot be before it", () => {
  assert.equal(cp.blackoutProblem("2026-12-24", ""), null);
  assert.equal(cp.blackoutProblem("2026-12-24", "2027-01-01"), null);
  assert.equal(cp.blackoutProblem("", ""), "Pick the first day.");
  assert.equal(cp.blackoutProblem("2026-12-24", "2026-12-20"), "The last day can't be before the first day.");
});

test("blackoutRequest: leaves out an empty end, an empty note and no country means every country", () => {
  assert.deepEqual(cp.blackoutRequest({ starts_on: "2026-12-24", ends_on: "", note: " " }, null), { starts_on: "2026-12-24" });
  assert.deepEqual(cp.blackoutRequest({ starts_on: "2026-12-24", ends_on: "2027-01-01", note: " Holiday break " }, "US"), { code: "US", starts_on: "2026-12-24", ends_on: "2027-01-01", note: "Holiday break" });
});

test("sharedBlackouts: only the rows for every country, soonest first", () => {
  const rows = [{ id: "2", country: null, starts_on: "2027-01-05", ends_on: "2027-01-05", note: "" }, { id: "3", country: "US", starts_on: "2026-12-01", ends_on: "2026-12-01", note: "" }, { id: "1", country: null, starts_on: "2026-12-24", ends_on: "2027-01-01", note: "x" }];
  assert.deepEqual(cp.sharedBlackouts(rows).map((r) => r.id), ["1", "2"]);
  assert.deepEqual(cp.ownBlackouts(rows).map((r) => r.id), ["3"]);
});

test("links: the https rule, the kinds the server allows, and the request", () => {
  assert.deepEqual(cp.LINK_KINDS.map((k) => k.value), ["site", "booking", "demo", "video", "doc", "other"]);
  assert.equal(cp.linkProblem({ name: "Book a call", url: "https://madeup.test/book" }), null);
  assert.match(cp.linkProblem({ name: "", url: "https://madeup.test" }), /name/i);
  assert.match(cp.linkProblem({ name: "x", url: "http://madeup.test" }), /https:\/\//);
  assert.match(cp.linkProblem({ name: "x", url: "javascript:alert(1)" }), /https:\/\//);
  assert.match(cp.linkProblem({ name: "x", url: "https://" }), /https:\/\//);
  assert.deepEqual(
    cp.linkRequest({ name: " Book a call ", url: " https://madeup.test/book ", type: "booking", utm_source: " alcance ", utm_medium: "", utm_campaign: "" }),
    { name: "Book a call", url: "https://madeup.test/book", type: "booking", utm: { source: "alcance" } },
  );
  assert.deepEqual(cp.linkRequest({ name: "A", url: "https://madeup.test", type: "other", utm_source: "", utm_medium: "", utm_campaign: "" }).utm, {}, "an empty set of tags is sent so old tags are cleared");
  assert.equal(cp.tagsText({ source: "alcance", medium: "email" }), "source alcance, medium email");
  assert.equal(cp.tagsText({}), "none");
});
