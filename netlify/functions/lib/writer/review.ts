// The AI reviewer of saved drafts, moved out of command.ts (batch 13 Dec, item 2) so the job runners can use it. Same prompts, same
// order (free code checks, then the AI, one rewrite at most), same verdicts. The caller passes the AI call in; nothing is read
// from or written to any store here.

import { dedupeReasons } from "../messagerules";
import { greetingFor, normalizeDraft, textToHtml } from "../outreach";
import { leadHours, realTrade } from "../sitecheck";
import { pickAngle, leadDetails, cityOf, checkModelDraft, callsOnly, type AngleCode, type Fact } from "../angle";
import { evidenceFor, codeReview, unbackedFactClaims, factsForReviewer, parseVerdict, type ReviewLead, type ReviewStatus } from "../review";
import { REVIEW_SYSTEM_PROMPT, EXAMPLE_BODIES } from "../prompts";
import { resolveInputs, checkSequence, FOUR_STEP_REVIEW_PROMPT, parseReview } from "../fourstep";

/** Used when neither the campaign nor Settings has a sender offer. */
export const DEFAULT_OFFER = "We set up AI assistants that answer phone calls for home-service businesses, take the details and pass every enquiry to the owner.";

/** One AI call for the reviewer. A provider error must carry `kind` (daily_quota, rate_limited, ...); an unreadable answer must not. */
export type ReviewDeps = {
  ask: (req: { system: string; user: string; temperature?: number }) => Promise<{ json: unknown; model: string }>;
  onBatch?: (drafts: number) => void;
  log?: (tag: "review" | "four-step-review", data: Record<string, unknown>) => void;
};

const kindOf = (e: unknown): string | null => (typeof (e as { kind?: unknown })?.kind === "string" ? (e as { kind: string }).kind : null);
/** A failure of the provider itself. An answer that could not be read is not one: those drafts are asked again, then left "check". */
const providerFailed = (e: unknown): boolean => kindOf(e) !== null && kindOf(e) !== "bad_answer";

// ── AI reviewer ───────────────────────────────────────────────────────
// Order for every draft: free code checks first (blocked / wording failures never reach the model), then
// the AI reviewer in groups of up to 5 drafts per call, then ONE rewrite at most (counting a writer
// retry), which is checked by code and by a second review before it can be "ready".

export type ReviewOutcome = {
  status: ReviewStatus;
  reasons: string[];
  reviewed_by: string | null;
  rewrites_used?: number;
  rewritten?: { subject: string; body_text: string; body_html: string; original: { subject: string; body_text: string; body_html: string } };
};

export type ReviewableEmail = { id?: string; subject: string; body_text: string; body_html: string; sequence_position?: number; fact_used?: number | null; draft_facts?: Fact[]; check_reasons?: string[]; angle?: string; created_at?: string; rewrites_used?: number };
export type ReviewContext = {
  offer?: string;
  others?: Array<{ subject: string; body: string }>;
  /** Sends the draft back to the writer once with the exact code failures; null when that is not possible. */
  redraft?: (failures: string[]) => Promise<{ subject: string; body: string } | null>;
};
export type ReviewItem = { id: string; email: ReviewableEmail; lead: ReviewLead & Record<string, unknown>; rctx: ReviewContext };

export const REVIEW_BATCH = 5;
export const VERDICTS = ["ready", "check", "blocked"];

type Prep = {
  item: ReviewItem;
  greeting: string | null;
  forModel: ReviewLead;
  plan: ReturnType<typeof pickAngle>;
  firstEmail: boolean;
  crCheck: string[];
  codeChecks: (subject: string, body: string) => string[];
  subject: string;
  body: string;
  found: string[];
  rewritesUsed: number;
  redrafted: { subject: string; body: string } | null;
};

