// Batch 13 Dec, items 12 and 13: the Check websites and Find leads buttons start runner jobs, not page loops.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../../../src/pages/CampaignDetail.tsx", import.meta.url), "utf8");
const fn = (name) => page.slice(page.indexOf(`async function ${name}(`), page.indexOf("\n  }\n", page.indexOf(`async function ${name}(`)));

test("Check websites queues one job and no longer checks lead by lead from the page", () => {
  assert.match(fn("recheckSites"), /startAiJob\(call, "site_check_campaign", \{ campaign_id: id, all_leads: true \}\)/);
  assert.doesNotMatch(fn("recheckSites"), /outreach\.leads\.check_site/);
});

test("starting a lead search also queues the import job", () => {
  assert.match(fn("runScrape"), /outreach\.campaign\.run[\s\S]*startAiJob\(call, "lead_import", \{ campaign_id: id \}\)/);
});
