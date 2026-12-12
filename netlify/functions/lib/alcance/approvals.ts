// P2 chunk 11 (C1): Lakshmi's say-so as a record (migration 0018). `approval.create` is master only (lib/sql/access.ts),
// so only her own key, in the app, can make one. The Alcance client spends an approval with useApproval(): the right
// kind, not used, not expired, and covering every email asked for; it is marked used in the same statement, so it can
// never be spent twice.
import { CampaignError } from "../sql/campaigns.ts";
import type { Q } from "../sql/leads.ts";

type Row = Record<string, unknown>;
export type ApprovalKind = "send_plan" | "mark_ready";
export const APPROVAL_KINDS: ApprovalKind[] = ["send_plan", "mark_ready"];
const fail = (status: number, message: string, code: string): never => { throw new CampaignError(status, message, { code }); };
const ids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && x !== ""))] : []);

/** approval.create (master only): her say-so for exactly these emails, for 24 hours (or `hours`, 1 to 72). */
export async function createApproval(q: Q, p: Row, deps: { newId: () => string; approvedBy: string }): Promise<Row> {
  const kind = p.kind as ApprovalKind;
  if (!APPROVAL_KINDS.includes(kind)) fail(400, "kind must be send_plan or mark_ready", "bad_kind");
  const items = ids(p.email_ids);
  if (!items.length || items.length > 500) fail(400, "email_ids must list 1 to 500 emails", "bad_items");
  const hours = p.hours === undefined ? 24 : Number(p.hours);
  if (!Number.isInteger(hours) || hours < 1 || hours > 72) fail(400, "hours must be a whole number from 1 to 72", "bad_hours");
  const found = await q`select count(*)::int as n from emails where id = any(${items})`;
  if (Number(found[0].n) !== items.length) fail(404, "Some of these emails do not exist", "unknown_email");
  const [r] = await q`insert into approvals (id, kind, items, note, approved_by, expires_at)
                      values (${deps.newId()}, ${kind}, ${q.json(items as never)}, ${p.note ? String(p.note).slice(0, 500) : null}, ${deps.approvedBy}, now() + make_interval(hours => ${hours}))
                      returning id, kind, items, approved_by, approved_at, expires_at`;
  return { ...r, approved_at: new Date(r.approved_at as string).toISOString(), expires_at: new Date(r.expires_at as string).toISOString() };
}

/**
 * Spends approval `approvalId` for `emailIds`: refused (409 not_approved) unless it is of `kind`, approved (P2b: a
 * connector's request is pending until Lakshmi approves it in Alcance), not expired, lists every one of them, and none
 * of them was already spent under it. Those ids are marked done in the same statement; the approval is used once
 * every listed email is done (a send that ran out of time leaves the rest for the next call; an email never twice).
 */
export async function useApproval(q: Q, kind: ApprovalKind, emailIds: string[], approvalId: unknown, usedBy: string | null): Promise<Row> {
  const want = ids(emailIds);
  if (!want.length) fail(400, "Nothing to do", "nothing");
  if (typeof approvalId !== "string" || !approvalId) fail(409, "This needs Lakshmi's approval first (approval.create in the app).", "not_approved");
  const w = q.json(want as never);
  const [r] = await q`update approvals set done = done || ${w}, used_by = ${usedBy},
                        status = case when items <@ (done || ${w}) then 'used' else status end,
                        used_at = case when items <@ (done || ${w}) then now() else used_at end
                      where id = ${approvalId as string} and kind = ${kind} and status = 'approved' and expires_at > now()
                        and items @> ${w} and not (done ?| ${want}::text[])
                      returning id, items, status, done`;
  if (!r) {
    const [why] = await q`select kind, status, expires_at > now() as live, items @> ${w} as covers, done ?| ${want}::text[] as spent from approvals where id = ${approvalId as string}`;
    const reason = !why ? "there is no such approval" : why.kind !== kind ? `it is a ${String(why.kind)} approval` : why.status === "used" ? "it was already used"
      : why.status === "pending" ? "it is waiting for Lakshmi to approve it in Alcance" : why.status === "cancelled" ? "Lakshmi cancelled it"
      : !why.live ? "it has expired" : !why.covers ? "it does not cover every email asked for" : why.spent ? "some of these emails were already done under it" : "it could not be used";
    fail(409, `Not approved: ${reason}. Ask Lakshmi to approve these emails.`, "not_approved");
  }
  return r;
}

// ── P2b: approvals the connector asks for (pending until Lakshmi approves them in Alcance) ─────────────────────────

/** A pending request for exactly these emails, open for 24 hours. Only Lakshmi's master key can approve it. */
export async function requestApproval(q: Q, p: { kind: ApprovalKind; email_ids: string[]; summary: Row; requestedBy: string; id: string; now: Date }): Promise<Row> {
  if (!APPROVAL_KINDS.includes(p.kind)) fail(400, "kind must be send_plan or mark_ready", "bad_kind");
  const items = ids(p.email_ids);
  if (!items.length || items.length > 500) fail(400, "A request lists 1 to 500 emails", "bad_items");
  const [r] = await q`insert into approvals (id, kind, items, status, requested_by, summary, approved_by, approved_at, expires_at)
                      values (${p.id}, ${p.kind}, ${q.json(items as never)}, 'pending', ${p.requestedBy}, ${q.json(p.summary as never)}, null, null, ${new Date(p.now.getTime() + 24 * 3_600_000)})
                      returning id, kind, items, status, expires_at`;
  return { ...r, expires_at: new Date(r.expires_at as string).toISOString() };
}

/** Lakshmi's decision on a pending request (master key, on /approve/<id>): approved for 24 hours from now, or cancelled. */
export async function decideRequest(q: Q, id: string, decision: "approve" | "cancel", approvedBy: string): Promise<Row> {
  const [r] = decision === "approve"
    ? await q`update approvals set status = 'approved', approved_by = ${approvedBy}, approved_at = now(), expires_at = now() + interval '24 hours'
              where id = ${id} and status = 'pending' and expires_at > now() returning id, kind, status, expires_at`
    : await q`update approvals set status = 'cancelled' where id = ${id} and status = 'pending' returning id, kind, status, expires_at`;
  if (!r) {
    const [why] = await q`select status, expires_at > now() as live from approvals where id = ${id}`;
    fail(409, !why ? "There is no such request" : why.status !== "pending" ? `This request is already ${String(why.status)}` : "This request has expired", "not_pending");
  }
  return { ...r, expires_at: new Date(r.expires_at as string).toISOString() };
}

/** Marks emails of an approved approval as done without using them (dropped before a send or mark-ready). */
export async function dropFromApproval(q: Q, approvalId: string, emailIds: string[]): Promise<void> {
  const want = ids(emailIds);
  if (!want.length) return;
  const w = q.json(want as never);
  await q`update approvals set done = done || ${w},
            status = case when items <@ (done || ${w}) then 'used' else status end,
            used_at = case when items <@ (done || ${w}) then now() else used_at end
          where id = ${approvalId} and status = 'approved' and items @> ${w} and not (done ?| ${want}::text[])`;
}
