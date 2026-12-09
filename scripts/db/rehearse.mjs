// Dress rehearsal of the go-live database steps (P4 part G), on InstaBox: `npm run test:box -- --rehearse`.
// It runs the REAL go-live commands (check, verify-export, decide, migrate, import, counts) against a scratch DATABASE of alcance-test that
// it creates, so nothing in the database the tests use is touched, times each one, then drops it.
//   node scripts/db/rehearse.mjs <export folder>
// Only counts and times are printed. The project is always alcance-test (the --project flag is not accepted here, and ALCANCE_SCHEMA is refused on alcance-live).
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { connect, PROJECT } from "./env.mjs";

const folder = process.argv[2];
if (!folder) throw new Error("usage: node scripts/db/rehearse.mjs <export folder>");
if (PROJECT !== "alcance-test") throw new Error("the rehearsal runs on alcance-test only");
const root = fileURLToPath(new URL("../../", import.meta.url));
const dbName = `rehearsal_${new Date().toISOString().replace(/\D/g, "").slice(0, 12)}`;
const rows = [];
const mmss = (ms) => `${Math.floor(ms / 60000)} min ${String(Math.round((ms % 60000) / 1000)).padStart(2, "0")} s`;

function step(name, args, env = {}) {
  const t0 = Date.now();
  const r = spawnSync("node", args, { cwd: root, env: { ...process.env, ...env }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const ms = Date.now() - t0;
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  rows.push({ step: name, command: `node ${args.join(" ")}`, time: mmss(ms), ms, exit: r.status });
  console.log(`${name}: exit ${r.status}, ${mmss(ms)}`);
  return { ok: r.status === 0, out };
}

const sql = connect("dev");
const publicState = async () => {
  const t = await sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`;
  const [m] = await sql`select count(*)::int as n from public.schema_migrations`;
  const [l] = await sql`select count(*)::int as n from public.leads`;
  return JSON.stringify({ tables: t.map((x) => x.table_name), migrations: m.n, leads: l.n });
};
let failed = false;
try {
  const before = await publicState();
  await sql.unsafe(`create database ${dbName}`);
  console.log(`scratch database ${dbName} created in alcance-test (the database the tests use is not touched)`);
  const E = { ALCANCE_REHEARSAL_DB: dbName };

  const c = step("1 connection check", ["scripts/db/check.mjs", "dev"]);
  const v = step("3a verify export", ["scripts/db/verify-export.mjs", folder]);
  mkdirSync(resolve(folder, "../../p1-reports"), { recursive: true }); // decide.mjs writes its merge lists there (the box has no such folder yet)
  const d = step("3b decide (on the box's copy of the 26 Nov export)", ["scripts/db/decide.mjs", folder]);
  const m1 = step("4 migrate from nothing (0001 to the newest)", ["scripts/db/migrate.mjs", "dev"], E);
  const m2 = step("4b migrate again (nothing to apply)", ["scripts/db/migrate.mjs", "dev"], E);
  const im = step("5 import the export", ["scripts/db/import.mjs", folder, "dev"], E);
  failed = ![c, v, d, m1, m2, im].every((s) => s.ok);

  // 6: counts in the scratch database equal the import's own report, and the hand-logged touches are all there.
  const t0 = Date.now();
  process.env.ALCANCE_REHEARSAL_DB = dbName;
  const scratch = connect("dev");
  const tables = (await scratch`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`).map((x) => x.table_name);
  const counts = {};
  for (const t of tables) counts[t] = (await scratch.unsafe(`select count(*)::int as n from "${t}"`))[0].n;
  const [{ n: manual }] = await scratch.unsafe(`select count(*)::int as n from touches where source = 'manual'`);
  const [{ n: merged }] = await scratch.unsafe(`select count(*)::int as n from leads where merged_into is not null`);
  const [{ n: appliedN }] = await scratch.unsafe(`select count(*)::int as n from schema_migrations`);
  const report = JSON.parse(readFileSync(join(folder, "import-report-dev.json"), "utf8"));
  const wrong = Object.entries(report.tables ?? {}).filter(([t, v]) => counts[t] !== v.rows).map(([t]) => t);
  rows.push({ step: "6 counts equal the import report", command: "(counts in the scratch database)", time: mmss(Date.now() - t0), ms: Date.now() - t0, exit: wrong.length ? 1 : 0 });
  if (wrong.length) { failed = true; console.log(`counts differ from the report in: ${wrong.join(", ")}`); }
  console.log(`tables ${tables.length}, migrations applied ${appliedN}, leads ${counts.leads}, merged leads ${merged}, hand-logged touches ${manual}, emails ${counts.emails}`);
  console.log(`first run printed: ${(m1.out.match(/\d{4}_[a-z0-9_]+\.sql/g) ?? []).length} migration files; second run: ${/nothing to apply|0 applied|up to date/i.test(m2.out) ? "nothing to apply" : m2.out.trim().slice(0, 80)}`);
  console.log(`import checksum line: ${(im.out.match(/Checksum of all tables: \w+/) ?? ["(none)"])[0]}`);

  // The scratch database goes, and the tables the tests use are exactly as they were.
  await scratch.end({ timeout: 5 }); delete process.env.ALCANCE_REHEARSAL_DB;
  await sql.unsafe(`drop database ${dbName} with (force)`);
  const [{ n: left }] = await sql`select count(*)::int as n from pg_database where datname = ${dbName}`;
  const after = await publicState();
  console.log(`scratch database dropped: ${left === 0 ? "yes" : "NO"}; the tests' database unchanged: ${before === after ? "yes" : "NO"}`);
  if (left !== 0 || before !== after) failed = true;
} catch (e) {
  failed = true;
  console.log(`rehearsal stopped: ${String(e.message).slice(0, 200)}`);
  await sql.unsafe(`drop database if exists ${dbName} with (force)`).catch(() => {});
} finally {
  await sql.end({ timeout: 5 });
}
console.log("\n| Step | Command | Time |\n|---|---|---|");
for (const r of rows) console.log(`| ${r.step}${r.exit ? " (FAILED)" : ""} | \`${r.command}\` | ${r.time} |`);
console.log(`total ${mmss(rows.reduce((n, r) => n + r.ms, 0))}`);
process.exit(failed ? 1 : 0);
