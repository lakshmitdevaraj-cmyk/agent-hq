// Batch 18 Dec, items 11, 17 and 34: the screens (source checks).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (f) => readFileSync(new URL(`../../../src/${f}`, import.meta.url), "utf8");
const fn = (text, name) => text.slice(text.indexOf(`function ${name}(`), text.indexOf("\n  }\n", text.indexOf(`function ${name}(`)));

test("11: Send this one sends one id, only after the confirm box, and only for a Ready four-step draft", () => {
  const page = src("pages/CampaignDetail.tsx");
  const one = fn(page, "sendOne");
  assert.match(one, /if \(!confirm\([\s\S]*return;\s*await runSend\(\{ email_ids: \[e\.id\] \}, 1\)/);
  assert.match(one, /is not due until/);
  assert.match(page, /e\.framework === "four-step" && \(e\.review_status \?\? "check"\) === "ready" && !unsendable\(e\) && !replySkipped\(e\) && \(\s*<button[\s\S]{0,400}sendOne\(e\)[\s\S]{0,600}Send this one/);
});

test("34: the campaign lead panel has the same Edit email as the Lead tracker", () => {
  assert.match(src("components/tracker/LeadPanel.tsx"), /export function EmailField/);
  assert.match(src("pages/CampaignDetail.tsx"), /<EmailField lead=\{lead\}/);
});

test("17: a social message that is not Ready has Mark ready", () => {
  const social = src("components/SocialMessages.tsx");
  assert.match(social, /outreach\.social\.mark_ready/);
  assert.match(social, />Mark ready</);
});

test("22-24: a site row is just the name and 'Check on the site'; Set limit asks the billing day; Netlify keeps its Billing day link", async () => {
  await import("../../db/equiv/ts-ext.mjs");
  const uv = await import("../../../netlify/functions/lib/usageview.ts");
  const rows = uv.usageRows({}, { netlify: { billing_day: 13 } }, new Date("2026-12-08T10:00:00Z"));
  const netlify = rows.find((r) => r.key === "netlify");
  assert.equal(netlify.link_text, "Check on the site");
  assert.equal(netlify.billing_day, 13);
  assert.equal(rows.find((r) => r.key === "apify").billing_day, 24);
  const card = src("pages/settings/UsageCard.tsx");
  assert.match(card, /r\.source === "site" \? \(/);
  assert.match(card, />Billing day</);
  assert.match(card, /label="Billing day \(1-28\)"/);
  assert.match(card, /billing_day/);
});

test("item 25: the screen's built-in trade proof lines are the server's", async () => {
  const F = await import("../../../netlify/functions/lib/fourstep.ts");
  const page = readFileSync(new URL("../../../src/pages/Settings.tsx", import.meta.url), "utf8");
  for (const line of [F.DEFAULT_PROOF_CLINIC, F.DEFAULT_PROOF_REMODELER]) assert.ok(page.includes(line), line);
});