/** Everything that needs no AI. Returns a final outcome (blocked, or failed code checks) or the data for the AI step. */
async function prepareReview(item: ReviewItem): Promise<{ outcome?: ReviewOutcome; prep?: Prep }> {
  const { email, lead, rctx } = item;
  const greeting = greetingFor(lead as Parameters<typeof greetingFor>[0]);
  const hours = leadHours(lead as Parameters<typeof leadHours>[0]);
  const forModel: ReviewLead = { ...lead, hours_summary: hours?.summary ?? null };
  const cr = codeReview(forModel, greeting, typeof email.fact_used === "number");
  // A claim about how long the business has existed must be backed by a saved detail from its own site (a person's years of experience does not count).
  const ageClaim = /\bin business\b|\bsince (?:19|20)\d\d\b|\b(?:over|more than|nearly)?\s*\d{2}\+?[- ]years?\b[^.]{0,30}\b(?:business|serving|family|company)\b|\bfor (?:over |more than )?\d{2}\+? years\b/i.exec(email.body_text);
  if (ageClaim && !leadDetails(lead as Parameters<typeof leadDetails>[0]).some((d) => d.kind === "since" || d.kind === "years")) cr.blocked.push(`Says how long the business has been around ("${ageClaim[0].trim()}"), but no page of its own site says so. Re-check the website.`);
  cr.blocked.push(...unbackedFactClaims(email.body_text, (lead.site_check as { facts?: Array<{ key: string; value: boolean | "unknown" }> } | null | undefined)?.facts));
  if (cr.blocked.length > 0) return { outcome: { status: "blocked", reasons: [...cr.blocked, ...cr.check], reviewed_by: "code checks", rewrites_used: email.rewrites_used ?? 0 } };
  const firstEmail = (email.sequence_position ?? 1) <= 1;
  const plan = pickAngle(lead as Parameters<typeof pickAngle>[0]);
  const realTradeNow = (lead.site_check as { real_trade?: string | null } | null | undefined)?.real_trade ?? realTrade(lead.category as string | null, lead.name as string | null);
  const offer = rctx.offer?.trim() ?? "";
  const details = leadDetails(lead as Parameters<typeof leadDetails>[0]);
  const codeChecks = (subject: string, body: string): string[] =>
    firstEmail
      ? checkModelDraft(
          { subject, body, fact_used: email.fact_used ?? null, opening_style: "" },
          email.draft_facts?.length ?? (typeof email.fact_used === "number" ? 1 : 0),
          { phoneOnlyOk: email.angle === "phone_only", callsOnly: plan.calls_only ?? callsOnly((email.angle ?? "") as AngleCode), noHours: plan.no_hours === true, trade: realTradeNow, copySources: offer ? [offer, ...EXAMPLE_BODIES] : EXAMPLE_BODIES, others: rctx.others ?? [], ignoreWords: [String(lead.name ?? ""), cityOf(String(lead.address ?? ""))], details, businessName: String(lead.name ?? "") },
        )
      : [];
  let subject = email.subject;
  let body = email.body_text;
  let found = codeChecks(subject, body);
  let rewritesUsed = email.rewrites_used ?? 0;
  let redrafted: Prep["redrafted"] = null;
  if (found.length > 0) {
    // Back to the writer ONCE (if it has not been rewritten already); still failing = "Check this", never sent to the AI reviewer.
    if (rewritesUsed < 1 && rctx.redraft) {
      let nd: { subject: string; body: string } | null = null;
      try { nd = await rctx.redraft(found); } catch (e) { if (kindOf(e) === "daily_quota") throw e; }
      rewritesUsed = 1;
      if (nd) {
        redrafted = { subject: nd.subject, body: normalizeDraft({ subject: nd.subject, body_text: nd.body, body_html: "" }, greeting, { firstEmail }).body_text };
        subject = redrafted.subject;
        body = redrafted.body;
        found = codeChecks(subject, body);
      }
    }
    if (found.length > 0) {
      const outcome: ReviewOutcome = { status: "check", reasons: dedupeReasons([...found.map((f) => `Code check: ${f}`), ...cr.check]), reviewed_by: "code checks", rewrites_used: rewritesUsed };
      if (redrafted) outcome.rewritten = { subject, body_text: body, body_html: textToHtml(body), original: { subject: email.subject, body_text: email.body_text, body_html: email.body_html } };
      return { outcome };
    }
  }
  return { prep: { item, greeting, forModel, plan, firstEmail, crCheck: cr.check, codeChecks, subject, body, found, rewritesUsed, redrafted } };
}

type Entry = { prep: Prep; subject: string; body: string; findings: string[] };
type VerdictAnswer = { verdict: ReturnType<typeof parseVerdict>; model: string };

