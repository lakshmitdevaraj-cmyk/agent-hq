// npm run test:box: runs the test suite on InstaBox `shiftforge`, where Neon is close (the whole suite takes 10 to 15 minutes there,
// and does not fit 25 minutes from the Mac).
//   npm run test:box                              -> bring the box to the current commit, start `npm run test:full` there in the background
//   npm run test:box -- --area scripts/db/test/x.test.mjs   -> the same for only those files (a short proof)
//   npm run test:box -- --rehearse                -> the go-live dress rehearsal (scripts/db/rehearse.mjs) on the box, in the background, log rehearsal-<stamp>.log
//   npm run test:box -- --read [log name]         -> print the end of the newest (or named) log on the box
// Before a run starts it takes an InstaBox activity lease (boxlease.mjs) so the box cannot pause under it; --read releases it
// once the log has ended, otherwise it expires by itself after an hour.
// The key INSTABOX_API_KEY is read from db/local/.env, goes only in the request header, and is never printed or logged.
// The box is brought to origin/<branch> exactly (git reset --hard; untracked and ignored files such as db/local/.env stay).
import { execFileSync } from "node:child_process";
import { localVar } from "./env.mjs";
import { startWithLease, releaseIfDone, taskFor } from "./boxlease.mjs";

const BASE = "https://api.instabox.sh";
const MACHINE = process.env.INSTABOX_MACHINE || "shiftforge";
const DIR = "~/agent-hq";
const args = process.argv.slice(2);
const read = args.indexOf("--read");
const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const key = localVar("INSTABOX_API_KEY");
if (!key) { console.error("test:box: INSTABOX_API_KEY is not in db/local/.env (type it there yourself)."); process.exit(2); }
const headers = { "X-API-Key": key, "Content-Type": "application/json" };

async function machineId() {
  const r = await fetch(`${BASE}/v1/machines`, { headers, signal: AbortSignal.timeout(20_000) });
  if (r.status !== 200) throw new Error(`InstaBox machine list answered ${r.status}`);
  const j = await r.json();
  const arr = Array.isArray(j) ? j : j.machines ?? j.items ?? [];
  const m = arr.find((x) => x.name === MACHINE);
  if (!m?.id) throw new Error(`no machine named ${MACHINE}`);
  return String(m.id);
}
async function exec(id, cmd, ms = 90_000) {
  const r = await fetch(`${BASE}/v1/machines/${encodeURIComponent(id)}/exec`, { method: "POST", headers, body: JSON.stringify({ cmd }), signal: AbortSignal.timeout(ms) });
  const text = await r.text();
  return { status: r.status, text: text.replaceAll(key, "[key]") };
}
async function request(method, path, body) {
  const r = await fetch(`${BASE}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(60_000) });
  return { status: r.status, text: (await r.text()).replaceAll(key, "[key]") };
}
const show = (r) => { try { const j = JSON.parse(r.text); return String(j.stdout ?? j.output ?? j.result ?? r.text).trim(); } catch { return r.text.trim(); } };

try {
  const id = await machineId();
  if (read >= 0) {
    const name = args[read + 1];
    const cmd = name ? `tail -n 40 ${DIR}/../${name.replace(/[^A-Za-z0-9._-]/g, "")}` : `f=$(ls -t ~/suite-*.log | head -1); echo "log: $f"; tail -n 40 "$f"`;
    const r = await exec(id, cmd);
    console.log(r.status === 200 ? show(r) : `read answered ${r.status}: ${r.text.slice(0, 300)}`);
    const text = r.status === 200 ? show(r) : "";
    const log = name ?? /^log: .*?((?:suite|rehearsal)-\d+\.log)/m.exec(text)?.[1];
    if (log && (await releaseIfDone({ request, id, log, text }))) console.log(`lease ${taskFor(log)} released: the box may pause again once idle`);
    process.exit(r.status === 200 ? 0 : 1);
  }
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  if (!/^[A-Za-z0-9._\/-]{1,80}$/.test(branch)) throw new Error("odd branch name");
  const local = git("rev-parse", "--short", "HEAD");
  const ahead = git("rev-list", "--count", `origin/${branch}..HEAD`);
  if (ahead !== "0") { console.error(`test:box: ${ahead} commit(s) on ${branch} are not pushed, so the box cannot get them. Push first.`); process.exit(2); }
  if (git("status", "--porcelain", "--untracked-files=no")) console.error("test:box: note: you have uncommitted changes; the box tests the pushed commit, not them.");
  const area = args.indexOf("--area");
  const files = area >= 0 ? args.slice(area + 1).filter((f) => /^[A-Za-z0-9._\/-]+$/.test(f)) : [];
  if (area >= 0 && !files.length) throw new Error("--area needs file names");
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const rehearse = args.includes("--rehearse");
  const log = rehearse ? `rehearsal-${stamp}.log` : `suite-${stamp}.log`;
  const run = rehearse ? "node scripts/db/rehearse.mjs ~/agent-hq-backups/p1-2026-11-26" : area >= 0 ? `npm run test:area -- ${files.join(" ")}` : "npm run test:full";
  const cmd = `cd ${DIR} && git fetch -q origin +refs/heads/${branch}:refs/remotes/origin/${branch} && git checkout -q -B ${branch} origin/${branch} && git reset -q --hard origin/${branch} && echo "box is on commit $(git rev-parse --short HEAD)" && ` +
    `(ALCANCE_TEST_BOX=1 nohup setsid ${run} > ~/${log} 2>&1 < /dev/null & echo started)`;
  const needMinutes = rehearse || area < 0 ? 70 : 30;
  const r = await startWithLease({ request, id, task: taskFor(log), needMinutes, start: () => exec(id, cmd) });
  console.log(`lease ${taskFor(log)}: the box cannot pause for idleness for the next hour`);
  console.log(`this Mac: commit ${local} on ${branch} (pushed)`);
  console.log(r.status === 200 ? show(r) : `exec answered ${r.status}: ${r.text.slice(0, 300)}`);
  if (r.status !== 200) process.exit(1);
  const onBox = /box is on commit (\w+)/.exec(show(r))?.[1];
  if (onBox !== local) { console.error(`test:box: the box is on ${onBox ?? "an unknown commit"}, not ${local}. The run it started tests the wrong code: ignore its log.`); process.exit(1); }
  console.log(`running on ${MACHINE}: ${run}\nthe log is ~/${log} on the box. Read it once when the run should be over:\n  npm run test:box -- --read ${log}`);
} catch (e) {
  console.error(`test:box: ${String(e.message).replaceAll(key, "[key]")}`);
  process.exit(1);
}
