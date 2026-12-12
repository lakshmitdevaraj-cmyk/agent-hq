// P4 part D real proof: the Gemini backup writer on ONE made-up test lead on alcance-test, run on InstaBox (real Gemini, real quota).
//   PROOF_EMAIL=<her own address> node scripts/runner/prove-writer.mjs run   -> seeds the lead, queues write_email (4 steps) and write_social
//                                       (facebook, follow_up_email), wakes InstaBox until each is done, writes the report file, counts Gemini calls
//   node scripts/runner/prove-writer.mjs clean                              -> deletes the test lead, campaign, drafts, social record and jobs
// The address comes from the environment at run time and is never written to the repo; the report masks it. Nothing is ever sent.
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import "../db/equiv/ts-ext.mjs";
import { localVar } from "../db/env.mjs";
const mode = process.argv[2];
if (!["run", "clean"].includes(mode)) { console.error("usage: prove-writer.mjs run | clean"); process.exit(2); }
process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
const CID = "p4-gemini-proof", LID = "p4gp-1";
const { db, closeDb } = await import("../../netlify/functions/lib/db/client.ts");
const sql = db();
const mask = (e) => e.replace(/^(.).*(@.*)$/, "$1***$2");
try {
  if (mode === "clean") {
    await sql`delete from emails where campaign_id = ${CID}`;
    await sql`delete from social_messages where campaign_id = ${CID}`;
    await sql`delete from runner_jobs where payload->>'campaign_id' = ${CID}`;
    await sql`delete from lead_social_links where lead_id = ${LID}`;
    await sql`delete from leads where campaign_id = ${CID}`;
    await sql`delete from campaigns where id = ${CID}`;
    const left = await sql`select (select count(*) from emails where campaign_id = ${CID}) e, (select count(*) from leads where campaign_id = ${CID}) l, (select count(*) from campaigns where id = ${CID}) c, (select count(*) from social_messages where campaign_id = ${CID}) s`;
    console.log("test lead removed; rows left:", JSON.stringify(left[0]));
  } else {
    const email = process.env.PROOF_EMAIL;
    if (!email || !/^[^@\s]+@[^@\s]+$/.test(email)) { console.error("set PROOF_EMAIL to your own address"); process.exit(2); }
    const { enqueue, list } = await import("../../netlify/functions/lib/sql/runnerjobs.ts");
    const { startRunner } = await import("../../netlify/functions/lib/runnerwake.ts");
    await sql`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
              values (${CID}, ${CID}, 'Gemini proof (throwaway)', 'plumber', 'Katy, TX', 'US', 'America/Chicago', true, 'Proof Sender', now(), now(), '{}') on conflict (id) do nothing`;
    await sql`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, address, reviews_count, created_at, stop_state, site_check, data)
              values (${LID}, ${CID}, ${LID}, 'Brightwater Plumbing Co', ${email}, ${email.toLowerCase()}, 'Plumber', '12 Example Lane, Katy, TX 77449', 24, now(), 'none', ${sql.json({ real_trade: "plumbing" })}, '{}')
              on conflict (id) do nothing`;
    await sql`insert into lead_social_links (lead_id, kind, url, source) values (${LID}, 'facebook', 'https://www.facebook.com/brightwaterplumbingproof', 'manual') on conflict do nothing`;
    const env = { INSTABOX_API_KEY: localVar("INSTABOX_API_KEY"), GITHUB_DISPATCH_TOKEN: "", GITHUB_REPO: "", GITHUB_WORKFLOW_FILE: "" };
    const t0 = Date.now(), secs = () => ((Date.now() - t0) / 1000).toFixed(0);
    const runJob = async (kind, payload) => {
      const job = await enqueue(sql, { kind, payload: { campaign_id: CID, lead_id: LID, ...payload } });
      console.log(`${kind} job queued`);
      let j;
      for (let wake = 0; wake < 6; wake++) {
        const r = await startRunner(sql, job.id, { env });
        console.log(`  wake ${wake + 1} (${secs()} s): instabox=${r.instabox}`);
        for (let i = 0; i < 36; i++) { // up to 3 minutes per wake
          [j] = await list(sql, { ids: [job.id] });
          if (["done", "failed", "paused"].includes(j.status)) break;
          await new Promise((res) => setTimeout(res, 5000));
        }
        if (["done", "failed", "paused"].includes(j.status)) break;
      }
      console.log(`  ${kind}: ${j.status}, taken_by=${j.taken_by}, progress=${j.progress_done}/${j.progress_total}, error=${j.error ?? "-"} (${secs()} s)`);
      return j;
    };
    const je = await runJob("write_email", { framework: "four-step" });
    const js = await runJob("write_social", { channel: "facebook", type: "follow_up_email" });
    const em = await sql`select step, subject, body_text, review_status, review_reasons, written_by, written_model, data from emails where campaign_id = ${CID} and lead_id = ${LID} order by step`;
    const so = await sql`select step_key, body, review_status, review_reasons, data from social_messages where campaign_id = ${CID} and lead_id = ${LID} order by step`;
    const emailCalls = em.reduce((a, r) => a + (r.data?.retried ? 2 : 1), 0);
    const socialCalls = so.reduce((a, r) => a + Number(r.data?.gemini_calls ?? r.data?.record?.gemini_calls ?? 0), 0);
    const L = [`# Part D: real Gemini proof (7 Dec 2026)`, ``, `Made-up lead "Brightwater Plumbing Co" on alcance-test, address ${mask(email)}, run on InstaBox. Nothing was sent. The test lead is deleted afterwards.`, ``,
      `- write_email (four-step): ${je.status}, ${em.length} drafts, taken by ${je.taken_by}`, `- write_social (facebook, follow_up_email): ${js.status}, ${so.length} message(s), taken by ${js.taken_by}`,
      `- Gemini calls: emails ${emailCalls} (4 drafts + one per retry), social ${socialCalls || "see note"}; total ${emailCalls + socialCalls}`, ``];
    for (const r of em) L.push(`## Email ${r.step}: ${r.review_status}${r.review_reasons?.length ? "" : " (no reasons)"}`, `Model: ${r.written_model}; retried: ${r.data?.retried}; words: ${r.data?.words}`, `Subject: ${r.subject}`, ``, r.body_text, ``, ...(r.review_reasons ?? []).map((x) => `- check: ${x}`), ``);
    for (const r of so) L.push(`## Social ${r.step_key}: ${r.review_status}`, ``, r.body, ``, ...(r.review_reasons ?? []).map((x) => `- check: ${x}`), ``);
    writeFileSync(join(homedir(), "Documents/ShiftForge HQ/p4-reports/partD-gemini-proof.md"), L.join("\n"));
    console.log(`emails: ${em.map((r) => `${r.step}=${r.review_status}`).join(" ")}; social: ${so.map((r) => r.review_status).join(" ") || "none"}; Gemini calls: emails ${emailCalls}, social ${socialCalls}`);
  }
} finally { await closeDb(); }
