// Sunday batch A1: which project an InstaBox wake runs. alcance-test, every transaction rolled back, NO real network.
// Plus runner/local.mjs run in a throwaway copy with made-up env files, so the real db/local files are never read.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

let n, rj, w;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
  w = await import("../../../netlify/functions/lib/runnerwake.ts");
});
after(() => n?.close());

const ENV = { INSTABOX_API_KEY: "ibx-FAKE-KEY-0123456789abcdef0123456789", GITHUB_DISPATCH_TOKEN: "github_pat_FAKE_0123456789abcdef0123456789", GITHUB_REPO: "owner-x/runner-y" };
const res = (status, body = {}) => ({ status, ok: status >= 200 && status < 300, text: async () => JSON.stringify(body), json: async () => body });
function net(exec = res(200, { stdout: "launched\n", exitCode: 0 })) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const c = { url: String(url), body: init.body ? JSON.parse(init.body) : null };
    calls.push(c);
    if (c.url.endsWith("/v1/machines")) return res(200, [{ id: "m-1", name: "shiftforge" }]);
    if (c.url.endsWith("/exec")) return exec;
    return res(204);
  };
  return { fetch, calls, cmd: () => calls.find((c) => c.url.endsWith("/exec"))?.body.cmd };
}
/** Wakes a fresh job with these variables added; returns what happened, the command (if any) and the record. */
async function wake(extra, f = net()) {
  let out;
  await n.callWrite(async (tx) => {
    const j = await rj.enqueue(tx, { kind: "zz_wake", payload: {} });
    const r = await w.startRunner(tx, j.id, { fetch: f.fetch, env: { ...ENV, ...extra } });
    const [row] = await tx`select wake_state from runner_jobs where id = ${j.id}`;
    out = { r, cmd: f.cmd(), ws: row.wake_state };
  });
  return out;
}
const TODAY = "cd ~/agent-hq && (git pull -q --ff-only >/dev/null 2>&1 || true); nohup setsid node runner/local.mjs --by instabox >> ~/runner.log 2>&1 & echo launched";

describe("batch 18 Dec, item 28: a live job holds an InstaBox activity lease", () => {
  test("the lease is taken before the runner is started", async () => {
    const f = net(), o = await wake({}, f);
    assert.equal(o.r.instabox, "started");
    const lease = f.calls.findIndex((c) => c.url.includes("/v1/machines/m-1/activity-leases/"));
    assert.ok(lease >= 0 && lease < f.calls.findIndex((c) => c.url.endsWith("/exec")), "lease first");
    assert.deepEqual(f.calls[lease].body, { ttlSeconds: 3600 });
    assert.equal(o.ws.instabox.lease, true);
  });

  test("a refused lease does not stop the job: the runner still starts and the record says so", async () => {
    const f = net(), plain = f.fetch;
    f.fetch = async (url, init) => (String(url).includes("/activity-leases/") ? res(403) : plain(url, init));
    const o = await wake({}, f);
    assert.equal(o.r.instabox, "started");
    assert.equal(o.ws.instabox.lease, false);
    assert.equal(JSON.stringify(o.ws).includes(ENV.INSTABOX_API_KEY), false);
  });
});

describe("the wake command per project setting", () => {
  test("unset or empty: exactly today's command", async () => {
    for (const extra of [{}, { INSTABOX_RUNNER_PROJECT: "" }]) {
      const o = await wake(extra);
      assert.equal(o.r.instabox, "started");
      assert.equal(o.cmd, TODAY);
    }
  });

  test("alcance-live with its own folder: that folder, that project, and nothing starts if the folder is missing", async () => {
    const o = await wake({ INSTABOX_RUNNER_PROJECT: "alcance-live", INSTABOX_RUNNER_DIR: "~/alcance-live" });
    assert.equal(o.r.instabox, "started");
    assert.equal(o.cmd, "cd ~/alcance-live || exit 1; (git pull -q --ff-only >/dev/null 2>&1 || true); ALCANCE_PROJECT=alcance-live nohup setsid node runner/local.mjs --by instabox >> ~/runner.log 2>&1 & echo launched");
  });

  test("alcance-test: the project is named in front of the command", async () => {
    const o = await wake({ INSTABOX_RUNNER_PROJECT: "alcance-test" });
    assert.equal(o.r.instabox, "started");
    assert.ok(o.cmd.startsWith("cd ~/agent-hq || exit 1; "), o.cmd);
    assert.match(o.cmd, /; ALCANCE_PROJECT=alcance-test nohup setsid node runner\/local\.mjs --by instabox /);
  });

  test("any other value: InstaBox is not asked to run anything, GitHub is dispatched, the value is not recorded", async () => {
    for (const bad of ["alcance", "production", "ALCANCE-LIVE", "alcance-live; rm -rf ~", "$(id)", " "]) {
      const o = await wake({ INSTABOX_RUNNER_PROJECT: bad, INSTABOX_RUNNER_DIR: "~/alcance-live" });
      assert.equal(o.cmd, undefined, bad);
      assert.equal(o.r.instabox, "failed", bad); assert.equal(o.r.github, "dispatched", bad);
      assert.equal(o.ws.instabox.why, "bad_project", bad);
      assert.equal(JSON.stringify(o.ws).includes("rm -rf"), false);
    }
  });

  test("alcance-live without a folder of its own is refused: never the test clone, never an unsafe path", async () => {
    for (const dir of [undefined, "", "~/agent-hq", "~/agent-hq/", "/home/u/agent-hq", "~/alcance-live/../agent-hq", "~/x; rm -rf ~"]) {
      const o = await wake({ INSTABOX_RUNNER_PROJECT: "alcance-live", INSTABOX_RUNNER_DIR: dir });
      assert.equal(o.cmd, undefined, String(dir));
      assert.equal(o.r.instabox, "failed", String(dir)); assert.equal(o.r.github, "dispatched", String(dir));
      assert.equal(o.ws.instabox.why, "bad_dir", String(dir));
    }
  });

  test("with a project set, a box command that did not launch counts as not started", async () => {
    for (const exec of [res(200, { stdout: "", exitCode: 1 }), res(200, { exitCode: 2 })]) {
      const o = await wake({ INSTABOX_RUNNER_PROJECT: "alcance-test" }, net(exec));
      assert.equal(o.r.instabox, "failed"); assert.equal(o.r.github, "dispatched");
    }
  });
});

