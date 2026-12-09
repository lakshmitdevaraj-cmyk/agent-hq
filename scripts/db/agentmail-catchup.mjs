// Go-live step 13: which AgentMail events (delivered, bounced, replied) happened after the export and are not in the new database?
//   node scripts/db/agentmail-catchup.mjs dev --project alcance-live --since 2026-12-12T10:00:00Z
// READ ONLY. It reads AgentMail (GET only, key from the app's own Settings in the database) and the database (select only),
// and prints a list. It changes nothing in either. Only ids, labels, counts and statuses are printed: no address, no text.
// Adding what is missing: replies go in through the app's own `outreach.replies.sync` (same rules as the webhook). Delivered and
// bounced are listed here; applying them needs the webhook's status code to be callable from a script (a one-line export in
// lib/sql/webhooks.ts, an edit to an app file: Lakshmi's OK first).
import { fileURLToPath } from "node:url";

// Two small helpers copied from netlify/functions/lib/replies.ts (that file imports without extensions, which plain node cannot load,
// and this script must run with plain node). Keep them the same.
const isListedInbound = (m) => { const l = (m.labels ?? []).map((x) => String(x).toLowerCase()); return l.includes("received") && !l.includes("sent"); };
function listMessagesQuery(pageToken, limit = 100) {
  const q = new URLSearchParams({ limit: String(limit), include_unauthenticated: "true", include_spam: "true", include_blocked: "true" });
  if (pageToken) q.set("page_token", pageToken);
  return q.toString();
}

const RANK = { drafted: 0, sent: 1, delivered: 2, clicked: 3, replied: 4 };
// The app's webhook rule (applyOutbound): bounced/complained/failed always apply; the rest only move an email forward.
const advances = (current, next) => ["bounced", "complained", "failed"].includes(next) || (RANK[next] ?? 0) >= (RANK[current] ?? 0);
// AgentMail's message labels that mean a delivery outcome. ASSUMPTION until the first real dry run: the docs describe labels as
// free tags (received, sent, ...). The run prints every label it saw (`labels_seen`) so a wrong guess shows at once.
const OUTCOME = { delivered: "delivered", bounced: "bounced", complained: "complained", rejected: "failed" };

/** All inboxes, then every message of each since `sinceMs` (newest first; stops a pager at the first page that is all older). */
export async function readAgentMail(get, sinceMs) {
  const inboxes = [];
  let tok;
  for (let i = 0; i < 5; i++) {
    const r = await get(`/inboxes?limit=100${tok ? `&page_token=${encodeURIComponent(tok)}` : ""}`);
    if (!r.ok) throw new Error(`AgentMail inbox list failed (${r.status})`);
    inboxes.push(...(r.body.inboxes ?? []));
    tok = r.body.next_page_token;
    if (!tok) break;
  }
  const messages = [];
  for (const inbox of inboxes) {
    let pt;
    for (let page = 0; page < 20; page++) {
      const r = await get(`/inboxes/${encodeURIComponent(inbox.inbox_id)}/messages?${listMessagesQuery(pt)}`);
      if (!r.ok) throw new Error(`AgentMail message list failed for an inbox (${r.status})`);
      const batch = r.body.messages ?? [];
      for (const m of batch) if (Date.parse(m.timestamp ?? "") >= sinceMs) messages.push({ ...m, inbox_id: m.inbox_id ?? inbox.inbox_id });
      pt = r.body.next_page_token;
      if (!pt || (batch.length > 0 && batch.every((m) => Date.parse(m.timestamp ?? "") < sinceMs))) break;
    }
  }
  return { inboxes: inboxes.length, messages };
}

/**
 * Compares AgentMail's messages with what the database holds.
 * emailsById: Map message_id -> { id, status } for our sent emails; haveReplies: Set of reply message ids.
 */
