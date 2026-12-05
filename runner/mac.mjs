// The Mac emergency backup: takes queued jobs until none are left.   node runner/mac.mjs
// The database address comes from db/local/.env (DEV_DATABASE_URL, alcance-test only: the project guard applies). Never printed.
import { localVar } from "../scripts/db/env.mjs";
process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
if (!process.env.DATABASE_URL) { process.stderr.write("event=runner_crashed code=no_database_address\n"); process.exit(1); }
process.argv.push("--by", "mac", "--until-empty");
await import("./main.mjs");
