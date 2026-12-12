// Run J section 4: times followups.list and the Lead tracker side panel (outreach.tracker.lead) on Neon dev, and writes a
// digest of the follow-ups list (counts and a hash of the rows) so "before" and "after" can be compared. Every call runs in a
// transaction that is rolled back. Prints no names, ids or addresses.
// Run: node scripts/db/bench-runj.mjs [out.json]
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { openNew } from "./equiv/new-path.mjs";
const n = openNew("dev");
const fu = await import("../../netlify/functions/lib/sql/followups.ts");
const tr = await import("../../netlify/functions/lib/sql/tracker.ts");
const NOW = new Date(process.env.BENCH_NOW ?? "2026-12-04T15:00:00Z");
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const runs = Number(process.env.BENCH_RUNS) || 3;
async function timeIt(fn) { const ms = []; let out; for (let i = 0; i < runs; i++) { const t = performance.now(); out = await fn(); ms.push(Math.round(performance.now() - t)); } return { ms, median: med(ms), out }; }
try {
  const list = await timeIt(() => n.callWrite((tx) => fu.runFollowupAction(tx, "followups.list", {}, { now: () => NOW })));
  const rows = list.out.rows.map((r) => [r.lead_id, r.channel, r.step_key, r.due_date, r.bucket, r.stopped_reason ?? "", r.days_late, r.last_sent_at ?? "", r.review_status ?? ""].join("|")).sort();
  const digest = { counts: list.out.counts, rows: rows.length, hash: createHash("sha256").update(rows.join("\n")).digest("hex").slice(0, 16) };
  console.log("followups.list ms:", list.ms, "median", list.median);
  console.log("digest:", JSON.stringify(digest));
  // the usual case after this change: the marker exists, nothing changed, so the second list in a transaction reads stored rows
  const warm = [];
  let warmOut;
  for (let i = 0; i < runs; i++) await n.callWrite(async (tx) => {
    await fu.runFollowupAction(tx, "followups.list", {}, { now: () => NOW });
    const t = performance.now(); warmOut = await fu.runFollowupAction(tx, "followups.list", {}, { now: () => NOW }); warm.push(Math.round(performance.now() - t));
  });
  const wrows = warmOut.rows.map((r) => [r.lead_id, r.channel, r.step_key, r.due_date, r.bucket, r.stopped_reason ?? "", r.days_late, r.last_sent_at ?? "", r.review_status ?? ""].join("|")).sort();
  console.log("followups.list (marker set, nothing changed) ms:", warm, "median", med(warm), "same hash:", createHash("sha256").update(wrows.join("\n")).digest("hex").slice(0, 16) === digest.hash);
  const some = await n.call((tx) => tx`select id from leads where merged_into is null order by created_at desc limit 1`);
  const panel = await timeIt(() => n.call((tx) => tr.runTrackerAction(tx, "outreach.tracker.lead", { id: some[0].id, lead_id: some[0].id }, {})));
  console.log("tracker.lead ms:", panel.ms, "median", panel.median);
  const net = await timeIt(() => n.call((tx) => tx`select 1`));
  console.log("one round trip (select 1) ms:", net.ms);
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify({ digest, followups_ms: list.ms, followups_warm_ms: warm, panel_ms: panel.ms, rtt_ms: net.ms }, null, 1));
} finally { await n.close(); }
