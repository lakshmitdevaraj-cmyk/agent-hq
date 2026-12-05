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

/** The old project has a `production` endpoint whose string is not in db/local/.env, so it cannot be on the list: the file must also name the project it points at. */
export function checkMarker(env) {
  if (env.DB_PROJECT !== "alcance-test") throw new Error('refusing to connect: db/local/.env must contain the line DB_PROJECT=alcance-test (the strings in it must be the "alcance-test" project\'s)');
}
