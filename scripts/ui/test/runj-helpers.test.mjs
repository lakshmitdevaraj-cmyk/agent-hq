// P3 run J: the Inbox's and Analytics' plain helpers (src/lib/inbox.ts, src/lib/analytics.ts), and the Lead tracker's check-back
// date. No browser, no network. All data is made up.
import test from "node:test";
import assert from "node:assert/strict";

const ib = await import("../../../src/lib/inbox.ts");
const an = await import("../../../src/lib/analytics.ts");
const ui = await import("../../../src/lib/ui.ts");

test("Inbox: the Reply status choices are the agreed ones, in order, and the default is All", () => {
  assert.deepEqual(ib.STATUS_TABS.map((t) => t.label), ["All", "Not sorted yet", "Interested", "Not now", "Do not contact"]);
  assert.deepEqual(ib.STATUS_TABS.map((t) => t.value), ["all", "not_sorted", "interested", "not_now", "do_not_contact"]);
  assert.deepEqual(ib.DATE_OPTIONS.map((d) => d.label), ["All time", "Last 7 days", "Last 30 days"]);
  assert.equal(ib.DEFAULT_FILTERS.status, "all");
});

test("Inbox: the request leaves out what is not chosen and trims the search", () => {
  assert.deepEqual(ib.toRequest(ib.DEFAULT_FILTERS), {});
  assert.deepEqual(ib.toRequest({ ...ib.DEFAULT_FILTERS, status: "not_sorted", campaign_id: "c1", days: 7, search: "  gutters " }), { status: "not_sorted", campaign_id: "c1", days: 7, search: "gutters" });
  assert.deepEqual(ib.toRequest({ ...ib.DEFAULT_FILTERS }, { system: true }), { system: true });
});

test("Inbox: a link goes into the text where the cursor is, with a space only where one is needed", () => {
  const url = "https://madeup.test/book?utm_source=alcance";
  assert.deepEqual(ib.insertAt("", 0, url), { text: url, caret: url.length });
  assert.deepEqual(ib.insertAt("Thanks, here is the link:", 25, url), { text: `Thanks, here is the link: ${url}`, caret: 25 + 1 + url.length });
  assert.deepEqual(ib.insertAt("Hi ", 3, url), { text: `Hi ${url}`, caret: 3 + url.length });
  assert.equal(ib.insertAt("Hi there", 2, url).text, `Hi ${url} there`);
  assert.equal(ib.insertAt("Line one\n", 9, url).text, `Line one\n${url}`, "a new line counts as a space");
  assert.equal(ib.insertAt("abc", 99, url).text, `abc ${url}`, "a cursor past the end goes to the end");
  assert.equal(ib.insertAt("abc", -4, url).text, `${url} abc`, "a cursor before the start goes to the start");
});

test("Inbox: the confirm shows to, subject, inbox and the text with the footer; a missing postal address is warned about", () => {
  const pv = { to: "owner@madeup.test", subject: "Re: plumbing", text: "Thanks!\n\n--\nMade Up Sender\n1 Made Up Street", inbox_id: "inbox-a@madeup.test", postal_address_set: true };
  const t = ib.confirmText(pv);
  for (const part of ["same thread", "To: owner@madeup.test", "From inbox: inbox-a@madeup.test", "Subject: Re: plumbing", "Thanks!", "1 Made Up Street"]) assert.ok(t.includes(part), part);
  assert.ok(!/CAN-SPAM/.test(t));
  assert.match(ib.confirmText({ ...pv, postal_address_set: false }), /CAN-SPAM/);
});

test("Inbox: status words", () => {
  assert.equal(ib.statusLabel("not_sorted"), "Not sorted yet");
  assert.equal(ib.statusLabel("interested"), "Interested");
  assert.equal(ib.statusLabel("not_now"), "Not now");
  assert.equal(ib.statusLabel("do_not_contact"), "Do not contact");
  assert.equal(ib.statusLabel("nonsense"), "Not sorted yet");
});

test("Analytics: a rate is a percent, with a dash when there is nothing to divide by", () => {
  assert.equal(an.pct(0, 0), "—");
  assert.equal(an.pct(5, 0), "—");
  assert.equal(an.pct(0, 40), "0%");
  assert.equal(an.pct(4, 9), "44%");
  assert.equal(an.pct(1, 40), "2.5%", "under 10% keeps one decimal");
  assert.equal(an.pct(50, 50), "100%");
  assert.equal(an.pct(null, 10), "—");
});

test("Analytics: week labels and split shares", () => {
  assert.equal(an.weekLabel("2026-11-09"), "9 Nov");
  assert.equal(an.weekLabel("2026-12-28"), "28 Dec");
  assert.equal(an.weekLabel("garbage"), "");
  assert.deepEqual(an.splitRows({ interested: 1, not_now: 1, do_not_contact: 2, replied: 4 }).map((r) => [r.label, r.count, r.share]), [["Interested", 1, "13%"], ["Not now", 1, "13%"], ["Do not contact", 2, "25%"], ["Replied (not sorted yet)", 4, "50%"]]);
  assert.deepEqual(an.splitRows({ interested: 0, not_now: 0, do_not_contact: 0, replied: 0 }).map((r) => r.share), ["—", "—", "—", "—"]);
});

test("Lead tracker: the check-back date is in plain words", () => {
  assert.equal(ui.plainDate("2027-03-04"), "4 Mar 2027");
  assert.equal(ui.checkBackText("2027-03-04"), "check back 4 Mar 2027");
  assert.equal(ui.checkBackText(null), "");
  assert.equal(ui.checkBackText("not a date"), "");
});

test("Lead tracker panel: the bounce line says when, why and which email", () => {
  assert.equal(ui.bounceLine({ at: "2026-12-04T10:00:00.000Z", step: 3, label: "Mailbox full" }), "Bounced on 4 Dec: Mailbox full (email 3)");
  assert.equal(ui.bounceLine({ at: null, step: null, label: "Reason not recorded" }), "Bounced: Reason not recorded");
  assert.equal(ui.bounceLine({ at: "2026-11-18", step: 1, label: "Address doesn't exist" }), "Bounced on 18 Nov: Address doesn't exist (email 1)");
  assert.equal(ui.bounceLine(null), "");
});
