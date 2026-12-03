// The app on this Mac against the Neon `dev` branch, for checking screens: `netlify dev --offline`, DATA_BACKEND=sql,
// outbound calls blocked (block-net.mjs). It makes a temporary master key for the run, writes it to the file named by
// ALCANCE_KEY_FILE (never printed) and removes the key again on exit. Connection strings are never printed.
//
//   ALCANCE_KEY_FILE=/some/tmp/file node scripts/ui/dev-app.mjs
//   ALCANCE_KEY_FILE=/some/tmp/file ALCANCE_STATIC_DIR=dist node scripts/ui/dev-app.mjs   # the production build (npx vite build first), served as static files
//   node scripts/ui/dev-app.mjs --cleanup     # removes keys left by a run that was killed
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { connect, localVar } from "../db/env.mjs";

const PREFIX = "p3-screens-";
const sql = connect("dev", { direct: false });
const removeKeys = () => sql`delete from access_keys where id like ${PREFIX + "%"}`;

if (process.argv.includes("--cleanup")) {
  const gone = await removeKeys();
  console.log(`removed ${gone.count} temporary key(s)`);
  await sql.end();
  process.exit(0);
}

const keyFile = process.env.ALCANCE_KEY_FILE;
if (!keyFile) throw new Error("Set ALCANCE_KEY_FILE to a file outside the repository");
const key = `ahq_test_${randomBytes(24).toString("base64url")}`;
await removeKeys();
await sql`insert into access_keys (id, key_hash, key_hint, kind, scope)
  values (${PREFIX + randomBytes(6).toString("hex")}, ${createHash("sha256").update(key).digest("hex")}, ${key.slice(-4)}, 'master', 'full')`;
writeFileSync(keyFile, key, { mode: 0o600 });

const preload = (file) => `--import=${new URL(file, import.meta.url).href}`;
const app = spawn(`${homedir()}/agent-hq-backups/tools/node_modules/.bin/netlify`, ["dev", "--offline", ...(process.env.ALCANCE_STATIC_DIR ? ["--dir", process.env.ALCANCE_STATIC_DIR] : [])], {
  cwd: fileURLToPath(new URL("../../", import.meta.url)),
  stdio: "inherit",
  env: {
    ...process.env,
    DATA_BACKEND: "sql",
    DATABASE_URL: localVar("DEV_DATABASE_URL"),
    AGENTMAIL_TEST_BASE_URL: "http://127.0.0.1:9",
    // env.mjs first: it carries the DNS workaround for *.neon.tech on this network.
    NODE_OPTIONS: [preload("../db/env.mjs"), preload("./block-net.mjs")].join(" "),
  },
});

let closing = false;
async function close(code) {
  if (closing) return;
  closing = true;
  app.kill("SIGTERM");
  rmSync(keyFile, { force: true });
  try { await removeKeys(); console.log("temporary key removed"); } finally { await sql.end(); process.exit(code ?? 0); }
}
app.on("exit", (code) => void close(code));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => void close(0));
