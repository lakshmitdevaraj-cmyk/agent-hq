// P3 run K, Connections and Change master key: the plain helpers. No browser, no network. All data is made up.
import test from "node:test";
import assert from "node:assert/strict";

const c = await import("../../../src/lib/connections.ts");
const NOW = new Date("2026-03-10T12:00:00Z");

test("maskKey shows four dots and the last 4 characters only", () => {
  assert.equal(c.maskKey("akey_sample_123456789wxyz"), "••••wxyz");
  assert.equal(c.maskKey("abcd"), "••••abcd");
  assert.equal(c.maskKey("ab"), "••••");
  assert.equal(c.maskKey(""), "••••");
  assert.equal(c.maskKey(null), "••••");
  assert.equal(c.maskKey(undefined), "••••");
  assert.ok(!c.maskKey("secretvalue1234").includes("secretvalue"));
});

test("master key wording is the agreed words", () => {
  assert.equal(c.masterKeyCopy.confirm, "Your old key stops working at once. Save the new one in your password manager.");
  assert.equal(c.masterKeyCopy.once, "This is the only time it is shown.");
  assert.equal(c.masterKeyCopy.card, "This key signs this browser in. It is never shown.");
  assert.equal(c.masterKeyCopy.copyRefused, "Select the key and copy it by hand");
  assert.equal(c.masterKeyCopy.copied, "Copied");
});

test("scopeLabel and scopeHelp: the three powers, and unknown or empty values", () => {
  assert.equal(c.scopeLabel("read"), "Read only");
  assert.equal(c.scopeLabel("drafts"), "Drafts");
  assert.equal(c.scopeLabel("send"), "Can send");
  assert.equal(c.scopeLabel(null), "No key");
  assert.equal(c.scopeLabel(""), "No key");
  assert.equal(c.scopeLabel("weird"), "weird");
  assert.match(c.scopeHelp("read"), /look/i);
  assert.match(c.scopeHelp("drafts"), /draft/i);
  assert.match(c.scopeHelp("send"), /send/i);
  assert.equal(c.scopeHelp("weird"), "");
  assert.equal(c.scopeHelp(null), "");
  assert.deepEqual(c.SCOPES.map((s) => s.value), ["read", "drafts", "send"]);
  assert.equal(c.DEFAULT_SCOPE, "drafts");
});

test("sessionStatus: Live, Revoked, or Expired", () => {
  assert.deepEqual(c.sessionStatus({ live: true, revoked_at: null }), { label: "Live", tone: "ok", canRevoke: true });
  assert.deepEqual(c.sessionStatus({ live: false, revoked_at: "2026-03-01T00:00:00Z" }), { label: "Revoked", tone: "neutral", canRevoke: false });
  assert.deepEqual(c.sessionStatus({ live: false, revoked_at: null }), { label: "Expired", tone: "neutral", canRevoke: false });
  assert.equal(c.sessionStatus({}).label, "Expired");
  assert.equal(c.sessionStatus({ live: true, revoked_at: "2026-03-01T00:00:00Z" }).label, "Revoked");
});

test("lastUsedText: minutes, hours, days, never, and bad values", () => {
  assert.equal(c.lastUsedText(null, NOW), "never");
  assert.equal(c.lastUsedText("", NOW), "never");
  assert.equal(c.lastUsedText(undefined, NOW), "never");
  assert.equal(c.lastUsedText("not a date", NOW), "never");
  assert.equal(c.lastUsedText("2026-03-10T11:59:40Z", NOW), "just now");
  assert.equal(c.lastUsedText("2026-03-10T11:55:00Z", NOW), "5 min ago");
  assert.equal(c.lastUsedText("2026-03-10T09:00:00Z", NOW), "3 hours ago");
  assert.equal(c.lastUsedText("2026-03-10T11:00:00Z", NOW), "1 hour ago");
  assert.equal(c.lastUsedText("2026-03-08T12:00:00Z", NOW), "2 days ago");
  assert.equal(c.lastUsedText("2026-03-09T11:00:00Z", NOW), "1 day ago");
  assert.equal(c.lastUsedText("2026-03-10T12:05:00Z", NOW), "just now"); // a clock a little ahead is not an error
  assert.equal(c.lastUsedText("2025-12-01T12:00:00Z", NOW), "1 Dec 2025");
});

test("webhookAddress builds the receiving address, and trims a trailing slash", () => {
  assert.equal(c.webhookAddress("https://sample.example.test", "wh_1"), "https://sample.example.test/api/webhook/wh_1");
  assert.equal(c.webhookAddress("https://sample.example.test/", "wh_1"), "https://sample.example.test/api/webhook/wh_1");
  assert.equal(c.webhookAddress("", "wh_1"), "");
  assert.equal(c.webhookAddress("https://sample.example.test", ""), "");
});

test("eventSummary: last event and the 30 day count in plain words", () => {
  assert.equal(c.eventSummary({ last_event_at: "2026-03-10T11:55:00Z", events_30d: 12 }, NOW), "Last event 5 min ago. 12 events in the last 30 days.");
  assert.equal(c.eventSummary({ last_event_at: "2026-03-10T11:55:00Z", events_30d: 1 }, NOW), "Last event 5 min ago. 1 event in the last 30 days.");
  assert.equal(c.eventSummary({ last_event_at: null, events_30d: 0 }, NOW), "No events yet.");
  assert.equal(c.eventSummary(undefined, NOW), "No events yet.");
});

test("testResultText: plain result of the webhook test", () => {
  assert.equal(c.testResultText({ ok: true, new_events: 2 }), "Event received");
  assert.equal(c.testResultText({ ok: false, hint: "Check the address." }), "Check the address.");
  assert.equal(c.testResultText({ ok: false }), "No event yet. It can take up to a minute.");
});

test("validateNewKey: name is required, power must be one of the three", () => {
  assert.deepEqual(c.validateNewKey({ name: "  ", role: "", scope: "drafts" }), { ok: false, message: "Give the key a name." });
  assert.deepEqual(c.validateNewKey({ name: " Sample Tool ", role: " Helper ", scope: "send" }), { ok: true, request: { name: "Sample Tool", role: "Helper", scope: "send" } });
  assert.deepEqual(c.validateNewKey({ name: "Tool", role: "", scope: "bogus" }), { ok: true, request: { name: "Tool", scope: "drafts" } });
});