export function compare(messages, { emailsById, haveReplies }) {
  const rows = [], labelsSeen = {};
  const tally = { delivered: 0, bounced: 0, replied: 0, other: 0 };
  for (const m of messages) {
    const labels = (m.labels ?? []).map((x) => String(x).toLowerCase());
    for (const l of labels) labelsSeen[l] = (labelsSeen[l] ?? 0) + 1;
    if (isListedInbound(m)) {
      const have = haveReplies.has(m.message_id);
      tally.replied++;
      rows.push({ kind: "replied", message_id: m.message_id, at: m.timestamp, labels, action: have ? "already held" : "ADD (outreach.replies.sync)" });
      continue;
    }
    if (!labels.includes("sent")) continue;
    const outcome = Object.keys(OUTCOME).find((k) => labels.includes(k));
    if (!outcome) { tally.other++; continue; } // sent, no outcome label yet: nothing to add
    const next = OUTCOME[outcome];
    tally[outcome === "delivered" ? "delivered" : "bounced"]++;
    const e = emailsById.get(m.message_id);
    rows.push({
      kind: outcome, message_id: m.message_id, at: m.timestamp, labels, email_id: e?.id ?? null, current_status: e?.status ?? null,
      action: !e ? "NO MATCH (list for Lakshmi; do not guess)" : e.status === next ? "already held" : advances(e.status, next) ? `ADD (status ${e.status} -> ${next})` : "out of order, ignore",
    });
  }
  const todo = rows.filter((r) => r.action.startsWith("ADD")).length, unmatched = rows.filter((r) => r.action.startsWith("NO MATCH")).length;
  return { rows, tally, labels_seen: labelsSeen, to_add: todo, unmatched };
}

async function main() {
  const since = process.argv[process.argv.indexOf("--since") + 1];
  if (!since || Number.isNaN(Date.parse(since))) throw new Error("usage: node scripts/db/agentmail-catchup.mjs dev --project alcance-live --since <ISO time of the export>");
  const { connect, PROJECT } = await import("./env.mjs");
  const sql = connect("dev");
  try {
    const [r] = await sql`select data->>'key' as key from service_config where service = 'agentmail'`;
    if (!r?.key) throw new Error("no AgentMail key saved in Settings of this database yet (go-live step 10)");
    const base = process.env.AGENTMAIL_TEST_BASE_URL || "https://api.agentmail.to/v0";
    const get = async (path) => {
      const res = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${r.key}` } });
      return res.ok ? { ok: true, body: await res.json() } : { ok: false, status: res.status };
    };
    const { inboxes, messages } = await readAgentMail(get, Date.parse(since));
    const ids = messages.map((m) => m.message_id).filter(Boolean);
    const emails = ids.length ? await sql`select id, status, agentmail_message_id from emails where agentmail_message_id = any(${ids})` : [];
    const reps = ids.length ? await sql`select agentmail_message_id from replies where agentmail_message_id = any(${ids})` : [];
    const out = compare(messages, {
      emailsById: new Map(emails.map((e) => [e.agentmail_message_id, { id: e.id, status: e.status }])),
      haveReplies: new Set(reps.map((x) => x.agentmail_message_id)),
    });
    console.log(`project ${PROJECT}; since ${since}; inboxes ${inboxes}; messages since then ${messages.length}`);
    console.log(`delivered ${out.tally.delivered}, bounced ${out.tally.bounced}, replied ${out.tally.replied}, sent with no outcome yet ${out.tally.other}`);
    console.log(`to add ${out.to_add}; no match ${out.unmatched}; labels seen ${JSON.stringify(out.labels_seen)}`);
    for (const x of out.rows.filter((x) => !x.action.startsWith("already"))) console.log(`${x.kind.padEnd(10)} ${x.at ?? ""} ${x.message_id} ${x.email_id ?? ""} ${x.action}`);
    process.exitCode = out.unmatched ? 2 : 0;
  } finally { await sql.end({ timeout: 5 }); }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(String(e.message).slice(0, 300)); process.exit(1); });
