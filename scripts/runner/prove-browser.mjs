// P4 part C3 proof: ONE real browser_check job (real Apify, real credit) on public websites that are not leads, run on InstaBox.
//   node scripts/runner/prove-browser.mjs run url1 url2 url3   -> makes a throwaway test campaign with one row per URL, queues ONE job,
//                                                                 wakes InstaBox, waits, prints the result per site (status, reason, bytes)
//   node scripts/runner/prove-browser.mjs clean                -> deletes the throwaway campaign, its rows, pictures and the job
// Rows hold only the public URL and a placeholder name ("Proof site N"). Prints no page text. Never a key.
import "../db/equiv/ts-ext.mjs";
import { localVar } from "../db/env.mjs";
const [mode, ...urls] = process.argv.slice(2);
if (!["run", "clean"].includes(mode)) { console.error("usage: prove-browser.mjs run <url> <url> <url> | clean"); process.exit(2); }
process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
const CID = "p4-apify-proof";
const { db, closeDb } = await import("../../netlify/functions/lib/db/client.ts");
const sql = db();
try {
  if (mode === "clean") {
    await sql`delete from lead_screenshots where campaign_id = ${CID}`;
    await sql`delete from campaign_jobs where campaign_id = ${CID}`;
    await sql`delete from runner_jobs where kind = 'browser_check' and payload->>'campaign_id' = ${CID}`;
    await sql`delete from leads where campaign_id = ${CID}`;
    await sql`delete from campaigns where id = ${CID}`;
    console.log("proof campaign removed");
  } else {
    if (urls.length < 1 || urls.length > 3 || !urls.every((u) => /^https:\/\/[a-z0-9.-]+\/?$/i.test(u))) { console.error("give 1 to 3 plain https site addresses"); process.exit(2); }
    const { enqueue, list } = await import("../../netlify/functions/lib/sql/runnerjobs.ts");
    const { startRunner } = await import("../../netlify/functions/lib/runnerwake.ts");
    await sql`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
              values (${CID}, ${CID}, 'Apify proof (throwaway)', 'proof', 'none', 'US', 'America/Chicago', true, 'none', now(), now(), '{}') on conflict (id) do nothing`;
    for (const [i, u] of urls.entries()) {
      await sql`insert into leads (id, campaign_id, blob_key, name, website, category, created_at, stop_state, is_test, site_check, data)
                values (${`p4ap-${i + 1}`}, ${CID}, ${`p4ap-${i + 1}`}, ${`Proof site ${i + 1}`}, ${u}, 'Proof', now(), 'none', false, ${sql.json({ needs_browser: true, via: "raw" })}, '{}')
                on conflict (id) do update set website = excluded.website, site_check = excluded.site_check`;
    }
    await sql`delete from lead_screenshots where campaign_id = ${CID}`;
    const env = { INSTABOX_API_KEY: localVar("INSTABOX_API_KEY"), GITHUB_DISPATCH_TOKEN: "", GITHUB_REPO: "", GITHUB_WORKFLOW_FILE: "" };
    const t0 = Date.now(), secs = () => ((Date.now() - t0) / 1000).toFixed(1);
    const job = await enqueue(sql, { kind: "browser_check", payload: { campaign_id: CID } });
    console.log(`job ${job.id} queued`);
    const r = await startRunner(sql, job.id, { env });
    console.log(`wake answer after ${secs()} s: instabox=${r.instabox}`);
    for (let i = 0; i < 90; i++) {
      const [j] = await list(sql, { ids: [job.id] });
      if (["done", "failed"].includes(j.status)) {
        console.log(`job ${j.status} after ${secs()} s, taken_by=${j.taken_by}, progress=${j.progress_done}/${j.progress_total}, error=${j.error ?? "-"}`); break;
      }
      if (i === 89) console.log(`still ${j.status} after ${secs()} s`);
      await new Promise((res) => setTimeout(res, 5000));
    }
    const rows = await sql`select lead_id, status, reason, bytes from lead_screenshots where campaign_id = ${CID} order by lead_id`;
    for (const x of rows) console.log(`${x.lead_id}: ${x.status}${x.reason ? ` (${x.reason})` : ""}${x.bytes ? `, ${x.bytes} bytes` : ""}`);
    const ok = rows.filter((x) => x.status === "ok");
    if (ok.length) { const avg = Math.round(ok.reduce((a, x) => a + x.bytes, 0) / ok.length); console.log(`average picture ${avg} bytes; 100 leads = ${(avg * 100 / 1e6).toFixed(1)} MB`); }
  }
} finally { await closeDb(); }
