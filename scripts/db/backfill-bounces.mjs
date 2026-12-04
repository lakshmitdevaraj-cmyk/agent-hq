// P3 run J: fills the bounce reason (type, sub_type, server code) on bounced emails and their bounced-address entries in a database
// branch, from the raw `message.bounced` events it still holds. The same matcher the import uses (scripts/db/bounce-reasons.mjs).
// Only rows with no reason yet are touched, nothing is deleted, and only counts are printed (no name, address or id).
// Usage: node scripts/db/backfill-bounces.mjs dev [--dry-run]
import { connect } from "./env.mjs";
import { addBounceReasons } from "./bounce-reasons.mjs";

const [branch, flag] = process.argv.slice(2);
if (branch !== "dev") throw new Error("usage: node scripts/db/backfill-bounces.mjs dev [--dry-run]  (dev only)");
const dry = flag === "--dry-run";
const sql = connect(branch);
try {
  const emails = await sql`select id, to_key, status, bounced_at, agentmail_message_id from emails where (status = 'bounced' or bounced_at is not null) and bounce_type is null and bounce_sub_type is null and bounce_code is null`;
  const contacts = await sql`select blob_key, kind, email from contacts where kind = 'bounced' and bounce_type is null and bounce_sub_type is null and bounce_code is null`;
  const events = await sql`select body, received_at from webhook_events where body->>'event_type' = 'message.bounced'`;
  const counts = addBounceReasons({ emails, contacts, events });
  const hasReason = (r) => r.bounce_type || r.bounce_sub_type || r.bounce_code;
  const fillE = emails.filter(hasReason), fillC = contacts.filter(hasReason);
  console.log(`bounced emails without a reason ${emails.length}, bounce events ${events.length}; reasons found: emails ${fillE.length}, address entries ${fillC.length}${dry ? " (dry run: nothing written)" : ""}`);
  if (!dry) {
    await sql.begin(async (tx) => {
      for (const e of fillE) await tx`update emails set bounce_type = ${e.bounce_type}, bounce_sub_type = ${e.bounce_sub_type}, bounce_code = ${e.bounce_code} where id = ${e.id} and bounce_type is null and bounce_sub_type is null and bounce_code is null`;
      for (const c of fillC) await tx`update contacts set bounce_type = ${c.bounce_type}, bounce_sub_type = ${c.bounce_sub_type}, bounce_code = ${c.bounce_code} where blob_key = ${c.blob_key} and bounce_type is null and bounce_sub_type is null and bounce_code is null`;
    });
  }
  console.log(JSON.stringify(counts));
} finally { await sql.end({ timeout: 5 }); }
