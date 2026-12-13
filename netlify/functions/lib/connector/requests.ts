// The old /approve/<id> page's data (batch 13 Dec: the connector no longer asks for approvals; the page and the approvals
// table stay, unused).
import type { Q } from "../sql/leads.ts";
import { CampaignError } from "../sql/campaigns.ts";
import { decideRequest } from "../alcance/approvals.ts";

type Row = Record<string, unknown>;
const fail = (status: number, message: string, code: string): never => { throw new CampaignError(status, message, { code }); };
const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

// ── The approve page's data ─────────────────────────────────────────────────

/** What Lakshmi sees on /approve/<id>: every email with business, step, subject, address (and for mark-ready the text and checks). */
export async function viewRequest(q: Q, id: string): Promise<Row> {
  const [a] = await q`select id, kind, status, items, done, requested_by, summary, expires_at, expires_at > now() as live from approvals where id = ${id}`;
  if (!a) fail(404, "There is no such request", "not_found");
  const rows = await q`select e.id, e.step, e.subject, e.to_email, e.body_text, e.review_status, e.review_reasons, e.status, l.name as business
                       from emails e join leads l on l.id = e.lead_id where e.id = any(${a.items as string[]})`;
  const order = new Map((a.items as string[]).map((x, i) => [x, i]));
  const items = rows.sort((x, y) => (order.get(String(x.id)) ?? 0) - (order.get(String(y.id)) ?? 0)).map((r) => ({
    email_id: r.id, business: r.business, step: r.step, subject: r.subject, to_email: r.to_email, status: r.status,
    ...(a.kind === "mark_ready" ? { body_text: r.body_text, review_status: r.review_status, review_reasons: r.review_reasons } : {}),
  }));
  return { id: a.id, kind: a.kind, status: a.status === "pending" && !a.live ? "expired" : a.status, requested_by: String(a.requested_by ?? "").startsWith("connector") ? "Claude (connector)" : "Alcance",
    expires_at: iso(a.expires_at), summary: a.summary, items };
}

export const decide = decideRequest;
