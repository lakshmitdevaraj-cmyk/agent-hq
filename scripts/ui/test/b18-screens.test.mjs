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