/** One reviewer call for up to 5 drafts of one campaign. Entries the model skipped or garbled are asked again on their own, once. */
async function askBatch(entries: Entry[], deps: ReviewDeps, retry = true): Promise<Map<string, VerdictAnswer | null>> {
  const out = new Map<string, VerdictAnswer | null>();
  if (entries.length === 0) return out;
  const first = entries[0].prep;
  deps.onBatch?.(entries.length);
  const payload = entries.map((e) => ({
    ID: e.prep.item.id,
    DRAFT: { subject: e.subject, body: e.body },
    GREETING_EXPECTED: e.prep.greeting ? `${e.prep.greeting},` : "Hi there,",
    EMAIL_STEP: e.prep.item.email.sequence_position ?? 1,
    FACTS_GIVEN_TO_WRITER: e.prep.item.email.draft_facts ?? "unknown (older draft)",
    SAVED_EVIDENCE: evidenceFor(e.prep.forModel),
    WEBSITE_FACTS: factsForReviewer((e.prep.forModel.site_check as { facts?: Array<{ key: string; value: unknown; evidence: { text: string }; no_autolink?: boolean }> } | null | undefined)?.facts),
    CODE_FINDINGS: e.findings,
    ANGLE_GIVEN_TO_WRITER: e.prep.plan.angle.line,
    OTHER_EMAILS_IN_CAMPAIGN: (e.prep.item.rctx.others ?? []).slice(-3).map((o) => o.body.slice(0, 400)),
  }));
  // An answer that is not valid JSON counts as "no usable answers": every draft is then asked again alone, once.
  const r = await deps.ask(
    { system: REVIEW_SYSTEM_PROMPT, user: JSON.stringify({ DRAFTS: payload, SENDER_OFFER: first.item.rctx.offer?.trim() || null, WRITER_EXAMPLES: EXAMPLE_BODIES }), temperature: 0 },
  ).catch((e) => { if (providerFailed(e)) throw e; return { json: null as unknown, model: "" }; });
  const j = r.json as unknown;
  const arr: unknown[] = Array.isArray(j) ? j : Array.isArray((j as { results?: unknown })?.results) ? ((j as { results: unknown[] }).results) : j && typeof j === "object" && entries.length === 1 && "verdict" in (j as object) ? [{ ...(j as object), id: entries[0].prep.item.id }] : [];
  for (const raw of arr) {
    const o = raw as Record<string, unknown> | null;
    if (!o || typeof o !== "object" || typeof o.id !== "string" || typeof o.verdict !== "string" || !VERDICTS.includes(o.verdict.toLowerCase())) continue;
    if (!entries.some((e) => e.prep.item.id === o.id) || out.has(o.id)) continue;
    out.set(o.id, { verdict: parseVerdict(o), model: r.model });
  }
  const missing = entries.filter((e) => !out.has(e.prep.item.id));
  for (const m of missing) {
    if (retry) {
      const again = await askBatch([m], deps, false);
      out.set(m.prep.item.id, again.get(m.prep.item.id) ?? null);
    } else out.set(m.prep.item.id, null);
  }
  return out;
}

/**
 * Reviews drafts of ONE campaign: code checks first, then the AI in groups of up to 5. Calls onOutcome as each
 * draft is final. A daily Gemini limit is rethrown so the job can pause; every draft finished before it is already reported.
 */
