// P4 part D: write one email with the backup writer (Gemini), check it, send it back ONCE with the reasons, then stop.
// The draft is returned either way; the app's own code checks (codeCheckDraft) then give it "Check this" or "Blocked". Never "Ready".
import { statusOf, wordCount, type Hit } from "../messagerules";
import { cityOf } from "../angle";
import type { WriteInput, Written } from "../sql/emails";
import { checkEmail, mustFix } from "./checks";
import { greeting, leadEvidence, openingLines } from "./evidence";
import { GeminiError, type GeminiCall } from "./gemini";
import { proofLine, stepRow, systemPrompt } from "./rules";
import { forLead, tradeLines } from "../fourstep";
import type { StepInputs } from "../fourstep";
import { DEFAULT_OFFERS, fillOffer, type Offers } from "../offers";

export type WriterDeps = { gemini: GeminiCall; rules: string; inputs?: StepInputs };
const code = (c: string) => Object.assign(new Error(c), { code: c });
const str = (v: unknown) => (typeof v === "string" ? v : "");

function userPrompt(input: WriteInput, rules: string, proof: string, offers: Offers): string {
  const lead = input.lead as Record<string, unknown>;
  const n = input.step;
  const town = cityOf(str(lead.address));
  const lines = [
    `WRITE EMAIL ${n} of 4`,
    `Greeting to use: ${greeting(lead)}`,
    `Rules for this email (from the rules file): ${stepRow(rules, n) || `Email ${n}`}`,
    ...(n <= 3 ? [`${n === 1 ? "The offer (use these words in your closing yes/no question" : "The offer, word for word (as your closing question"}; from Settings, it wins over the rules file): "${fillOffer([offers.email1, offers.email2, offers.email3][n - 1], str(lead.name))}"`] : []),
    ...(n === 3 ? [`The proof line, word for word (from Settings; it wins over the rules file): "${proof}"`] : []),
    "",
    `Business: ${str(lead.name) || "this business"}`,
    ...(town ? [`Town: ${town}`] : []),
    ...(n === 1 ? openingLines(lead) : []),
    ...(tradeLines(lead, n) ? [tradeLines(lead, n)] : []),
    "Saved facts about them (use only these; never claim anything else about this business):",
    ...(leadEvidence(lead).length ? leadEvidence(lead).map((e) => `- ${e}`) : ["- (none)"]),
  ];
  if (input.previous_steps.length) {
    lines.push("", "EARLIER EMAILS TO THIS BUSINESS (do not repeat their wording; each email gives a new reason to reply):");
    for (const p of input.previous_steps) lines.push(`Email ${p.step} subject: ${p.subject}`, p.body_text, "---");
  }
  if (n === 1 && input.others.length) lines.push("", "OTHER FIRST EMAILS IN THIS CAMPAIGN (do not copy their wording): " + input.others.slice(0, 6).map((o) => `"${o.subject}"`).join(", "));
  if (n > 1) lines.push("", "This email is a reply in email 1's thread. Do not write a subject: leave it out (it is set to email 1's subject).");
  lines.push("", `Write email ${n} now.`);
  return lines.join("\n");
}

function parse(json: unknown): { subject: string; body: string } {
  const j = (json ?? {}) as Record<string, unknown>;
  const body = str(j.body ?? j.body_text).trim();
  if (!body) throw code("writer_bad_answer");
  return { subject: str(j.subject).trim(), body };
}

const reasons = (hits: Hit[]) => hits.map((h) => `- ${h.label}${h.excerpt ? ` ("${h.excerpt}")` : ""}. ${h.because}`.slice(0, 260));

export async function writeEmail(input: WriteInput, deps: WriterDeps): Promise<Written> {
  const system = systemPrompt(deps.rules);
  const proof = (deps.inputs && forLead(deps.inputs, input.lead as Record<string, unknown>).proofLine) ?? proofLine(deps.rules);
  const offers = deps.inputs?.offers ?? DEFAULT_OFFERS;
  const user = userPrompt(input, deps.rules, proof, offers);
  const lead = input.lead as Record<string, unknown>;
  const ctx = { proofLine: proof, businessName: str(lead.name) || null, earlierChars: input.previous_steps.map((p) => p.body_text.length), earlierTexts: input.previous_steps.map((p) => p.body_text) };
  const ask = async (extra = "") => {
    let a;
    try { a = await deps.gemini({ system, user: user + extra }); } catch (e) { if (e instanceof GeminiError || (e as { kind?: unknown })?.kind) throw e; throw e; }
    return { ...parse(a.json), model: a.model };
  };
  // Emails 2-4 are replies in email 1's thread: the subject is always email 1's, whatever the model wrote.
  const first = input.previous_steps.find((p) => p.step === 1)?.subject ?? "";
  const subjectOf = (d: { subject: string }) => (input.step > 1 ? first : d.subject);
  let draft = await ask();
  draft.subject = subjectOf(draft);
  let hits = mustFix(checkEmail(input.step, draft.subject, draft.body, ctx, offers));
  let retried = false;
  if (hits.length) {
    retried = true;
    draft = await ask(`\n\nYOUR DRAFT HAD THESE PROBLEMS. Rewrite the whole email and fix every one, keeping to the rules:\n${reasons(hits).join("\n")}\n\nYour draft was:\n${input.step > 1 ? "" : `Subject: ${draft.subject}\n`}${draft.body}`);
    draft.subject = subjectOf(draft);
    hits = mustFix(checkEmail(input.step, draft.subject, draft.body, ctx, offers));
  }
  const soft = checkEmail(input.step, draft.subject, draft.body, ctx, offers).filter((h) => h.level === "soft");
  return {
    subject: draft.subject, body_text: draft.body, model: draft.model,
    meta: { backup_writer: true, retried, hits_after_retry: hits.length, soft_hits: soft.length, words: wordCount(draft.body), status_hint: statusOf([...hits, ...soft]).status },
  };
}
