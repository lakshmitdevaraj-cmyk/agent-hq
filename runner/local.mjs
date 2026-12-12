// Runs the runner where db/local/.env holds the database address (the Mac, and InstaBox's clone).
//   node runner/local.mjs --by mac|instabox [--until-empty]      (default: one job, then stop)
// The project is alcance-test unless ALCANCE_PROJECT says alcance-live (the app's wake sets it): alcance-test reads db/local/.env,
// alcance-live reads db/local/.env.live (scripts/db/env.mjs; the file must carry the matching DB_PROJECT line).
// The address comes from DEV_DATABASE_URL of that file. Never printed.
import { localVar } from "../scripts/db/env.mjs";
process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
if (!process.env.DATABASE_URL) { process.stderr.write("event=runner_crashed code=no_database_address\n"); process.exit(1); }
// Outside-service keys written into the env file (never the master key), only when the environment has none. Usually there are
// none: the runner then takes them from the app's Settings (runner/keys.ts). Never printed.
for (const k of ["APIFY_TOKEN", "GEMINI_API_KEY"]) { const v = localVar(k); if (v && !process.env[k]) process.env[k] = v; }
await import("./main.mjs");