export async function reviewMany(items: ReviewItem[], deps: ReviewDeps, onOutcome: (id: string, o: ReviewOutcome) => Promise<void> | void): Promise<void> {
  const ready: Prep[] = [];
  for (const it of items) {
    const { outcome, prep } = await prepareReview(it);
    if (outcome) await onOutcome(it.id, outcome);
    else if (prep) ready.push(prep);
  }
  const notYet = (e: unknown) => (e instanceof Error ? e.message : "the reviewer did not answer");
  for (let i = 0; i < ready.length; i += REVIEW_BATCH) {
    const chunk = ready.slice(i, i + REVIEW_BATCH);
    const entries1: Entry[] = chunk.map((p) => ({ prep: p, subject: p.subject, body: p.body, findings: p.found }));
    const finish = async (p: Prep, o: ReviewOutcome) => {
      const out: ReviewOutcome = { ...o, rewrites_used: Math.max(o.rewrites_used ?? 0, p.rewritesUsed) };
      if (p.redrafted && !out.rewritten) out.rewritten = { subject: p.subject, body_text: p.body, body_html: textToHtml(p.body), original: { subject: p.item.email.subject, body_text: p.item.email.body_text, body_html: p.item.email.body_html } };
      deps.log?.("review", { lead: p.item.lead.name, status: out.status, reasons: out.reasons, reviewed_by: out.reviewed_by, rewrites_used: out.rewrites_used ?? 0, ...(out.rewritten ? { rewritten_subject: out.rewritten.subject, rewritten_body: out.rewritten.body_text, original_subject: out.rewritten.original.subject } : {}) });
      await onOutcome(p.item.id, out);
    };
    let answers: Map<string, VerdictAnswer | null>;
    try {
      answers = await askBatch(entries1, deps);
    } catch (e) {
      if (kindOf(e) === "daily_quota") throw e;
      for (const p of chunk) await finish(p, { status: "check", reasons: dedupeReasons([`Not reviewed yet: ${notYet(e)}`.slice(0, 200), ...p.crCheck]), reviewed_by: null });
      continue;
    }
    const second: Entry[] = [];
    const rewriteOf = new Map<string, { v: VerdictAnswer; rw: { subject: string; body: string } }>();
    for (const p of chunk) {
      const a = answers.get(p.item.id);
      if (!a) { await finish(p, { status: "check", reasons: dedupeReasons(["The reviewer's answer for this draft was missing or unreadable.", ...p.crCheck]), reviewed_by: null }); continue; }
      const v = a.verdict;
      const extra = [...p.crCheck, ...p.found.map((f) => `Check: ${f}`)];
      if (v.status === "blocked") { await finish(p, { status: "blocked", reasons: dedupeReasons([...v.reasons, ...extra]), reviewed_by: a.model }); continue; }
      if (v.status === "ready" && extra.length === 0) { await finish(p, { status: "ready", reasons: v.reasons, reviewed_by: a.model }); continue; }
      if (v.status === "ready") { await finish(p, { status: "check", reasons: dedupeReasons([...v.reasons, ...extra]), reviewed_by: a.model }); continue; }
      if (v.problem === "wording" && v.rewrite) {
        if (p.rewritesUsed >= 1) { await finish(p, { status: "check", reasons: dedupeReasons([...v.reasons, "It was already rewritten once, so a person should look at it.", ...extra]), reviewed_by: a.model }); continue; }
        // The ONE rewrite: checked by code now, by a second review next.
        const body_text = normalizeDraft({ subject: v.rewrite.subject, body_text: v.rewrite.body, body_html: "" }, p.greeting, { firstEmail: p.firstEmail }).body_text;
        const codeFails = p.codeChecks(v.rewrite.subject, body_text);
        if (codeFails.length > 0) { await finish(p, { status: "check", reasons: dedupeReasons([...v.reasons, ...codeFails.map((f) => `The rewrite still failed: ${f}`), ...p.crCheck]), reviewed_by: a.model, rewrites_used: 1 }); continue; }
        rewriteOf.set(p.item.id, { v: a, rw: { subject: v.rewrite.subject, body: body_text } });
        second.push({ prep: p, subject: v.rewrite.subject, body: body_text, findings: [] });
        continue;
      }
      await finish(p, { status: "check", reasons: dedupeReasons([...v.reasons, ...extra]), reviewed_by: a.model });
    }
    if (second.length === 0) continue;
    let answers2: Map<string, VerdictAnswer | null>;
    try {
      answers2 = await askBatch(second, deps);
    } catch (e) {
      if (kindOf(e) === "daily_quota") throw e;
      for (const en of second) await finish(en.prep, { status: "check", reasons: dedupeReasons([`Not reviewed after the rewrite: ${notYet(e)}`.slice(0, 200), ...en.prep.crCheck]), reviewed_by: null });
      continue;
    }
    for (const en of second) {
      const p = en.prep;
      const first = rewriteOf.get(p.item.id)!;
      const a2 = answers2.get(p.item.id);
      if (a2 && a2.verdict.status === "ready" && p.crCheck.length === 0) {
        await finish(p, {
          status: "ready",
          reasons: [`Reworded by the reviewer: ${first.v.verdict.reasons.join(" ")}`.slice(0, 300)],
          reviewed_by: a2.model,
          rewrites_used: 1,
          rewritten: { subject: en.subject, body_text: en.body, body_html: textToHtml(en.body), original: { subject: p.item.email.subject, body_text: p.item.email.body_text, body_html: p.item.email.body_html } },
        });
      } else {
        await finish(p, { status: "check", reasons: [...first.v.verdict.reasons, ...(a2 ? a2.verdict.reasons.map((r) => `After rewrite: ${r}`) : ["After the rewrite the reviewer gave no usable answer."]), ...p.crCheck].slice(0, 6), reviewed_by: a2?.model ?? first.v.model, rewrites_used: 1 });
      }
    }
  }
}

