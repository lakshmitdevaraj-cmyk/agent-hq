// UAT 1: re-check every unsent social draft that shows Ready, with the same free checks as a save; a draft that fails stops being Ready.
//   node scripts/db/recheck-social.mjs dev                       (counts only: changes nothing)
//   node scripts/db/recheck-social.mjs dev --apply               (does it; add --project alcance-live on the day, after the import)
// Prints counts only. Never sends or deletes anything. Safe to run again.
import "./equiv/ts-ext.mjs";
import { connect, PROJECT } from "./env.mjs";
const { recheckReadySocial } = await import("../../netlify/functions/lib/sql/social.ts");
const apply = process.argv.includes("--apply");
const sql = connect("dev");
try {
  const r = await sql.begin((tx) => recheckReadySocial(tx, { apply }));
  console.log(`project ${PROJECT}; ${apply ? "APPLIED" : "dry run (nothing changed)"}: ${r.looked} social drafts show Ready; ${r.downgraded} fail the checks${apply ? " and are no longer Ready" : ""} (${r.blocked} with a hard hit).`);
} finally { await sql.end({ timeout: 5 }); }
