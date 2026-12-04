// P3 run G (run I: Prospects became Lead tracker at /leads): the 7-item menu (N1–N7), where the old addresses go, and what the header search opens.
import test from "node:test";
import assert from "node:assert/strict";
import { MENU, REDIRECTS, SETTINGS_SECTIONS, redirectFor, searchPath, searchable, leadLine } from "../../../src/lib/nav.ts";

test("the menu is the seven items, in order", () => {
  assert.deepEqual(MENU.map((m) => m.label), ["Today", "Outreach", "Lead tracker", "Follow-ups", "Inbox", "Analytics", "Settings"]);
  assert.deepEqual(MENU.map((m) => m.to), ["/", "/outreach", "/leads", "/followups", "/inbox", "/analytics", "/settings"]);
});

test("removed screens are not in the menu, the redirects or the Settings sections", () => {
  const all = [...MENU.map((m) => m.to), ...SETTINGS_SECTIONS.map((s) => `/settings/${s.path}`), ...Object.values(REDIRECTS)];
  for (const gone of ["tasks", "voice", "pages", "agents", "webhooks", "integrations", "office"]) {
    assert.ok(!all.some((p) => p.includes(gone)), `${gone} is still reachable`);
  }
});

test("Activity and Forms moved under Settings, and old addresses still land there", () => {
  assert.equal(redirectFor("/activity"), "/settings/history");
  assert.equal(redirectFor("/forms"), "/settings/forms");
  assert.equal(redirectFor("/forms/sample-form"), "/settings/forms/sample-form");
  assert.equal(redirectFor("/webhooks"), null, "a removed screen has no page of its own: it falls through to Today");
});

test("search waits for two characters", () => {
  assert.equal(searchable(""), false);
  assert.equal(searchable(" a "), false);
  assert.equal(searchable("ab"), true);
});

test("a search hit opens the lead, a campaign hit opens the campaign; ids are encoded", () => {
  assert.equal(searchPath({ kind: "lead", id: "l 1&x", campaign_id: "c1" }), "/leads?lead=l%201%26x");
  assert.equal(searchPath({ kind: "campaign", id: "c/1" }), "/outreach/c%2F1");
});

test("a lead hit shows what identifies it", () => {
  assert.equal(leadLine({ campaign_name: "Sample niche", email: "owner@sample.test", phone: "555-0100" }), "Sample niche · owner@sample.test · 555-0100");
  assert.equal(leadLine({ campaign_name: null, email: null, phone: "" }), "");
});
