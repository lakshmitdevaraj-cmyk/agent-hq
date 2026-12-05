// Runs the whole test suite in two phases (run K): first every file that only uses rolled-back transactions, side by side; then the files
// that commit rows on dev (groups.json "serial"), one after another, so nothing counts shared rows while those are in flight.
//   node scripts/db/run-suite.mjs [--out DIR] [--parallel N] [--sequential] [--stats] [file ...]
// With file names it runs only those (same grouping). --sequential is the old way (everything one after another).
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
const sequential = flag("--sequential");
const stats = flag("--stats");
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
  child.stdout.on("data", (d) => { log.write(d); text += d; });
  child.stderr.on("data", (d) => { log.write(d); err += d; });
  child.on("close", (code) => {
    log.end();
    const n = (k) => Number(new RegExp(`^# ${k} (\\d+)`, "m").exec(text)?.[1] ?? 0);
    const failed = [...text.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((m) => m[1].slice(0, 90));
    const perFile = [...(err + text).matchAll(/^\s*(?:# )?bytes (\S+): (\d+)(?: CAP HIT)?/gm)].map((m) => [m[1], Number(m[2])]);
    done({ ...g, perFile, bytes: perFile.reduce((s, [, b]) => s + b, 0), code, ms: Date.now() - t0, tests: n("tests"), pass: n("pass"), fail: n("fail"), failed });
  });
});

const t0 = Date.now();
const results = [];
for (const phase of sequential ? groups.map((g) => [g]) : groups) results.push(...await Promise.all(phase.map(run))); // phases one after the other, a phase's groups together
const mb = (b) => `${(b / 1e6).toFixed(1)} MB`;
const mins = (ms) => `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`;
for (const r of results) console.log(`${r.name.padEnd(10)} ${r.files.length} files  tests ${r.tests}  pass ${r.pass}  fail ${r.fail}  ${mins(r.ms)}  exit ${r.code}  received ${mb(r.bytes ?? 0)}  log ${(statSync(join(out, `${r.name}.log`), { throwIfNoEntry: false })?.size ?? 0)} bytes`);
const failed = results.flatMap((r) => r.failed);
if (failed.length) console.log(`not ok:\n${[...new Set(failed)].map((f) => `  - ${f}`).join("\n")}`);
const top = results.flatMap((r) => r.perFile ?? []).sort((a, b) => b[1] - a[1]).slice(0, 15);
console.log(`data received from the database, by file (15 largest):\n${top.map(([f, b]) => `  ${mb(b).padStart(10)}  ${f}`).join("\n")}`);
console.log(`received ${mb(results.reduce((s, r) => s + (r.bytes ?? 0), 0))} in all (budget 150 MB)`);
console.log(`total ${mins(Date.now() - t0)}, tests ${results.reduce((s, r) => s + r.tests, 0)}, pass ${results.reduce((s, r) => s + r.pass, 0)}, fail ${results.reduce((s, r) => s + r.fail, 0)}; logs in ${out}`);
process.exit(results.some((r) => r.code !== 0 || r.fail) ? 1 : 0);
