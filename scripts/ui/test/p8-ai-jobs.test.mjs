// Batch 13 Dec, items 1, 2 and 3: Generate, Review and Resume start runner jobs, not the old background function.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import "../../db/equiv/ts-ext.mjs";

const SRC = new URL("../../../src/", import.meta.url);
const read = (f) => readFileSync(new URL(f, SRC), "utf8");

test("no screen starts drafting or reviewing on the old background function", () => {
  for (const f of readdirSync(SRC, { recursive: true }).filter((x) => /\.tsx?$/.test(x))) assert.doesNotMatch(read(f), /callBackground\(\s*["'](draft|review)["']/, f);
});

test("the Generate dialog starts one campaign job and no longer offers one-off", () => {
  const page = read("pages/CampaignDetail.tsx");
  assert.match(page, /startAiJob\(call, "write_email", \{ campaign_id: campaignId \}\)/);
  assert.match(page, /startAiJob\(call, "review_drafts"/);
  assert.doesNotMatch(page, /value: "one-off"/);
});

test("starting a job that was paused resumes it; Resume for a paused draft or review queues the runner job", async () => {
  const { startAiJob, resumeAs } = await import("../../../src/lib/runnerJobs.ts");
  const seen = [];
  const call = (answer) => async (action, params) => { seen.push([action, params]); return answer; };
  await startAiJob(call({ job: { id: "j1", status: "paused" } }), "write_email", { campaign_id: "c" });
  assert.deepEqual(seen.map((s) => s[0]), ["outreach.runner.enqueue", "outreach.runner.resume"]);
  assert.deepEqual(seen[1][1], { id: "j1" });
  seen.length = 0;
  await startAiJob(call({ job: { id: "j2", status: "queued" } }), "write_email", { campaign_id: "c" });
  assert.equal(seen.length, 1);
  assert.deepEqual(resumeAs("draft", { campaign_id: "c" }), ["write_email", { campaign_id: "c" }]);
  assert.deepEqual(resumeAs("review", { campaign_id: "c", email_ids: ["e1"] }), ["review_drafts", { campaign_id: "c", email_ids: ["e1"] }]);
  assert.equal(resumeAs("social", { campaign_id: "c" }), null);
});
