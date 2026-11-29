// P2b (C3): approvals the connector asks for, and spending them. The connector can only *request*; Lakshmi approves on
// /approve/<id> with her master key; then send_approved_plan / mark_ready_approved do exactly what was approved, once.
// Before each send every email is checked again: anything that has since replied, bounced, opted out or stopped being
// Ready is dropped (with the reason), never replaced. A send that runs out of time leaves the rest for the next call.
import { randomBytes } from "node:crypto";
import type { Q } from "../sql/leads.ts";
import type { Runner } from "../sql/send.ts";
import { CampaignError } from "../sql/campaigns.ts";
import type { AlcanceClient, Plan } from "../alcance/client.ts";
import { decideRequest, dropFromApproval, requestApproval } from "../alcance/approvals.ts";

type Row = Record<string, unknown>;
const fail = (status: number, message: string, code: string): never => { throw new CampaignError(status, message, { code }); };
export const newRequestId = (): string => randomBytes(16).toString("base64url").slice(0, 22);
const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

/** request_send_approval: the day's plan as a pending approval of exactly its email ids, and the link. Never sends. */
export async function requestSendApproval(run: Runner, client: AlcanceClient, p: { date?: string; campaign_id?: string }, o: { base: string; sessionId: string; now: Date }): Promise<Row> {
  const plan = await client.planSend(p.date, p.campaign_id);
  const ids = (plan.items ?? []).map((i) => i.email_id);
  if (!ids.length) return { status: "nothing_to_send", count: 0, day: plan.day ?? p.date ?? null, reason: plan.reason ?? null };
  const id = newRequestId();
  const byCampaign: Record<string, number> = {};
  for (const i of plan.items) byCampaign[i.campaign_id] = (byCampaign[i.campaign_id] ?? 0) + 1;
  const r = await run((q) => requestApproval(q, { kind: "send_plan", email_ids: ids, summary: { day: plan.day ?? p.date ?? null, count: ids.length, by_campaign: byCampaign },
    requestedBy: `connector:${o.sessionId}`, id, now: o.now }));
  return { approval_id: r.id, status: "pending", count: ids.length, day: plan.day ?? p.date ?? null, campaigns: Object.keys(byCampaign).length,
    link: `${o.base}/approve/${r.id}`, expires_at: r.expires_at,
    next: "Give Lakshmi the link. She approves in Alcance; then call send_approved_plan with this approval_id. A yes in chat is not an approval." };
}

/** request_mark_ready: drafts to be made Ready, as a pending approval. Blocked drafts can't be asked for. */
export async function requestMarkReady(run: Runner, emailIds: string[], o: { base: string; sessionId: string; now: Date }): Promise<Row> {
  const ids = [...new Set(emailIds)];
  if (!ids.length || ids.length > 100) fail(400, "email_ids must list 1 to 100 drafts", "bad_items");
  return run(async (q) => {
    const rows = await q`select id, status, review_status from emails where id = any(${ids}) and not is_duplicate`;
    if (rows.length !== ids.length) fail(404, "Some of these emails do not exist", "unknown_email");
    const blocked = rows.filter((r) => r.review_status === "blocked").map((r) => String(r.id));
    if (blocked.length) fail(409, `Blocked drafts can't be made Ready: ${blocked.join(", ")}. Fix them in Alcance first.`, "blocked");
    const sent = rows.filter((r) => r.status !== "drafted").map((r) => String(r.id));
    if (sent.length) fail(409, `These are not unsent drafts: ${sent.join(", ")}`, "not_draft");
    const id = newRequestId();
    const r = await requestApproval(q, { kind: "mark_ready", email_ids: ids, summary: { count: ids.length }, requestedBy: `connector:${o.sessionId}`, id, now: o.now });
    return { approval_id: r.id, status: "pending", count: ids.length, link: `${o.base}/approve/${r.id}`, expires_at: r.expires_at,
      next: "Give Lakshmi the link. She reads each draft and approves in Alcance; then call mark_ready_approved with this approval_id." };
  });
}

/** The approval to spend: of this kind and approved (else 409 not_approved with the reason, nothing done). */
async function spendable(q: Q, kind: string, approvalId: string): Promise<{ items: string[]; done: string[] }> {
  const [a] = await q`select kind, status, items, done, expires_at > now() as live from approvals where id = ${approvalId}`;
  const reason = !a ? "there is no such approval" : a.kind !== kind ? `it is a ${String(a.kind)} approval` : a.status === "pending" ? "it is waiting for Lakshmi to approve it in Alcance"
    : a.status === "used" ? "it was already used" : a.status === "cancelled" ? "Lakshmi cancelled it" : !a.live ? "it has expired" : null;
  if (reason) fail(409, `Not approved: ${reason}. Ask Lakshmi to approve it in Alcance.`, "not_approved");
  return { items: (a.items as string[]).map(String), done: (a.done as string[]).map(String) };
}

