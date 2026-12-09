// Run K: refuses connection strings that point at the old "alcance" project. Compares a SHA-256 of the endpoint id
// (first host label without "-pooler"), so no host name or password sits in the repo or in an error message.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const BLOCKED = new Set(JSON.parse(readFileSync(new URL("./blocked-endpoints.json", import.meta.url), "utf8")).hashes);

export function endpointHash(url) {
  if (!/^postgres(ql)?:\/\//.test(url) || !URL.canParse(url)) throw new Error("this does not look like a postgres:// connection string");
  const ep = new URL(url).hostname.split(".")[0].replace(/-pooler$/, "");
  return createHash("sha256").update(ep).digest("hex");
}

/** Throws (without echoing the string) when `url` is an endpoint of the old project. */
export function checkNotBlocked(url, blocked = BLOCKED) {
  if (blocked.has(endpointHash(url))) throw new Error('refusing to connect: this connection string points at the old "alcance" project (its network allowance is nearly used). Use the "alcance-test" project: put its strings in db/local/.env');
  return url;
}

export const PROJECTS = ["alcance-test", "alcance-live"];
const PROJECT_ERR = "the Neon project must be alcance-test or alcance-live (the old \"alcance\" project is never used)";

/** P4 part G: the Neon project a script works on. `--project <name>` (or `--project=<name>`, or ALCANCE_PROJECT) wins; the default is alcance-test.
 *  The flag is taken out of `argv`, so a script's own positional arguments are unchanged. */
export function projectFromArgs(argv, env = {}) {
  let name = env.ALCANCE_PROJECT || "alcance-test";
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--project") { name = argv[i + 1] ?? ""; argv.splice(i, 2); break; }
    if (argv[i].startsWith("--project=")) { name = argv[i].slice(10); argv.splice(i, 1); break; }
  }
  if (!PROJECTS.includes(name)) throw new Error(PROJECT_ERR);
  return name;
}
/** alcance-test keeps its strings in db/local/.env, alcance-live in db/local/.env.live (never the same file). */
export const envFileName = (project) => (project === "alcance-live" ? ".env.live" : ".env");
/** Tests (node --test) run on alcance-test only. */
export function checkTestsOnTestProject(project, env = process.env) {
  if (env.NODE_TEST_CONTEXT && project !== "alcance-test") throw new Error("refusing to connect: tests never run against alcance-live");
}

/** The old project has a `production` endpoint whose string is not in db/local/.env, so it cannot be on the list: the file must also name the project it points at,
 *  and that name must be the project the script was asked to use (alcance-test by default). */
export function checkMarker(env, project = "alcance-test") {
  if (env.DB_PROJECT !== project) throw new Error(`refusing to connect: ${envFileName(project) === ".env" ? "db/local/.env" : "db/local/" + envFileName(project)} must contain the line DB_PROJECT=${project} (the strings in it must be the "${project}" project's)`);
}

/** The dress rehearsal (P4 part G) builds the whole database in a scratch DATABASE of the alcance-test project (the connection string's database name is replaced),
 *  so nothing in the database the tests use is touched: ALCANCE_REHEARSAL_DB=rehearsal_<name>. Only on alcance-test, and only a name of that shape (it goes into SQL).
 *  (A search path set at connect was tried first: Neon ignores it, so a scratch schema did not isolate anything.) */
export function rehearsalDb(env, project) {
  const name = env.ALCANCE_REHEARSAL_DB;
  if (!name) return null;
  if (!/^rehearsal_[a-z0-9_]{1,30}$/.test(name)) throw new Error("ALCANCE_REHEARSAL_DB must look like rehearsal_<name> (lower-case letters, digits, underscores)");
  if (project !== "alcance-test") throw new Error("ALCANCE_REHEARSAL_DB works on alcance-test only");
  return name;
}
/** The same connection string with its database name replaced. */
export function withDatabase(url, name) { const u = new URL(url); u.pathname = `/${name}`; return u.toString(); }
