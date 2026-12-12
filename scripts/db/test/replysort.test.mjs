// P3 run I: sorting replies. A polite "no" is a do-not-contact reply (plain word rules, no paid call); a near miss is not.
// All text is made up. No database, no network.
import { test } from "node:test";
import assert from "node:assert/strict";

const m = await import("../../../netlify/functions/lib/replysort.ts");

const CAUGHT = [
  ["No thank you", ""],
  ["No thanks.", "Sent from my phone"],
  ["No thanks, we're all set.", ""],
  ["We're all set, thanks.", ""],
  ["We’re good, thank you.", ""],
  ["We are all set for now, thank you for reaching out.", ""],
  ["I'm all set, thanks", ""],
  ["Please remove us from your list.", ""],
  ["Please take us off your list", ""],
  ["Take us off.", ""],
  ["Not interested", ""],
  ["Thanks but we're good.", ""],
  ["Hi Sample,\n\nWe are not interested at this time. Please remove us from your emails.\n\nThanks", ""],
  // the old rules still work
  ["Unsubscribe", ""],
  ["Stop emailing me", ""],
];
for (const [body, subject] of CAUGHT) test(`caught: ${body.slice(0, 40).replace(/\n/g, " ")}`, () => assert.equal(m.isDeclineReply(subject, body), true));

const NOT_CAUGHT = [
  ["No problem, call me Thursday", ""],
  ["No worries, send the recording over.", ""],
  ["We're good to talk Thursday, call me after 2.", ""],
  ["Yes, we're all set up for a call. Tell me more.", ""],
  ["Sounds good. Please send details.", ""],
  ["We're all set with our current phone system but I'm curious how this would work, can you send more info?", ""],
  ["Interested. Who can I talk to?", ""],
  ["I'm good with Thursday at 2.", ""],
  ["Not sure yet, tell me more", ""],
  ["", ""],
  ["Thanks for reaching out! Let's schedule a quick chat.", ""],
];
for (const [body, subject] of NOT_CAUGHT) test(`not caught: ${body.slice(0, 40).replace(/\n/g, " ") || "(empty)"}`, () => assert.equal(m.isDeclineReply(subject, body), false));

test("quoted history and our own footer never count", () => {
  const body = "Sounds good, call me Thursday.\n\nOn Mon, 1 Dec 2026, Sample <me@sample.test> wrote:\n> If you're not interested, reply stop and we'll take you off our list.";
  assert.equal(m.isDeclineReply("", body), false);
});

test("an out-of-office reply is never a decline", () => {
  assert.equal(m.isDeclineReply("Automatic reply: out of office", "We're all set, back on Monday."), false);
});

test("a long conversational reply is not caught by the soft phrases", () => {
  const body = "We're good with the sample you sent. " + "We talked it over as a team and would like to hear about price and how setup works. ".repeat(6);
  assert.equal(m.isDeclineReply("", body), false);
});

test("reply statuses and the check-back date", () => {
  assert.deepEqual([...m.REPLY_STATUSES], ["interested", "not_now", "do_not_contact", "replied"]);
  assert.equal(m.defaultCheckBack(new Date("2026-12-04T12:00:00Z")), "2027-03-04");
  assert.equal(m.defaultCheckBack(new Date("2026-11-30T12:00:00Z")), "2027-02-28"); // no 30 February
  assert.equal(m.defaultCheckBack(new Date("2026-12-31T12:00:00Z")), "2027-03-31");
  assert.equal(m.isDateOnly("2027-03-04"), true);
  assert.equal(m.isDateOnly("2027-02-31"), false);
  assert.equal(m.isDateOnly("tomorrow"), false);
});
