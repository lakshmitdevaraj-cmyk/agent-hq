// Downloads the log of the latest runner run on GitHub and scans each line for anything that must not be public. Prints only counts
// and the lines that start with "event=" (job ids, kinds, counts, codes). Never the token, never other log text.
import "../db/equiv/ts-ext.mjs";
import { localVar } from "../db/env.mjs";
const { leaks } = await import("../../runner/log.ts");
const t = localVar("GITHUB_DISPATCH_TOKEN"), r = localVar("GITHUB_REPO");
const h = { Authorization: "Bearer " + t, Accept: "application/vnd.github+json", "User-Agent": "alcance-runner" };
const runs = await (await fetch(`https://api.github.com/repos/${r}/actions/runs?per_page=1`, { headers: h })).json();
const run = runs.workflow_runs?.[0];
const jobs = await (await fetch(`https://api.github.com/repos/${r}/actions/runs/${run.id}/jobs`, { headers: h })).json();
const job = jobs.jobs[0];
const log = await (await fetch(`https://api.github.com/repos/${r}/actions/jobs/${job.id}/logs`, { headers: h, redirect: "follow" })).text();
const lines = log.split("\n").map((l) => l.replace(/^\S+Z\s/, ""));
const mine = lines.filter((l) => /^event=/.test(l));
console.log(`run ${run.id} ${run.conclusion}; log lines ${lines.length}; runner lines ${mine.length}`);
for (const l of mine) console.log("  " + l, leaks(l).length ? "  <-- LEAK " + leaks(l).join(",") : "");
const bad = mine.filter((l) => leaks(l).length);
console.log(bad.length ? `LEAKS in ${bad.length} runner lines` : "runner lines: clean");
