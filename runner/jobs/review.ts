// The AI review of saved drafts on Postgres (items 2 and 3): the reviewer of lib/writer/review.ts, the free code checks of a
// saved draft on top (a blocked draft stays blocked whatever the AI says), and a verdict is saved only if the draft did not change.
import { reviewMany, reviewFourStepLead, reviewFields, DEFAULT_OFFER, type ReviewDeps, type ReviewItem, type ReviewOutcome, type ReviewableEmail } from "../../netlify/functions/lib/writer/review";
import { savePatch } from "../../netlify/functions/lib/sql/emails.ts";
import { codeCheckDraft, socialRatingUsed } from "../../netlify/functions/lib/sql/emailchecks.ts";
import { leadRecord } from "../../netlify/functions/lib/sql/leads.ts";
import { forLead, resolveInputs, checkSequence, mergeStatus } from "../../netlify/functions/lib/fourstep";
import { dedupeReasons, RULES_VERSION } from "../../netlify/functions/lib/messagerules";
import type { GeminiCall } from "../../netlify/functions/lib/writer/gemini";
import { inTx } from "../tx.ts";
import type { Q, Settings } from "./aiclient.ts";

type Row = Record<string, unknown>;
type Status = "ready" | "check" | "blocked";
const RANK: Record<Status, number> = { ready: 0, check: 1, blocked: 2 };
const FATAL = ["auth", "model_unavailable"];

export type ReviewStats = { reviewer_calls: number; drafts_per_reviewer_call: number[] };

/** The reviewer's AI calls. A refused key or an unknown model stops the job: no draft is marked "not reviewed" for it. */
function reviewer(gemini: GeminiCall, stats: ReviewStats) {
  let fatal: unknown = null;
  const deps: ReviewDeps = {
    ask: async (req) => {
      stats.reviewer_calls++;
      try { return await gemini(req); }
      catch (e) { if (FATAL.includes(String((e as { kind?: unknown })?.kind))) fatal = e; throw e; }
    },
    onBatch: (n) => stats.drafts_per_reviewer_call.push(n),
  };
  return { deps, stop: () => { if (fatal) throw fatal; } };
}

/** The worse of the reviewer's verdict and the code checks of the text as saved. */
function worse(a: { status: Status; reasons: string[] }, b: { status: Status; reasons: string[] }) {
  return { status: RANK[b.status] > RANK[a.status] ? b.status : a.status, reasons: dedupeReasons([...a.reasons, ...b.reasons]).slice(0, 6) };
}

/** Saves onto a draft that is still unsent and unchanged since it was read (an edit made meanwhile keeps its own check). */
async function saveVerdict(q: Q, row: Row, patch: Row): Promise<void> {
  await inTx(q, async (tx) => {
    const [same] = await tx`select id from emails where id = ${row.id as string} and status = 'drafted' and date_trunc('milliseconds', updated_at) = ${row.updated_at as string}::timestamptz for update`;
    if (same) await savePatch(tx, same.id as string, { ...patch, rules_version: RULES_VERSION, updated_at: new Date().toISOString() });
  });
}

/**
 * Reviews the given drafts (emailRecord rows) of one campaign: each four-step lead's emails together, everything else in
 * groups. `onDone` gets the number finished so far. No rewrite by the writer: the reviewer's own one rewrite only.
 */
export async function reviewDrafts(q: Q, campaignId: string, rows: Row[], o: { gemini: GeminiCall; settings: Settings; stats: ReviewStats }, onDone: (n: number) => Promise<void> = async () => {}): Promise<void> {
  const r = reviewer(o.gemini, o.stats);
  let done = 0;
  const four = rows.filter((x) => x.framework === "four-step");
  for (const leadId of [...new Set(four.map((x) => String(x.lead_id)))]) {
    const mine = four.filter((x) => String(x.lead_id) === leadId);
    const [leadRow] = await q`select * from leads where id = ${leadId} and campaign_id = ${campaignId} and merged_into is null`;
    if (leadRow) {
      const lead = leadRecord(leadRow) as Row;
      const all = await q`select * from emails where campaign_id = ${campaignId} and lead_id = ${leadId} and framework = 'four-step' and status <> 'failed' and not is_duplicate order by step, created_at`;
      const steps = all.map((e) => ({ step: e.step as 1 | 2 | 3 | 4, subject: String(e.subject ?? ""), body: String(e.body_text ?? "") }));
      const inputs = forLead(resolveInputs(o.settings as Parameters<typeof resolveInputs>[0], String(lead.name ?? "")), lead);
      const checks = checkSequence(steps, inputs, { ratingElsewhere: await socialRatingUsed(q, campaignId, leadId, lead.name as string | null) });
      const rv = await reviewFourStepLead(lead, steps, checks, inputs, r.deps);
      r.stop();
      for (const row of mine) {
        const code = checks.find((c) => c.step === row.sequence_position);
        if (!code) continue;
        const final = worse(mergeStatus(code, rv.verdicts.find((v) => v.step === row.sequence_position)), await codeCheckDraft(q, row, o.settings));
        await saveVerdict(q, row, { review_status: final.status, review_reasons: final.reasons, reviewed_by: rv.model ?? "code checks", reviewed_at: new Date().toISOString() });
      }
    }
    done += mine.length;
    await onDone(done);
  }

  const rest = rows.filter((x) => x.framework !== "four-step");
  if (!rest.length) return;
  const [camp] = await q`select default_sender_offer from campaigns where id = ${campaignId}`;
  const offer = String(camp?.default_sender_offer ?? "").trim() || String(o.settings.default_sender_offer ?? "").trim() || DEFAULT_OFFER;
  const firsts = (await q`select id, subject, body_text, created_at from emails where campaign_id = ${campaignId} and step = 1 and status <> 'failed' and not is_duplicate and body_text is not null order by created_at, id`).map(emailRecordLite);
  const items: ReviewItem[] = [];
  for (const row of rest) {
    const [leadRow] = await q`select * from leads where id = ${String(row.lead_id)} and campaign_id = ${campaignId} and merged_into is null`;
    if (!leadRow) { done++; continue; }
    const others = firsts.filter((e) => e.created_at < String(row.created_at ?? "") && e.id !== row.id).map((e) => ({ subject: e.subject, body: e.body }));
    items.push({ id: row.id as string, email: row as unknown as ReviewableEmail, lead: leadRecord(leadRow) as ReviewItem["lead"], rctx: { offer, others } });
  }
  const byId = new Map(rest.map((x) => [x.id as string, x]));
  await reviewMany(items, r.deps, async (id, outcome: ReviewOutcome) => {
    r.stop();
    const row = byId.get(id)!;
    const fields = reviewFields(outcome, row.review_history);
    const text = { ...row, subject: fields.subject ?? row.subject, body_text: fields.body_text ?? row.body_text };
    const final = worse({ status: outcome.status as Status, reasons: outcome.reasons }, await codeCheckDraft(q, text, o.settings));
    await saveVerdict(q, row, { ...fields, review_status: final.status, review_reasons: final.reasons });
    await onDone(++done);
  });
}

const emailRecordLite = (e: Row) => ({ id: e.id as string, subject: String(e.subject ?? ""), body: String(e.body_text ?? ""), created_at: (e.created_at as Date).toISOString() });
