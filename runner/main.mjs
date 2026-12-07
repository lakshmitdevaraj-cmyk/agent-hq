// The runner program. Same file on InstaBox, GitHub Actions and the Mac.
//   node runner/main.mjs --by instabox|github|mac [--until-empty]
// Needs DATABASE_URL in the environment (never printed). Takes one job and stops, or with --until-empty keeps going until
// none are queued. Prints only job ids, kinds, counts, timings and error codes (runner/log.ts).
import "./ts-ext.mjs"; // must finish before the lib/ files are loaded (they import each other without ".ts")
import { checkNotBlocked } from "../scripts/db/guard.mjs";
const { db, closeDb } = await import("../netlify/functions/lib/db/client.ts");
const { runOnce, runUntilEmpty } = await import("./run.ts");
const { handlers } = await import("./kinds.ts");
const { ensureDailyCleanup } = await import("../netlify/functions/lib/sql/runnerjobs.ts");

const args = process.argv.slice(2);
const by = args[args.indexOf("--by") + 1];
if (!["instabox", "github", "mac"].includes(by)) { process.stderr.write("usage: node runner/main.mjs --by instabox|github|mac [--until-empty]\n"); process.exit(2); }
try {
  checkNotBlocked(process.env.DATABASE_URL ?? ""); // never the old "alcance" project, on any runner
  const o = { by, handlers };
  await ensureDailyCleanup(db()).catch(() => false); // the daily screenshot cleanup: queued at most once a day, by whichever runner starts (no timer)
  if (args.includes("--until-empty")) await runUntilEmpty(db(), o); else await runOnce(db(), o);
} catch (e) {
  // Never print the message: a database error can carry a value.
  process.stderr.write(`event=runner_crashed code=${typeof e?.code === "string" && /^[a-z0-9_]{1,60}$/i.test(e.code) ? e.code : "unknown"}\n`);
  process.exitCode = 1;
} finally { await closeDb(); }