/** Why an approved email must not go now (null: it may go). */
function dropReason(e: Row): string | null {
  if (e.status !== "drafted") return `it is no longer an unsent draft (${String(e.status)})`;
  if (e.merged_into) return "its lead was merged into another";
  if (e.do_not_contact === true || e.stop_state === "do_not_contact") return "the lead opted out (do not contact)";
  if (e.stop_state === "replied") return "the lead replied";
  if (e.stop_state === "bounced") return "the address bounced";
  if (e.excluded === true) return "the lead was excluded";
  if (e.review_status !== "ready") return `it is not Ready any more (${String(e.review_status ?? "check")})`;
  return null;
}

export type SendOpts = { budgetMs?: number; batch?: number; clock?: () => number };

/** send_approved_plan: sends only the approval's emails that are still fine, in batches while time allows. */
export async function sendApprovedPlan(run: Runner, client: AlcanceClient, approvalId: string, o: SendOpts = {}): Promise<Row> {
  const budget = o.budgetMs ?? 7000, batch = Math.max(1, o.batch ?? 5), clock = o.clock ?? (() => Date.now());
  const t0 = clock();
  const { items, done } = await run((q) => spendable(q, "send_plan", approvalId));
  const open = items.filter((id) => !done.includes(id));
  const rows = await run((q) => q`select e.id, e.campaign_id, e.status, e.review_status, l.stop_state, l.do_not_contact, l.excluded, l.merged_into
                                  from emails e join leads l on l.id = e.lead_id where e.id = any(${open})`);
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  const dropped: Row[] = [], goes: Row[] = [];
  for (const id of open) {
    const e = byId.get(id);
    const why = e ? dropReason(e) : "it no longer exists";
    if (why) dropped.push({ email_id: id, reason: why }); else goes.push(e as Row);
  }
  if (dropped.length) await run((q) => dropFromApproval(q, approvalId, dropped.map((d) => String(d.email_id))));
  let sent = 0, i = 0;
  const failed: unknown[] = [], not_sent: unknown[] = [];
  while (i < goes.length) {
    if (i > 0 && clock() - t0 >= budget) break; // the rest waits for the next call (Netlify's 10-second limit)
    const part = goes.slice(i, i + batch);
    i += part.length;
    const plan: Plan = { items: part.map((e) => ({ email_id: String(e.id), campaign_id: String(e.campaign_id) })) };
    let r: Row;
    try {
      r = await client.send(plan, approvalId); // spends exactly these ids under the approval, then sends them
    } catch (e) {
      // A refusal of the approval itself spends nothing: pass it on. Anything after that (AgentMail down, no inbox) has
      // already spent these ids: say so plainly, stop, and leave the rest of the approval for a later call.
      if (e instanceof CampaignError && e.code === "not_approved") throw e;
      const reason = e instanceof Error ? e.message.slice(0, 200) : "the send failed";
      failed.push(...part.map((x) => ({ email_id: String(x.id), reason })));
      break;
    }
    sent += Number(r.sent ?? 0);
    failed.push(...((r.errors as unknown[]) ?? []));
    not_sent.push(...((r.not_sent as unknown[]) ?? []));
  }
  const remaining = goes.length - i;
  const [a] = await run((q) => q`select status from approvals where id = ${approvalId}`);
  const status = (a?.status as string) ?? null;
  const next = failed.length && status === "used"
    ? `Not everything was sent, and this approval is now used up: it can't be tried again. ${sent ? `${sent} went out. ` : "Nothing went out. "}Fix the cause, then ask for a new approval with request_send_approval.`
    : remaining ? "Time ran out (or a send failed): call send_approved_plan again with the same approval_id for the rest." : null;
  return { sent, dropped, failed, not_sent, remaining, approval_status: status, ...(next ? { next } : {}) };
}

/** mark_ready_approved: makes Ready only the approved drafts that are still unsent and not Blocked. */
export async function markReadyApproved(run: Runner, client: AlcanceClient, approvalId: string): Promise<Row> {
  const { items, done } = await run((q) => spendable(q, "mark_ready", approvalId));
  const open = items.filter((id) => !done.includes(id));
  const rows = await run((q) => q`select id, status, review_status from emails where id = any(${open})`);
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  const dropped: Row[] = [], ok: string[] = [];
  for (const id of open) {
    const e = byId.get(id);
    const why = !e ? "it no longer exists" : e.status !== "drafted" ? `it is no longer an unsent draft (${String(e.status)})` : e.review_status === "blocked" ? "it was Blocked after the request" : null;
    if (why) dropped.push({ email_id: id, reason: why }); else ok.push(id);
  }
  if (dropped.length) await run((q) => dropFromApproval(q, approvalId, dropped.map((d) => String(d.email_id))));
  const r = ok.length ? await client.markReady(ok, approvalId) : { ready: [] };
  return { ready: r.ready, dropped };
}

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
