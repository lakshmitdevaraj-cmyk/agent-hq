// P4 part B proof: queue ONE real `ping` job on alcance-test and wake a runner for it, for real.
//   node scripts/runner/prove-wake.mjs instabox     -> the app's InstaBox call (one exec on the machine)
//   node scripts/runner/prove-wake.mjs github       -> the app's GitHub dispatch (InstaBox deliberately not asked)
// A ping job writes progress and reads no lead data. Prints only the job id, status, who took it and seconds. Never a key.
import "../db/equiv/ts-ext.mjs";
import { localVar } from "../db/env.mjs";
const which = process.argv[2];
if (!["instabox", "github"].includes(which)) { console.error("usage: prove-wake.mjs instabox|github"); process.exit(2); }
process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
const env = { INSTABOX_API_KEY: which === "instabox" ? localVar("INSTABOX_API_KEY") : "", GITHUB_DISPATCH_TOKEN: localVar("GITHUB_DISPATCH_TOKEN"), GITHUB_REPO: localVar("GITHUB_REPO"), GITHUB_WORKFLOW_FILE: localVar("GITHUB_WORKFLOW_FILE") };
const { db, closeDb } = await import("../../netlify/functions/lib/db/client.ts");
const { enqueue, list } = await import("../../netlify/functions/lib/sql/runnerjobs.ts");
const { startRunner } = await import("../../netlify/functions/lib/runnerwake.ts");
const t0 = Date.now(), secs = () => ((Date.now() - t0) / 1000).toFixed(1);
try {
  const job = await enqueue(db(), { kind: "ping", payload: { steps: 5 } });
  console.log(`job ${job.id} queued`);
  const r = await startRunner(db(), job.id, { env });
  console.log(`wake answer after ${secs()} s: instabox=${r.instabox} github=${r.github ?? "-"}`);
  for (let i = 0; i < 40; i++) {
    const [j] = await list(db(), { ids: [job.id] });
    if (["done", "failed"].includes(j.status)) { console.log(`job ${j.status} after ${secs()} s, taken_by=${j.taken_by}, progress=${j.progress_done}/${j.progress_total}, error=${j.error ?? "-"}`); break; }
    if (i === 39) console.log(`still ${j.status} after ${secs()} s`);
    await new Promise((r) => setTimeout(r, 5000));
  }
} finally { await closeDb(); }
