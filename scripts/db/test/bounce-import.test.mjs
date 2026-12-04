// P3 run J: old bounces get their reason during the import (P5), from the old `message.bounced` webhook events, before the
// 30-day retention deletes them. scripts/db/bounce-reasons.mjs is pure; transform.mjs uses it. Made-up records, plus a check
// on the 26 Nov export when it is on this Mac (counts only: no name, address or id is printed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { bounceFromBody, addBounceReasons } from "../bounce-reasons.mjs";
import { loadRules } from "../rules.mjs";
import { transform } from "../transform.mjs";

const rules = await loadRules();
const rec = (key, value) => ({ key, value: typeof value === "string" ? value : JSON.stringify(value) });
const ev = (id, body) => rec(id, { id, webhook_id: "w1", headers: {}, body, received_at: "2026-11-18T14:38:57Z" });
const bounceBody = (messageId, o = {}) => ({ event_type: "message.bounced", event_id: `e-${messageId}`, type: "event", bounce: { message_id: messageId, type: o.type ?? "Transient", sub_type: o.sub ?? "General", recipients: [{ address: "x@example.com", ...(o.code === null ? {} : { status: o.code ?? "5.1.1" }) }], timestamp: o.at ?? "2026-11-18T14:38:57Z" } });

test("bounceFromBody reads type, sub_type and the first recipient's code; other events give nothing", () => {
  assert.deepEqual(bounceFromBody(bounceBody("m1")), { bounce_type: "Transient", bounce_sub_type: "General", bounce_code: "5.1.1" });
  assert.deepEqual(bounceFromBody(bounceBody("m1", { code: "550 5.2.2 mailbox full" })), { bounce_type: "Transient", bounce_sub_type: "General", bounce_code: "5.2.2" });
  assert.deepEqual(bounceFromBody(bounceBody("m1", { code: null })), { bounce_type: "Transient", bounce_sub_type: "General", bounce_code: null });
  assert.equal(bounceFromBody({ event_type: "message.delivered", delivery: { message_id: "m1" } }), null);
  assert.equal(bounceFromBody(null), null);
  assert.equal(bounceFromBody("not json"), null);
  assert.equal(bounceFromBody({ event_type: "message.bounced" }), null, "no bounce block");
});

test("addBounceReasons: a bounced email is matched by its message id and gets the reason; so does its bounced-address entry", () => {
  const emails = [
    { id: "e1", status: "bounced", to_key: "a@example.com", agentmail_message_id: "m1", bounced_at: "2026-11-18T14:39:00Z" },
    { id: "e2", status: "bounced", to_key: "b@example.com", agentmail_message_id: "m2" }, // its event is gone (30-day retention)
    { id: "e3", status: "delivered", to_key: "c@example.com", agentmail_message_id: "m3" }, // not bounced: never touched
    { id: "e4", status: "bounced", to_key: "a@example.com", agentmail_message_id: null }, // no message id: cannot be matched
  ];
  const contacts = [{ blob_key: "bounced/a@example.com", kind: "bounced", email: "a@example.com" }, { blob_key: "bounced/b@example.com", kind: "bounced", email: "b@example.com" }, { blob_key: "sent/a@example.com/c1", kind: "sent", email: "a@example.com" }];
  const events = [{ body: bounceBody("m1", { code: "5.2.2", sub: "MailboxFull" }) }, { body: bounceBody("m3") }, { body: { event_type: "message.delivered", delivery: { message_id: "m2" } } }];
  const r = addBounceReasons({ emails, contacts, events });
  assert.deepEqual([emails[0].bounce_type, emails[0].bounce_sub_type, emails[0].bounce_code], ["Transient", "MailboxFull", "5.2.2"]);
  for (const i of [1, 2, 3]) assert.equal(emails[i].bounce_code ?? null, null, `e${i + 1}`);
  assert.equal(contacts[0].bounce_code, "5.2.2");
  assert.equal(contacts[1].bounce_code ?? null, null);
  assert.equal(contacts[2].bounce_code ?? null, null, "a 'sent' entry is not a bounce");
  assert.deepEqual(r, { emails: 1, contacts: 1, bounced_without_reason: 2 });
});