/** The review fields to store on an email record. */
export function reviewFields(o: ReviewOutcome, prevHistory?: unknown): Record<string, unknown> {
  const fields: Record<string, unknown> = { review_status: o.status, review_reasons: o.reasons, reviewed_by: o.reviewed_by, reviewed_at: o.reviewed_by ? new Date().toISOString() : null };
  if (typeof o.rewrites_used === "number") fields.rewrites_used = o.rewrites_used;
  if (o.rewritten) {
    fields.subject = o.rewritten.subject;
    fields.body_text = o.rewritten.body_text;
    fields.body_html = o.rewritten.body_html;
    fields.review_history = [...(Array.isArray(prevHistory) ? prevHistory : []), { at: new Date().toISOString(), kind: "original_before_rewrite", ...o.rewritten.original }];
  }
  return fields;
}

// ── The four-step sequence: one call per lead ──

export function a3Context(lead: Record<string, unknown>) {
  const plan = pickAngle(lead as Parameters<typeof pickAngle>[0]);
  const details = leadDetails(lead as Parameters<typeof leadDetails>[0]);
  const greeting = greetingFor(lead as Parameters<typeof greetingFor>[0]) ?? "Hi there";
  const real = ((lead.site_check as { real_trade?: string | null } | null | undefined)?.real_trade) ?? realTrade(typeof lead.category === "string" ? lead.category : null, typeof lead.name === "string" ? lead.name : null);
  const trade = real ?? (typeof lead.category === "string" && lead.category ? lead.category : "home services");
  return { plan, details, greeting, trade, city: cityOf(typeof lead.address === "string" ? lead.address : undefined) };
}

/** The AI structure review for one lead's four emails (one call). Returns one verdict per step; any failure of the call but a quota error gives none. */
export async function reviewFourStepLead(lead: Record<string, unknown>, steps: Array<{ step: number; subject: string; body: string }>, checks: ReturnType<typeof checkSequence>, inp: ReturnType<typeof resolveInputs>, deps: ReviewDeps) {
  const c = a3Context(lead);
  const evidence = {
    business: lead.name ?? null, city: c.city, greeting_expected: c.greeting,
    owner: { name: lead.owner_name ?? null, confidence: lead.owner_confidence ?? null },
    google_rating: typeof lead.rating === "number" ? lead.rating : null, google_reviews: typeof lead.reviews_count === "number" ? lead.reviews_count : null,
    true_details: c.details.map((d) => d.text), facts: c.plan.facts.map((f) => f.text),
    fit_warnings: [(lead.site_check as { not_home_service?: string | null } | null | undefined)?.not_home_service].filter(Boolean),
  };
  const user = JSON.stringify({ LEAD: lead.name ?? "", SENDER_SETTINGS: { proof_line: inp.proofLine || null, free_thing_1: inp.freeAsset1 || null, free_thing_2: inp.freeAsset2 || null }, SAVED_EVIDENCE: evidence, EMAILS: steps.map((s) => ({ step: s.step, subject: s.step === 1 ? s.subject : "(same thread)", body: s.body })), CODE_FINDINGS: checks.map((x) => ({ step: x.step, problems: x.reasons })) });
  try {
    const ans = await deps.ask({ system: FOUR_STEP_REVIEW_PROMPT, user, temperature: 0.1 });
    deps.log?.("four-step-review", { lead: lead.name, model: ans.model, verdicts: parseReview(ans.json).map((v) => `${v.step}:${v.verdict}`) });
    return { verdicts: parseReview(ans.json), model: ans.model };
  } catch (err) {
    if (kindOf(err) === "daily_quota" || kindOf(err) === "rate_limited") throw err;
    return { verdicts: [], model: null as string | null };
  }
}

