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

test("24: buttons say what they cost by colour: free check grey, costs money amber, AI writing purple, sending blue; delete stays red", async () => {
  const B = await import("../../../src/lib/buttonKinds.ts");
  assert.deepEqual(Object.keys(B.KIND_CLASS), ["free", "paid", "ai", "send"]);
  assert.match(B.KIND_CLASS.paid, /amber/);
  assert.match(B.KIND_CLASS.ai, /violet/);
  assert.match(B.KIND_CLASS.send, /primary/);
  const page = src("pages/CampaignDetail.tsx"), social = src("components/SocialMessages.tsx"), site = src("components/SiteDetails.tsx");
  const kindBefore = (text, label) => {
    const at = text.search(label);
    assert.ok(at > 0, `${label} is on the screen`);
    const m = [...text.slice(Math.max(0, at - 1200), at).matchAll(/kind(?:=|: )\{?"(free|paid|ai|send)"/g)].pop();
    return m?.[1] ?? null;
  };
  for (const [text, label, kind] of [
    [page, /"Fetch real businesses from Google Maps"/, "paid"], [page, /label="Generate emails"/, "ai"], [page, /label="Send campaign"/, "send"],
    [page, /: "Check websites"\}/, "free"], [page, /`Check in browser \(/, "paid"], [page, /`Write social messages \(/, "ai"],
    [page, />\s*Re-check in browser/, "paid"], [page, /> Review all/, "ai"], [page, /> Review again/, "ai"], [page, /Send \$\{willSend\} email/, "send"],
    [page, /Send selected \(/, "send"], [page, />\s*Write with Gemini\s*</, "ai"], [page, />Rewrite</, "ai"], [page, />Try again</, "paid"],
    [social, /"Write a follow-up" : "Write social messages"/, "ai"], [site, />Take again</, "paid"],
  ]) assert.equal(kindBefore(text, label), kind, String(label));
  assert.match(page, /<KindLegend/);
  assert.match(social, /<KindLegend|data-kind="ai"/);
  assert.match(src("components/ui/Button.tsx"), /kind\?: ButtonKind/);
  assert.match(src("components/ui/Button.tsx"), /variant !== "danger"/);
});

test("23: a large status strip says what is running, on which runner and how far; in the campaign page and the lead panel", async () => {
  const R = await import("../../../src/lib/runnerJobs.ts");
  const j = (o) => ({ id: "j1", kind: "write_social", status: "running", ...o });
  assert.equal(R.stripText(j({ taken_by: "instabox", progress_done: 1, progress_total: 2 }), { what: "Writing Facebook and Instagram messages" }), "Writing Facebook and Instagram messages · InstaBox · 1 of 2");
  assert.equal(R.stripText(j({ taken_by: "github" })), "Writing the message · GitHub");
  assert.equal(R.stripText(j({ taken_by: "netlify", kind: "browser_check", progress_done: 0, progress_total: 3 })), "Taking the picture · Netlify · 0 of 3");
  assert.equal(R.stripText(j({ status: "queued" })), "Writing the message · waiting for a runner");
  assert.match(R.stripText(j({ status: "done", taken_by: "netlify" })), /done.*Netlify ran it/);
  assert.match(R.stripText(j({ status: "paused" })), /Paused until tomorrow/);
  const page = src("pages/CampaignDetail.tsx"), social = src("components/SocialMessages.tsx"), strip = src("components/JobStrip.tsx");
  assert.ok((page.match(/<JobStrip/g) ?? []).length >= 2, "top of the page and the lead panel");
  assert.match(social, /<JobStrip/);
  assert.doesNotMatch(social, /onJob: \(\) => undefined/);
  assert.match(strip, /Resume/);
  assert.match(strip, /stripText\(/);
  assert.match(strip, /text-sm/);
});

test("32: text is darker (light) and brighter (dark), and the body is weight 500", () => {
  const css = src("app.css");
  const blocks = [css.match(/\n:root \{([\s\S]*?)\n\}/)[1], css.match(/:root:not\(\[data-theme="light"\]\) \{([\s\S]*?)\n  \}/)[1], css.match(/\n:root\[data-theme="dark"\] \{([\s\S]*?)\n\}/)[1]];
  const lum = (block, name) => block.match(new RegExp(`--${name}: (\\d+) (\\d+) (\\d+);`)).slice(1).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (block, fg, bg) => { const [x, y] = [lum(block, fg), lum(block, bg)].sort((a, b) => b - a); return (x + 0.05) / (y + 0.05); };
  for (const block of blocks) for (const bg of ["page", "card", "inset"]) {
    assert.ok(ratio(block, "fg", bg) >= 14, `fg on ${bg}: ${ratio(block, "fg", bg).toFixed(2)}`);
    assert.ok(ratio(block, "fg2", bg) >= 11, `fg2 on ${bg}: ${ratio(block, "fg2", bg).toFixed(2)}`);
    assert.ok(ratio(block, "muted", bg) >= 9, `muted on ${bg}: ${ratio(block, "muted", bg).toFixed(2)}`);
  }
  assert.match(css, /\nbody \{[^}]*font-weight: 500;/);
  assert.match(readFileSync(new URL("../../../index.html", import.meta.url), "utf8"), /IBM\+Plex\+Sans:wght@[^&]*500/);
});

test("33: the social card says what is next, the column is called Status, details can be edited, and where they said no is asked", async () => {
  const L = await import("../../../src/lib/leadChips.ts");
  const t = (channel, sent_at) => ({ channel, sent_at });
  assert.deepEqual(L.channelNext([], "facebook"), { text: "No message yet.", button: "Write message" });
  assert.deepEqual(L.channelNext([t("facebook", "2026-12-10T12:00:00Z"), t("email", "2026-12-11T12:00:00Z")], "facebook"), { text: "Sent 10 Dec. Next: follow-up.", button: "Write follow-up" });
  assert.deepEqual(L.channelNext([t("linkedin", "2026-12-10T12:00:00Z")], "linkedin"), { text: "Sent 10 Dec. Next: first message.", button: "Write first message" });
  assert.deepEqual(L.channelNext([t("facebook", "2026-12-01T12:00:00Z"), t("facebook", "2026-12-10T12:00:00Z")], "facebook"), { text: "Sent 10 Dec. Next: last note.", button: "Write last note" });
  assert.equal(L.saidNoText({ stop_channel: "facebook", stop_date: "2026-12-12T09:00:00Z", stop_note: "Made-up note." }), "Said no on Facebook, 12 Dec. Made-up note.");
  assert.equal(L.saidNoText({ stop_date: "2026-12-12T09:00:00Z" }), "Do not contact since 12 Dec.");
  const social = src("components/SocialMessages.tsx"), prospects = src("pages/Prospects.tsx"), panel = src("components/tracker/LeadPanel.tsx") + src("components/tracker/ReplyStatus.tsx");
  assert.match(social, /Paused until/);
  assert.match(social, /channelNext\(/);
  assert.doesNotMatch(prospects + src("lib/tracker.ts"), /"Email status"/);
  assert.match(prospects, /stop_line/);
  assert.match(prospects, /saidNoText\(/);
  assert.match(panel, /Edit details/);
  assert.match(panel, /Where did they say no\?/);
});
