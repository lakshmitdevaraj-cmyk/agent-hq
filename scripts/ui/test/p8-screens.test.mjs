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

test("25: a lead with drafts shows how many and the worst status; Write with Gemini is off with the reason", async () => {
  const L = await import("../../../src/lib/leadChips.ts");
  const e = (review_status, status = "drafted") => ({ status, review_status });
  assert.equal(L.draftChip([]), null);
  assert.equal(L.draftChip([e("ready", "sent")]), null, "sent emails are not drafts");
  assert.deepEqual(L.draftChip([e("ready"), e("check"), e("ready"), e("ready")]), { text: "4 drafts · Check this", worst: "check" });
  assert.deepEqual(L.draftChip([e("blocked"), e("check")]), { text: "2 drafts · Blocked", worst: "blocked" });
  assert.deepEqual(L.draftChip([e("ready")]), { text: "1 draft · Ready", worst: "ready" });
  assert.deepEqual(L.draftChip([e(undefined)]), { text: "1 draft · Check this", worst: "check" });
  const page = src("pages/CampaignDetail.tsx");
  assert.match(page, /This lead already has drafts/);
  assert.match(page, /draftChip\(/);
  assert.match(page, />\s*Rewrite\s*</);
});

test("27: a failed browser check is shown with its date, not counted again, and can be filtered and tried again", async () => {
  const L = await import("../../../src/lib/leadChips.ts");
  const failed = { needs_browser: true, browser_error: "no pages loaded", browser_attempted_at: "2026-12-13T09:00:00Z" };
  assert.equal(L.browserFailText(failed), "Browser check 13 Dec: the website did not load");
  assert.equal(L.browserFailText({ needs_browser: true }), null);
  assert.equal(L.browserFailText({ ...failed, via: "browser" }), null);
  assert.equal(L.browserWaiting({ needs_browser: true }), true);
  assert.equal(L.browserWaiting(failed), false);
  const page = src("pages/CampaignDetail.tsx");
  assert.match(page, /Couldn't open \(/);
  assert.match(page, /Try again/);
  assert.equal((page.match(/browserWaiting\(/g) ?? []).length >= 2, true, "both counts");
});
