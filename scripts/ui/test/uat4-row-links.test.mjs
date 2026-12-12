// UAT round 4, B3: rows on Today and Follow-ups open the lead panel on that lead, with that draft in view.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../../db/equiv/ts-ext.mjs";

const lib = () => import("../../../src/lib/rowLinks.ts");
const src = (p) => readFileSync(new URL(`../../../src/${p}`, import.meta.url), "utf8");

test("send plan rows (ready, not marked ready, blocked): the lead and the email step", async () => {
  const { planRowPath } = await lib();
  assert.equal(planRowPath({ lead_id: "l 1", step: 2 }), "/leads?lead=l+1&email=2");
  assert.equal(planRowPath({ lead_id: "l1", step: "3" }), "/leads?lead=l1&email=3");
});

test("social rows and Follow-ups rows: the lead and the channel or the email step", async () => {
  const { followRowPath, socialRowPath } = await lib();
  assert.equal(socialRowPath({ lead_id: "l1", channel: "instagram" }), "/leads?lead=l1&channel=instagram");
  assert.equal(followRowPath({ lead_id: "l1", channel: "facebook", step_key: "follow_up" }), "/leads?lead=l1&channel=facebook");
  assert.equal(followRowPath({ lead_id: "l1", channel: "email", step_key: "4" }), "/leads?lead=l1&email=4");
  assert.equal(followRowPath({ lead_id: "l1", channel: "email", step_key: "check_back" }), "/leads?lead=l1", "a check back has no draft");
});

test("the lead page reads the step or channel back, and nothing else", async () => {
  const { draftFocus } = await lib();
  assert.deepEqual(draftFocus(new URLSearchParams("lead=l1&email=2")), { email: 2 });
  assert.deepEqual(draftFocus(new URLSearchParams("lead=l1&channel=linkedin")), { channel: "linkedin" });
  assert.deepEqual(draftFocus(new URLSearchParams("lead=l1&email=9&channel=x")), {});
});

test("the pages use these links, keep the campaign name on the row, and show the draft", () => {
  const today = src("pages/Today.tsx"), follow = src("pages/FollowUps.tsx"), page = src("pages/Prospects.tsx");
  assert.match(today, /to=\{planRowPath\(r\)\}/);
  assert.match(today, /socialRowPath\(d\)/);
  assert.match(today, /d\.campaign_name/);
  assert.ok(!/to=\{`\/outreach\/\$\{[rd]\.campaign_id\}`\}/.test(today), "no Today row opens the campaign page any more");
  assert.match(follow, /followRowPath\(r\)/);
  assert.match(follow, /\{r\.campaign_name\}/);
  assert.match(page, /draftFocus\(params\)/);
  assert.match(src("components/tracker/LeadPanel.tsx"), /<FocusedEmail/);
  assert.match(src("components/SocialMessages.tsx"), /scrollIntoView/);
});
