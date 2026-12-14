// Runs the whole test suite in two phases (run K): first every file that only uses rolled-back transactions, side by side; then the files
// that commit rows on dev (groups.json "serial"), one after another, so nothing counts shared rows while those are in flight.
//   npm run test:full                     (the whole suite; about 45 to 55 minutes on InstaBox)
//   npm run test:area -- file [file ...]  (only those files, same grouping)
//   npm run test:box                      (the whole suite on InstaBox; npm run test:full refuses to run on the Mac unless --local)
//   (database files named on the command line are refused on the Mac unless --local: use npm run test:box -- --area <files>)
//   node scripts/db/run-suite.mjs [--out DIR] [--local] [--parallel N] [--serial] [--max-minutes N] [--stats] [--area] [file ...]
// Everything one after another (--serial) took over 2 hours on 8 Dec 2026, so it is refused for the whole suite unless --serial is
// given (--sequential is the old name and is refused too). A run that passes 60 minutes is stopped (--max-minutes) with the slowest files.
// Each group's TAP goes to DIR/<group>.log (capped by test/quiet.mjs); this prints one summary and exits 1 on any failure.
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, mkdirSync, createWriteStream, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : dflt; };
const flag = (name) => { const i = args.indexOf(name); if (i >= 0) args.splice(i, 1); return i >= 0; };
const out = resolve(opt("--out", join(process.env.TMPDIR || "/tmp", `suite-${Date.now()}`)));
const width = Number(opt("--parallel", 6));
const oldName = flag("--sequential");
const serialFlag = flag("--serial");
const sequential = serialFlag;
const area = flag("--area");
const local = flag("--local");
const maxMin = Number(opt("--max-minutes", 60)); // measured on InstaBox 12 Dec 2026: 44 min for the whole suite (more files since 8 Dec), plus room
const stats = flag("--stats");
const EXPECTED = "about 45 to 55 minutes for the whole suite on InstaBox (side by side, then the files that commit rows, one after another); stops by itself at 60";
const refuse = (msg) => { console.error(`run-suite: ${msg}`); process.exit(2); };
if (oldName) refuse("--sequential is the slow way and its name is retired. Use --serial if you really mean one file after another (the 8 Dec run that way took over 2 hours).");
if (area && !args.length) refuse("test:area needs file names: npm run test:area -- scripts/db/test/<file>.test.mjs");
if (!args.length && width === 1 && !serialFlag) refuse("--parallel 1 would run every file one at a time. Add --serial if you really want that.");
if (!area && !args.length && !local && !process.env.ALCANCE_TEST_BOX) refuse("the whole suite does not fit 25 minutes from this Mac (Neon is far away). Run: npm run test:box   (add --local only if you really mean to run it here).");
// 10 Dec: a file under scripts/db/ touches the database, and Neon is far from this Mac (a lane did not finish in 25 minutes). Named database files run on InstaBox.
const dbNamed = args.map((a) => a.replace(/^\.\//, "")).filter((a) => a.startsWith("scripts/db/"));
if (dbNamed.length && !local && !process.env.ALCANCE_TEST_BOX) refuse(`${dbNamed.length} of these files touch the database and do not run from this Mac (${dbNamed.slice(0, 3).join(", ")}${dbNamed.length > 3 ? ", ..." : ""}). Nothing was run. Please use: npm run test:box -- --area <files>   (add --local only if you really mean to run them here; screen tests under scripts/ui/test run here as they are).`);
mkdirSync(out, { recursive: true });

const all = ["scripts/db/test", "scripts/ui/test"].flatMap((d) => readdirSync(join(root, d)).filter((f) => f.endsWith(".test.mjs")).sort().map((f) => `${d}/${f}`));
const files = args.length ? args.map((a) => a.replace(/^\.\//, "")) : all;
const cfg = JSON.parse(readFileSync(join(root, "scripts/db/test/groups.json"), "utf8"));
const serialSet = new Set(cfg.serial);
const laneOf = new Map(Object.entries(cfg.lanes ?? {}).flatMap(([n, fs]) => fs.map((f) => [f, n])));
const groups = sequential
  ? [{ name: "sequential", files, concurrency: 1 }]
  : [
    // phase 1 (at the same time): the free files wide, and one serial lane per hot shared row
    [{ name: "parallel", files: files.filter((f) => !serialSet.has(f) && !laneOf.has(f)), concurrency: width },
      ...Object.keys(cfg.lanes ?? {}).map((n) => ({ name: `lane-${n}`, files: files.filter((f) => laneOf.get(f) === n), concurrency: cfg.laneConcurrency?.[n] ?? 1 }))],
    // phase 2: files that commit rows
    [{ name: "serial", files: files.filter((f) => serialSet.has(f)), concurrency: 1 }],
  ];

const preload = join(root, "scripts/db/test/quiet.mjs");
const run = (g) => new Promise((done) => {
  if (!g.files.length) return done({ ...g, code: 0, ms: 0, tests: 0, pass: 0, fail: 0, failed: [] });
  const log = createWriteStream(join(out, `${g.name}.log`));
  const t0 = Date.now();
  const child = spawn(process.execPath, ["--import", preload, "--test", "--test-reporter=tap", `--test-concurrency=${g.concurrency}`, ...g.files], {
    cwd: root, env: { ...process.env, ...(stats ? { TEST_STATS: "1" } : {}) }, stdio: ["ignore", "pipe", "pipe"],
  });
  let text = "", err = "";
  children.add(child);
  const reg = { name: g.name, done: false, text: () => text };
  liveGroups.push(reg);
  child.stdout.on("data", (d) => { log.write(d); text += d; });
  child.stderr.on("data", (d) => { log.write(d); err += d; });
  child.on("close", (code) => {
    reg.done = true; children.delete(child);
    log.end();
    const n = (k) => Number(new RegExp(`^# ${k} (\\d+)`, "m").exec(text)?.[1] ?? 0);
    const failed = [...text.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((m) => m[1].slice(0, 90));
    const perFile = [...(err + text).matchAll(/^\s*(?:# )?bytes (\S+): (\d+)(?: CAP HIT)?/gm)].map((m) => [m[1], Number(m[2])]);
    done({ ...g, perFile, bytes: perFile.reduce((s, [, b]) => s + b, 0), code, ms: Date.now() - t0, tests: n("tests"), pass: n("pass"), fail: n("fail"), failed });
  });
});

const t0 = Date.now();
console.log(`run-suite: ${files.length} files. Expected time: ${args.length ? "a few minutes for a small set" : EXPECTED}${sequential ? " (--serial: far longer, one file at a time)" : ""}.`);
const results = [];
const children = new Set();
let timedOut = false;
// Each test process prints "time <file>: <ms>" as it exits (test/bytes.mjs); in the TAP it shows as a "#" comment line.
const fileTimes = (text) => [...text.matchAll(/^\s*(?:# )?time (\S+\.test\.mjs): (\d+)/gm)].map((m) => [m[1], Number(m[2])]);
// The limit is read off the clock: a timer alone counts only the time the machine was running, so a paused box was never stopped (12 Dec).
const started = Date.now();
const limit = setInterval(() => {
  if (timedOut || Date.now() - started < maxMin * 60000) return;
  timedOut = true;
  const live = results.length;
  const rows = [];
  for (const g of liveGroups) rows.push(...fileTimes(g.text()).map(([f, ms]) => [f, ms]));
  rows.sort((a, b) => b[1] - a[1]);
  console.error(`\nrun-suite: STOPPED at ${maxMin} minutes (the whole suite should take about 45 to 55). Do not start it again the slow way: find the slow file.`);
  console.error(`Slowest finished files so far:\n${rows.slice(0, 10).map(([f, ms]) => `  ${(ms / 1000).toFixed(0).padStart(6)} s  ${f}`).join("\n") || "  (none had finished)"}`);
  const done = new Set(rows.map(([f]) => f));
  const open = files.filter((f) => !done.has(f.split("/").pop()));
  console.error(`Not reported as finished (${open.length}): ${open.slice(0, 30).join(", ") || "-"}${open.length > 30 ? ", ..." : ""}`);
  console.error(`Still running: ${liveGroups.filter((g) => !g.done).map((g) => g.name).join(", ") || "-"}. Logs in ${out}. Stopped runs can leave committed rows on dev: if the next run fails on a duplicate key, run access-sql alone.`);
  for (const c of children) c.kill("SIGTERM");
  setTimeout(() => process.exit(3), 1500).unref();
}, Math.min(5000, maxMin * 30000));
limit.unref?.();
const liveGroups = [];
for (const phase of sequential ? groups.map((g) => [g]) : groups) { if (timedOut) break; results.push(...await Promise.all(phase.map(run))); } // phases one after the other, a phase's groups together
clearInterval(limit);
if (timedOut) process.exit(3);
const mb = (b) => `${(b / 1e6).toFixed(1)} MB`;
const mins = (ms) => `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`;
for (const r of results) console.log(`${r.name.padEnd(10)} ${r.files.length} files  tests ${r.tests}  pass ${r.pass}  fail ${r.fail}  ${mins(r.ms)}  exit ${r.code}  received ${mb(r.bytes ?? 0)}  log ${(statSync(join(out, `${r.name}.log`), { throwIfNoEntry: false })?.size ?? 0)} bytes`);
const failed = results.flatMap((r) => r.failed);
if (failed.length) console.log(`not ok:\n${[...new Set(failed)].map((f) => `  - ${f}`).join("\n")}`);
const slow = results.flatMap((r) => fileTimes(r.files.length ? readFileSync(join(out, `${r.name}.log`), "utf8") : "")).sort((a, b) => b[1] - a[1]).slice(0, 5);
if (slow.length) console.log(`slowest files:\n${slow.map(([f, ms]) => `  ${(ms / 1000).toFixed(0).padStart(6)} s  ${f}`).join("\n")}`);
const top = results.flatMap((r) => r.perFile ?? []).sort((a, b) => b[1] - a[1]).slice(0, 15);
console.log(`data received from the database, by file (15 largest):\n${top.map(([f, b]) => `  ${mb(b).padStart(10)}  ${f}`).join("\n")}`);
console.log(`received ${mb(results.reduce((s, r) => s + (r.bytes ?? 0), 0))} in all (budget 150 MB)`);
console.log(`total ${mins(Date.now() - t0)}, tests ${results.reduce((s, r) => s + r.tests, 0)}, pass ${results.reduce((s, r) => s + r.pass, 0)}, fail ${results.reduce((s, r) => s + r.fail, 0)}; logs in ${out}`);
process.exit(results.some((r) => r.code !== 0 || r.fail) ? 1 : 0);
