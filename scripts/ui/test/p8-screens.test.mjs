// Batch 13 Dec, screen items (39, 30, 29). All data is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../../db/equiv/ts-ext.mjs";

const src = (f) => readFileSync(new URL(`../../../src/${f}`, import.meta.url), "utf8");

test("39: the Gap column says \"not checked\" for a website with no good check, and the filter is remembered and counted", async () => {
  const T = await import("../../../src/lib/tracker.ts");
  assert.equal(T.gapText({ site_unchecked: true, gap_score: 40 }), "not checked");
  assert.equal(T.gapText({ site_unchecked: false, gap_score: 70 }), "70");
  assert.equal(T.gapText({ site_unchecked: false, gap_score: null }), "");
  assert.equal(T.DEFAULT_FILTERS.site_unchecked, false);
  const on = { ...T.DEFAULT_FILTERS, site_unchecked: true };
  assert.equal(T.toRequest(on).site_unchecked, true);
  assert.equal("site_unchecked" in T.toRequest(T.DEFAULT_FILTERS), false);
  assert.equal(T.moreCount(on), 1);
  const box = new Map();
  const store = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
  T.saveFilters(store, on);
  assert.equal(T.loadFilters(store).site_unchecked, true);
  const page = src("pages/Prospects.tsx");
  assert.match(page, /\["site_unchecked", "Website not checked"\]/);
  assert.match(page, /gapText\(r\)/);
});

test("30: the old wording is gone", () => {
  assert.doesNotMatch(src("components/OutreachWizard.tsx"), /runs in Phase 3/);
  assert.match(src("components/OutreachWizard.tsx"), /leads from Google Maps/);
  const page = src("pages/CampaignDetail.tsx");
  assert.doesNotMatch(page, /Signed at the bottom of the email\./);
  assert.match(page, /Used as your name in the email\./);
});

test("29: History has a tick to show the connector's reads, sent only when ticked", async () => {
  const H = await import("../../../src/lib/history.ts");
  assert.equal("show_reads" in H.historyRequest(H.EMPTY_FILTERS, null, 50), false);
  assert.equal(H.historyRequest({ ...H.EMPTY_FILTERS, show_reads: true }, null, 50).show_reads, true);
  assert.match(src("pages/settings/History.tsx"), /Show connector reads/);
});
