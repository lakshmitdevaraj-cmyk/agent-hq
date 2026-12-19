// Batch 18 Dec, item 21: the campaign lead card (one chip, short lines) and the sticky searches.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../../db/equiv/ts-ext.mjs";

const src = (f) => readFileSync(new URL(`../../../src/${f}`, import.meta.url), "utf8");

test("one chip, the most urgent first", async () => {
  const { leadChip } = await import("../../../src/lib/leadCard.ts");
  const all = { dnc: true, bounced: true, draft: "blocked", noEmail: true, skip: "Skipped: chain / franchise store", replied: true, contacted: true };
  const order = ["Do not contact", "Bounced", "Draft: Blocked", "No email", "Skipped", "Replied", "Contacted"];
  const drop = ["dnc", "bounced", "draft", "noEmail", "skip", "replied", "contacted"];
  const left = { ...all };
  for (let i = 0; i < drop.length; i++) { assert.equal(leadChip(left).text, order[i]); delete left[drop[i]]; }
  assert.equal(leadChip(left), null);
  assert.equal(leadChip({ draft: "check", replied: true }).text, "Draft: Check this");
  assert.equal(leadChip({ draft: "ready" }).text, "Ready");
  assert.equal(leadChip({ draft: "ready", contacted: true }).text, "Contacted");
  assert.equal(leadChip({ skip: "🔴 Domain doesn't receive email", skipCode: "dead_domain" }).text, "Domain doesn't receive email");
});

test("town and the short gap line", async () => {
  const { townOf, gapLine } = await import("../../../src/lib/leadCard.ts");
  assert.equal(townOf("10 Example St, Sampleton, TX 75000"), "Sampleton");
  assert.equal(townOf("10 Example St, Sampleton"), "Sampleton");
  assert.equal(townOf(null), "");
  assert.equal(gapLine(70, ["No live chat", "No online booking"]), "Gap 70: no live chat, no online booking");
  assert.equal(gapLine(null, []), "");
});

test("the card keeps every action; owner and trade stay on it; the searches stick", () => {
  const page = src("pages/CampaignDetail.tsx");
  const list = page.slice(page.indexOf("{shownLeads.map("), page.indexOf("</GlassCard>", page.indexOf("{shownLeads.map(")));
  for (const action of ["Write email", "Skip this lead", "Include this lead", "Re-check in browser", "Try again", "Include anyway", "Go back to skipping other trades", ">Remove<", "<LinkIcons", "<EmailIcon", "tel:", "Owner:", "<FitLabels", "Check first", "> Test"]) assert.ok(list.includes(action), action);
  assert.match(page, /data-testid="lead-search" className="sticky top-0/);
  assert.match(src("pages/Prospects.tsx"), /sticky top-0[^"]*"[\s\S]{0,300}<SearchBox/);
});
