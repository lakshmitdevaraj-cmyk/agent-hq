// Runs the runner where db/local/.env holds the database address (the Mac, and InstaBox's clone).
//   node runner/local.mjs --by mac|instabox [--until-empty]      (default: one job, then stop)
// The address comes from DEV_DATABASE_URL (alcance-test only: the project guard applies). Never printed.
import { localVar } from "../scripts/db/env.mjs";
process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
if (!process.env.DATABASE_URL) { process.stderr.write("event=runner_crashed code=no_database_address\n"); process.exit(1); }
await import("./main.mjs");