// ── runner/local.mjs: which env file it reads ─────────────────────────────
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
/** A copy of local.mjs and the env loader with made-up env files; main.mjs is replaced by a line that says what it got. */
function localRun(files, env) {
  const dir = mkdtempSync(join(tmpdir(), "p7-local-"));
  try {
    for (const d of ["runner", "scripts/db", "db/local"]) mkdirSync(join(dir, d), { recursive: true });
    for (const f of ["runner/local.mjs", "scripts/db/env.mjs", "scripts/db/guard.mjs", "scripts/db/blocked-endpoints.json"]) copyFileSync(join(root, f), join(dir, f));
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
    writeFileSync(join(dir, "package.json"), '{"type":"module"}');
    writeFileSync(join(dir, "runner/main.mjs"), 'process.stdout.write(`db=${new URL(process.env.DATABASE_URL).hostname.split(".")[0]} apify=${(process.env.APIFY_TOKEN ?? "none").split("-")[0]}\\n`);\n');
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, "db/local", name), text);
    const clean = { ...process.env, ...env };
    for (const k of ["NODE_TEST_CONTEXT", "NODE_OPTIONS", "DATABASE_URL"]) delete clean[k];
    if (!("APIFY_TOKEN" in env)) delete clean.APIFY_TOKEN;
    if (!("ALCANCE_PROJECT" in env)) delete clean.ALCANCE_PROJECT;
    const r = spawnSync(process.execPath, ["runner/local.mjs", "--by", "instabox"], { cwd: dir, env: clean, encoding: "utf8", timeout: 30_000 });
    return { status: r.status, out: r.stdout + r.stderr };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const file = (project, host, more = "") => `DB_PROJECT=${project}\nDEV_DATABASE_URL=postgresql://u:p@${host}.example.test/db\n${more}`;
const BOTH = { ".env": file("alcance-test", "ep-testside"), ".env.live": file("alcance-live", "ep-liveside") };

describe("runner/local.mjs reads the env file of its project", () => {
  test("alcance-live reads .env.live; unset reads .env", () => {
    assert.match(localRun(BOTH, { ALCANCE_PROJECT: "alcance-live" }).out, /db=ep-liveside/);
    assert.match(localRun(BOTH, {}).out, /db=ep-testside/);
  });
  test("an empty address line stops it with a code; a file marked for another project is refused", () => {
    const empty = localRun({ ...BOTH, ".env.live": "DB_PROJECT=alcance-live\nDEV_DATABASE_URL=\n" }, { ALCANCE_PROJECT: "alcance-live" });
    assert.equal(empty.status, 1); assert.match(empty.out, /code=no_database_address/);
    const wrong = localRun({ ...BOTH, ".env.live": file("alcance-test", "ep-wrongside") }, { ALCANCE_PROJECT: "alcance-live" });
    assert.notEqual(wrong.status, 0); assert.match(wrong.out, /refusing to connect/);
    assert.equal(wrong.out.includes("ep-wrongside"), false);
  });
  test("a key already in the environment wins over the one in the file", () => {
    const files = { ".env": file("alcance-test", "ep-testside", "APIFY_TOKEN=fromfile-x\n") };
    assert.match(localRun(files, {}).out, /apify=fromfile/);
    assert.match(localRun(files, { APIFY_TOKEN: "fromenv-x" }).out, /apify=fromenv/);
  });
});
