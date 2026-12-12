// Sunday batch A1 + A2 end to end, alcance-test only: queues a ping and a screenshot cleanup, wakes InstaBox ONCE the new way
// (project alcance-test, a scratch folder on the box), and prints who took each job and when. No GitHub dispatch.
//   node scripts/runner/prove-drain.mjs '~/p7-proof'
// Prints job ids, kinds, statuses and times only. The InstaBox key is read from db/local/.env and never printed.
import "../db/equiv/ts-ext.mjs";
import { connect, localVar, PROJECT } from "../db/env.mjs";

if (PROJECT !== "alcance-test") throw new Error("this proof runs on alcance-test only");
const dir = process.argv[2] ?? "";
if (!/^~\/p7-[A-Za-z0-9-]{1,30}$/.test(dir)) throw new Error("give the scratch folder on the box, like ~/p7-proof");
const rj = await import("../../netlify/functions/lib/sql/runnerjobs.ts");
const { startRunner } = await import("../../netlify/functions/lib/runnerwake.ts");

const q = connect("dev", { direct: false });
try {
  const before = await q`select count(*)::int as n from runner_jobs where status in ('queued', 'running')`;
  console.log(`queued or running before: ${before[0].n}`);
  const a = await rj.enqueue(q, { kind: "ping", payload: { steps: 3 } });
  const b = await rj.enqueue(q, { kind: "screenshot_cleanup", payload: {} });
  console.log(`queued ${a.id} ping\nqueued ${b.id} screenshot_cleanup`);
  const env = { INSTABOX_API_KEY: localVar("INSTABOX_API_KEY"), INSTABOX_RUNNER_PROJECT: "alcance-test", INSTABOX_RUNNER_DIR: dir };
  const woke = await startRunner(q, a.id, { env });
  console.log(`one wake: instabox=${woke.instabox}`);
  let rows = [];
  for (let i = 0; i < 24; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    rows = await q`select id, kind, status, taken_by, attempts, created_at, started_at, finished_at, error from runner_jobs where id = any(${[a.id, b.id]}::uuid[]) order by started_at nulls last`;
    if (rows.every((r) => r.status === "done" || r.status === "failed")) break;
  }
  const t = (d) => (d ? d.toISOString().slice(11, 23) : "-");
  for (const r of rows) console.log(`${r.id} ${r.kind} status=${r.status} taken_by=${r.taken_by} attempts=${r.attempts} created=${t(r.created_at)} started=${t(r.started_at)} finished=${t(r.finished_at)} error=${r.error ?? "-"}`);
  if (!rows.every((r) => r.status === "done" && r.taken_by === "instabox")) process.exitCode = 1;
} finally { await q.end(); }
