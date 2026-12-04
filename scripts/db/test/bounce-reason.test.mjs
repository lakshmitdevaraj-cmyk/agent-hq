// P3 run J: the plain reason for a bounce (lib/bounce.ts), pure, no database. Table from runJ.md section 2.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bounceReason, bounceCode, REASON_LABEL } from "../../../netlify/functions/lib/bounce.ts";

const why = (b) => bounceReason(b).key;

test("each code in the table gives its plain reason", () => {
  const cases = [
    ["5.1.1", "no_such_address", "Address doesn't exist"], ["5.1.0", "no_such_address", "Address doesn't exist"], ["5.1.10", "no_such_address", "Address doesn't exist"],
    ["5.4.1", "no_such_address", "Address doesn't exist"], ["5.5.0", "no_such_address", "Address doesn't exist"],
    ["5.2.1", "mailbox_off", "Mailbox switched off"],
    ["5.2.2", "mailbox_full", "Mailbox full"], ["5.3.0", "mailbox_full", "Mailbox full"],
    ["5.7.1", "blocked", "Blocked by their server"], ["5.7.606", "blocked", "Blocked by their server"],
    ["4.4.1", "no_answer", "Their server didn't answer"], ["4.0.0", "no_answer", "Their server didn't answer"], ["4.7.0", "no_answer", "Their server didn't answer"],
  ];
  for (const [code, key, label] of cases) {
    const r = bounceReason({ type: "Permanent", sub_type: "General", code });
    assert.equal(r.key, key, code);
    assert.equal(r.label, label, code);
  }
});

test("the code is found inside a server line, and in either case", () => {
  assert.equal(bounceCode("550 5.1.1 The email account that you tried to reach does not exist"), "5.1.1");
  assert.equal(bounceCode("smtp; 552-5.2.2 mailbox full"), "5.2.2");
  assert.equal(bounceCode("  5.7.1  "), "5.7.1");
  assert.equal(bounceCode("no code here"), null);
  assert.equal(bounceCode(""), null);
  assert.equal(bounceCode(null), null);
  assert.equal(bounceCode("version 15.1.1 of the thing"), null, "a number inside a longer number is not a code");
  assert.equal(why({ code: "550 5.1.1 no such user" }), "no_such_address");
});

test("the code wins over the event's type (a Transient event can carry 5.1.1)", () => {
  assert.equal(why({ type: "Transient", sub_type: "General", code: "5.1.1" }), "no_such_address");
  assert.equal(why({ type: "Permanent", sub_type: "General", code: "4.4.1" }), "no_answer");
});

test("sub_type MailboxFull is a full mailbox even with no code, or an odd one", () => {
  assert.equal(why({ type: "Transient", sub_type: "MailboxFull", code: null }), "mailbox_full");
  assert.equal(why({ type: "Transient", sub_type: "MailboxFull", code: "4.2.2" }), "mailbox_full", "MailboxFull before the generic 4.x.x rule");
  assert.equal(why({ type: "Transient", sub_type: "mailboxfull" }), "mailbox_full", "case does not matter");
});

test("Suppressed: AgentMail would not send, and the address is not known to be real", () => {
  const r = bounceReason({ type: "Permanent", sub_type: "Suppressed", code: null });
  assert.equal(r.key, "suppressed");
  assert.equal(r.label, "AgentMail would not send: this address bounced before");
  assert.equal(bounceReason({ sub_type: "Suppressed", code: "5.1.1" }).key, "no_such_address", "a real code is more exact than Suppressed");
});

test("anything else is Other and shows the code", () => {
  const r = bounceReason({ type: "Permanent", sub_type: "General", code: "5.6.0" });
  assert.equal(r.key, "other");
  assert.equal(r.label, "Other (5.6.0)");
  assert.equal(bounceReason({ type: "Permanent", sub_type: "General", code: null }).label, "Other");
  assert.equal(bounceReason({ type: "Transient", sub_type: "General", code: null }).key, "other", "Transient with no code is Other, not 'didn't answer'");
});

test("nothing recorded (an old bounce) is its own reason, never a guess", () => {
  for (const b of [null, undefined, {}, { type: null, sub_type: null, code: null }]) {
    const r = bounceReason(b);
    assert.equal(r.key, "unknown");
    assert.equal(r.label, "Reason not recorded");
    assert.equal(r.real_address, false);
  }
});

test("only a full mailbox is a real address; everything else is not known to be", () => {
  for (const [b, real] of [[{ code: "5.2.2" }, true], [{ sub_type: "MailboxFull" }, true], [{ code: "5.2.1" }, false], [{ code: "5.1.1" }, false], [{ code: "5.7.1" }, false], [{ code: "4.4.1" }, false]]) {
    assert.equal(bounceReason(b).real_address, real, JSON.stringify(b));
  }
});

test("labels are listed once for the screens", () => {
  for (const k of ["no_such_address", "mailbox_off", "mailbox_full", "blocked", "no_answer", "suppressed", "other", "unknown"]) assert.ok(REASON_LABEL[k], k);
});