test("two events for one message (a retry): the later one wins", () => {
  const emails = [{ id: "e1", status: "bounced", to_key: "a@example.com", agentmail_message_id: "m1" }];
  const events = [{ body: bounceBody("m1", { code: "4.4.1", at: "2026-11-18T10:00:00Z" }) }, { body: bounceBody("m1", { code: "5.1.1", at: "2026-11-18T12:00:00Z" }) }];
  addBounceReasons({ emails, contacts: [], events });
  assert.equal(emails[0].bounce_code, "5.1.1");
});

test("transform() fills the reasons on a made-up export and leaves a bounced email without an event as it was", () => {
  const camp = rec("c1", { id: "c1", name: "C", query: "hvac", structured_query: { location: "Katy, TX" }, created_at: "2026-11-01T00:00:00Z" });
  const lead = (id) => rec(`c1/${id}`, { id, campaign_id: "c1", name: `Biz ${id}`, email: `${id}@example.com`, raw: {}, created_at: "2026-11-01T00:00:00Z" });
  const email = (id, leadId, mid) => rec(`c1/${id}`, { id, campaign_id: "c1", lead_id: leadId, to_email: `${leadId}@example.com`, sequence_position: 1, status: "bounced", framework: "four-step", sent_at: "2026-11-02T15:00:00Z", bounced_at: "2026-11-02T15:01:00Z", agentmail_message_id: mid, created_at: "2026-11-02T00:00:00Z" });
  const out = transform({
    "agent-hq-outreach-campaigns": [camp], "agent-hq-outreach-leads": [lead("a"), lead("b")], "agent-hq-outreach-emails": [email("ea", "a", "m1"), email("eb", "b", "m2")],
    "agent-hq-outreach-contacts": [rec("bounced/a@example.com", "2026-11-02T15:01:00Z")], "agent-hq-webhook-events": [ev("x1", bounceBody("m1", { code: "5.2.2", sub: "MailboxFull" }))],
  }, { rules, today: "2026-11-10" });
  const e = Object.fromEntries(out.tables.emails.map((r) => [r.id, r]));
  assert.equal(e.ea.bounce_code, "5.2.2");
  assert.equal(e.ea.bounce_sub_type, "MailboxFull");
  assert.equal(e.eb.bounce_code ?? null, null);
  assert.equal(out.tables.contacts.find((c) => c.kind === "bounced").bounce_code, "5.2.2");
  assert.equal(out.report.bounce_reasons.emails, 1);
  assert.equal(out.report.bounce_reasons.bounced_without_reason, 1);
});

const EXPORT = join(homedir(), "agent-hq-backups", "p1-2026-11-26");
test("the 26 Nov export: every bounced email whose event is still in the export gets its reason (counts only)", { skip: !existsSync(EXPORT) && "the 26 Nov export is not on this Mac" }, async () => {
  const { readExport } = await import("../read-export.mjs");
  const { stores, decisions, today, manifest } = readExport(EXPORT);
  const out = transform(stores, { rules, today, exportedAt: manifest.exported_at, decisions });
  const bouncedEmails = out.tables.emails.filter((e) => e.status === "bounced" || e.bounced_at);
  const events = out.tables.webhook_events.filter((e) => e.body?.event_type === "message.bounced");
  const wanted = new Set(events.map((e) => e.body?.bounce?.message_id).filter(Boolean));
  const matchable = bouncedEmails.filter((e) => e.agentmail_message_id && wanted.has(e.agentmail_message_id));
  assert.ok(events.length > 0, "the export holds bounce events");
  assert.ok(matchable.length > 0, "at least one bounced email matches an event");
  for (const e of matchable) assert.ok(e.bounce_type || e.bounce_code || e.bounce_sub_type, "a matched bounce has a reason");
  const filled = bouncedEmails.filter((e) => e.bounce_type || e.bounce_code || e.bounce_sub_type).length;
  assert.equal(filled, matchable.length, "no reason is invented for a bounce with no event");
  assert.equal(out.report.bounce_reasons.emails, filled);
  console.log(`  bounced emails ${bouncedEmails.length}, bounce events ${events.length}, reasons filled ${filled}, left without a reason ${bouncedEmails.length - filled}`);
});
