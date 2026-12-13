// Batch 13 Dec, item 10: drafts the connector saved as "one-off" although they are the four-email sequence, so their follow-ups
// are never planned. This sets them to four-step (4 emails) and puts the campaign's stored sequence back.
//   node scripts/db/fix-connector-oneoff.mjs                          dry run on alcance-test: prints what would change
//   node scripts/db/fix-connector-oneoff.mjs --project alcance-live   dry run on the live project
//   ... --apply                                                       changes the rows (only after Lakshmi's go)
// Prints campaign ids, steps and counts only: no names, no addresses.
import { pathToFileURL } from "node:url";

/**
 * The connector's one-off drafts and sent emails that belong to the sequence. "Belongs": the campaign uses four-step (its stored
 * sequence says so, or it has four-step emails), or the lead's connector drafts were written as a sequence (a step 2, 3 or 4).
 */
export async function find(q) {
  return q`
    with agent as (
      select e.id, e.campaign_id, e.lead_id, e.step, e.status from emails e
      where e.framework = 'one-off' and (e.written_by = 'claude' or e.source = 'agent_drafted') and e.step between 1 and 4 and not e.is_duplicate and e.status <> 'failed'
    ), four as (
      select id as campaign_id from campaigns where default_framework = 'four-step'
      union select campaign_id from emails where framework = 'four-step'
      union select campaign_id from agent where step > 1
    )
    select a.id, a.campaign_id, a.lead_id, a.step, a.status from agent a where a.campaign_id in (select campaign_id from four)
    order by a.campaign_id, a.step, a.id`;
}

/** Counts per campaign, step and status. */
export function counts(rows) {
  const by = new Map();
  for (const r of rows) {
    const k = `${r.campaign_id} step ${r.step} ${r.status}`;
    by.set(k, (by.get(k) ?? 0) + 1);
  }
  return [...by].map(([k, n]) => `${k}: ${n}`);
}

/** Changes the rows found (nothing when `apply` is false). Returns what was found and what was changed. */
export async function fix(q, { apply = false } = {}) {
  const rows = await find(q);
  const campaigns = [...new Set(rows.map((r) => r.campaign_id))];
  const wrong = campaigns.length ? await q`select id, default_framework, default_sequence_total from campaigns
    where id = any(${campaigns}) and (default_framework is distinct from 'four-step' or default_sequence_total is distinct from 4) order by id` : [];
  let emails = 0, restored = 0;
  if (apply && rows.length) {
    emails = (await q`update emails set framework = 'four-step', sequence_total = 4, updated_at = now() where id = any(${rows.map((r) => r.id)}) returning 1`).length;
    if (wrong.length) restored = (await q`update campaigns set default_framework = 'four-step', default_sequence_total = 4 where id = any(${wrong.map((c) => c.id)}) returning 1`).length;
  }
  return { rows, campaigns: wrong, changed: { emails, campaigns: restored } };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { connect, PROJECT } = await import("./env.mjs");
  const apply = process.argv.includes("--apply");
  console.log(`Neon project: ${PROJECT} (${apply ? "APPLY" : "dry run, nothing is changed"})`);
  const sql = connect("dev");
  try {
    const r = await sql.begin(apply ? "" : "read only", (tx) => fix(tx, { apply }));
    for (const line of counts(r.rows)) console.log(`  ${line}`);
    console.log(`${r.rows.length} email(s) saved as one-off that belong to the sequence.`);
    for (const c of r.campaigns) console.log(`  campaign ${c.id}: stored sequence ${c.default_framework ?? "none"}/${c.default_sequence_total ?? "none"} -> four-step/4`);
    console.log(apply ? `Changed: ${r.changed.emails} email(s), ${r.changed.campaigns} campaign(s).` : "Dry run: run again with --apply to change them.");
  } finally {
    await sql.end();
  }
}
