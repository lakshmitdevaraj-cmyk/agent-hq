// Shows the last GitHub Actions runs of the runner repo (status and step names only; never logs, never the token).
import { localVar } from "../db/env.mjs";
const t = localVar("GITHUB_DISPATCH_TOKEN"), r = localVar("GITHUB_REPO");
const gh = async (p) => { const x = await fetch("https://api.github.com" + p, { headers: { Authorization: "Bearer " + t, Accept: "application/vnd.github+json", "User-Agent": "alcance-runner" } }); return { s: x.status, j: await x.json().catch(() => ({})) }; };
const runs = await gh(`/repos/${r}/actions/runs?per_page=${Number(process.argv[2]) || 3}`);
console.log("runs", runs.s);
for (const x of runs.j.workflow_runs ?? []) {
  console.log(x.id, x.name, x.event, x.status, x.conclusion, x.created_at);
  const jobs = await gh(`/repos/${r}/actions/runs/${x.id}/jobs`);
  for (const j of jobs.j.jobs ?? []) { console.log(" job", j.name, j.status, j.conclusion); for (const s of j.steps ?? []) console.log("   step", s.name, s.status, s.conclusion); }
}
