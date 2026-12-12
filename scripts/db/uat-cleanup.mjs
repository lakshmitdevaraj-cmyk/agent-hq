// Removes UAT test rows from alcance-test so the 26 Nov import can be run again on a clean copy.
//   node scripts/db/uat-cleanup.mjs                (dry run: counts per table, names of leads and campaigns; changes nothing)
//   node scripts/db/uat-cleanup.mjs --apply        (deletes, in one transaction: any error rolls everything back)
// alcance-test only: refuses any other project. Only tables the export and import.mjs cover lose rows (rows whose key is not in
// the export), plus these UAT rows made on or after 9 Dec 2026: lead_facts, form_submissions, the "UAT test link edited"
// link_library row and the "UAT local test" OAuth client. Settings, runner_jobs, approvals, usage, migrations etc. are not touched.
import { homedir } from "node:os";
import { join } from "node:path";
import { connect, PROJECT } from "./env.mjs";
import { readExport } from "./read-export.mjs";
import { loadRules } from "./rules.mjs";
import { transform } from "./transform.mjs";

if (PROJECT !== "alcance-test") throw new Error(`uat-cleanup runs on alcance-test only (project is ${PROJECT})`);
const apply = process.argv.includes("--apply");
const FROM = "2026-12-09";
const EXPORT = join(homedir(), "agent-hq-backups", "p1-2026-11-26");

const { manifest, stores, decisions, today } = readExport(EXPORT);
const result = transform(stores, { rules: await loadRules(), today, exportedAt: manifest.exported_at, decisions });

// Children first. outreach_settings, agents and follow_ups are left alone (settings are not touched; follow_ups is rebuilt by the import).
const KEYS = [
  ["follow_up_state", ["lead_id", "channel"]], ["touches", ["id"]], ["clicks", ["id"]], ["replies", ["id"]], ["emails", ["id"]],
  ["social_messages", ["id"]], ["lead_screenshots", ["campaign_id", "lead_id"]], ["lead_social_links", ["lead_id", "kind"]],
  ["leads", ["id"]], ["social_pages", ["url_norm"]], ["campaign_jobs", ["campaign_id", "kind"]], ["campaigns", ["id"]],
  ["contacts", ["blob_key"]], ["activity", ["id"]], ["webhook_events", ["id"]],
];
const tuple = (row, keys) => keys.map((k) => String(row[k])).join("\u0001");

const sql = connect("dev");
try {
  console.log(`project ${PROJECT}; ${apply ? "APPLY" : "DRY RUN"}; export of ${manifest.exported_at}`);
  const plan = [];
  for (const [table, keys] of KEYS) {
    // follow_up_state's key in the export is (lead_id, channel); merged leads can move it, so the import deletes by blob_key: compare the same way here.
    const keep = new Set((result.tables[table] ?? []).map((r) => tuple(r, keys)));
    const cols = keys.map((k) => sql(k));
    const rows = await sql`select ${sql(keys)} from ${sql(table)}`;
    const extra = rows.filter((r) => !keep.has(tuple(r, keys)));
    plan.push({ table, keys, db: rows.length, export: keep.size, extra });
  }
  console.table(plan.map((p) => ({ table: p.table, in_db: p.db, in_export: p.export, to_delete: p.extra.length })));

  const leadIds = plan.find((p) => p.table === "leads").extra.map((r) => r.id);
  const campIds = plan.find((p) => p.table === "campaigns").extra.map((r) => r.id);
  const leadRows = leadIds.length ? await sql`select l.id, l.name, l.is_test, l.created_at::date as created, c.name as campaign from leads l left join campaigns c on c.id = l.campaign_id where l.id in ${sql(leadIds)} order by l.created_at` : [];
  const campRows = campIds.length ? await sql`select id, name, created_at::date as created, (select count(*)::int from leads where campaign_id = campaigns.id) as leads_in from campaigns where id in ${sql(campIds)} order by created_at` : [];
  console.log("\nLeads to delete:"); console.table(leadRows.map((r) => ({ id: r.id, name: r.name, is_test: r.is_test, created: String(r.created).slice(0, 10), campaign: r.campaign })));
  console.log("Campaigns to delete:"); console.table(campRows.map((r) => ({ id: r.id, name: r.name, created: String(r.created).slice(0, 10), leads_in_it: r.leads_in_it ?? r.leads_in })));

  // The named UAT rows (all created on or after 9 Dec).
  const facts = await sql`select id, lead_id, noted_on, created_at::date as created from lead_facts where created_at >= ${FROM}`;
  const subs = await sql`select id, form_slug, spam, received_at::date as received from form_submissions where received_at >= ${FROM}`;
  const links = await sql`select id, name, created_at::date as created from link_library where name = 'UAT test link edited' and created_at >= ${FROM}`;
  const clients = await sql`select id, client_name, created_at::date as created from oauth_clients where client_name = 'UAT local test' and created_at >= ${FROM}`;
  const handTouches = await sql`select count(*)::int n from touches where source = 'manual' and sent_at >= ${FROM}`;
  console.log("\nNamed UAT rows:");
  console.table([
    { what: "lead_facts (from 9 Dec)", rows: facts.length, total_in_table: (await sql`select count(*)::int n from lead_facts`)[0].n },
    { what: "form_submissions (from 9 Dec)", rows: subs.length, total_in_table: (await sql`select count(*)::int n from form_submissions`)[0].n },
    { what: "link_library 'UAT test link edited'", rows: links.length, total_in_table: (await sql`select count(*)::int n from link_library`)[0].n },
    { what: "oauth_clients 'UAT local test'", rows: clients.length, total_in_table: (await sql`select count(*)::int n from oauth_clients`)[0].n },
    { what: "hand-logged touches (source manual, from 9 Dec), already counted in touches above if not in the export", rows: handTouches[0].n, total_in_table: (await sql`select count(*)::int n from touches`)[0].n },
  ]);
  console.log("Facts:", JSON.stringify(facts.map((f) => ({ id: f.id, noted_on: f.noted_on, created: String(f.created).slice(0, 10) }))));
  console.log("Submissions:", JSON.stringify(subs.map((s) => ({ id: s.id, form: s.form_slug, spam: s.spam, received: String(s.received).slice(0, 10) }))));

  if (!apply) { console.log("\nDry run: nothing changed."); process.exit(0); }

  const removed = {};
  await sql.begin(async (tx) => {
    // Rows that point at a lead to be deleted go first, whatever the export holds.
    if (subs.length) await tx`delete from form_submissions where id in ${tx(subs.map((s) => s.id))}`;
    removed.form_submissions = subs.length;
    if (facts.length) await tx`delete from lead_facts where id in ${tx(facts.map((f) => f.id))}`;
    removed.lead_facts = facts.length;
    for (const p of plan) {
      let n = 0;
      for (const r of p.extra) {
        const where = p.keys.map((k) => tx`${tx(k)} = ${r[k]}`).reduce((a, b) => tx`${a} and ${b}`);
        const res = await tx`delete from ${tx(p.table)} where ${where}`;
        n += res.count;
      }
      removed[p.table] = n;
    }
    if (links.length) await tx`delete from link_library where id in ${tx(links.map((l) => l.id))}`;
    removed.link_library = links.length;
    if (clients.length) await tx`delete from oauth_clients where id in ${tx(clients.map((c) => c.id))}`;
    removed.oauth_clients = clients.length;
  });
  console.log("\nDeleted:"); console.table(removed);
} finally {
  await sql.end({ timeout: 5 });
}
