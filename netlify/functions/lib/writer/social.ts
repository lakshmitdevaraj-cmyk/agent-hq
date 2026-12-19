// P4 part D3: one social message part (Facebook, Instagram, LinkedIn) by the backup writer, from docs/writing-rules.md section 5.
// first message = no offer; follow-up = refers back, the proof line, the ONE offer (the Settings follow-up text); last = says so, asks who handles calls.
// Checked with the app's own social rules (checkStep), plus the offer-matches-the-step check; one retry with the reasons, then returned as is.
import { checkStep, wordCount, type Hit, type StepKind } from "../messagerules";
import { SOCIAL_SPECS, SEQUENCE_SPECS, type SocialChannel, type SocialPartKey, type SocialType } from "../social";
import { cityOf } from "../angle";
import { leadEvidence, factHits, openingLines } from "./evidence";
import type { GeminiCall } from "./gemini";
import { proofLine, socialRow, systemPrompt } from "./rules";
import { forLead } from "../fourstep";
import type { StepInputs } from "../fourstep";
import { DEFAULT_OFFERS, fillOffer, socialOfferHits } from "../offers";
export { socialOfferHits };

const code = (c: string) => Object.assign(new Error(c), { code: c });
const str = (v: unknown) => (typeof v === "string" ? v : "");
export type PartKind = "note" | "first" | "follow_up" | "last";

/** Which rules row a part follows. */
export function partKind(type: SocialType, key: SocialPartKey): PartKind {
  if (key === "note") return "note";
  if (key === "follow_up") return "follow_up";
  if (key === "last") return "last";
  return type === "follow_up_email" || type === "follow_up_channel" ? "follow_up" : "first";
}
const STEP_OF: Record<PartKind, number> = { note: 1, first: 2, follow_up: 3, last: 4 };
const STEPKIND: Record<PartKind, StepKind> = { note: "linkedin_note", first: "social_first", follow_up: "social_follow_up", last: "social_last" };
const LOOK_BACK = /\bI (?:wrote|sent|emailed|messaged|mentioned|reached out)\b|\b(?:my|the) (?:last|earlier|first|previous) (?:email|message|note)\b|\blast (?:week|time)\b|\bthe other day\b/i;
/** A social follow-up refers back to the earlier message in one clause. */
export function referBackHitsSocial(kind: PartKind, text: string): Hit[] {
  if (kind !== "follow_up" || LOOK_BACK.test(text)) return [];
  return [{ id: "no_look_back", level: "hard", label: "The follow-up does not refer back", because: "Refer back to your earlier message in one clause before the proof line." }];
}

export type SocialPartInput = {
  channel: SocialChannel; type: SocialType; key: SocialPartKey;
  lead: Record<string, unknown>;
  /** Earlier messages to this business on this channel (this record's earlier parts, or messages already sent). */
  earlier: string[];
};
export type SocialPartResult = { text: string; model: string; retried: boolean; hits: Hit[] };

const reasons = (hits: Hit[]) => hits.map((h) => `- ${h.label}${h.excerpt ? ` ("${h.excerpt}")` : ""}. ${h.because}`.slice(0, 260));

export async function writeSocialPart(i: SocialPartInput, deps: { gemini: GeminiCall; rules: string; inputs?: StepInputs }): Promise<SocialPartResult> {
  const kind = partKind(i.type, i.key);
  const specs = i.type === "sequence" ? SEQUENCE_SPECS[i.channel] : SOCIAL_SPECS[i.channel].parts;
  const spec = specs.find((s) => s.key === i.key);
  const limits = kind === "note" ? "at most 200 characters" : i.channel === "instagram" ? "25 to 50 words (the first line is the observation)" : i.channel === "facebook" && kind === "first" ? "40 to 80 words" : kind === "first" ? "40 to 70 words" : "shorter than the first message";
  const proof = (deps.inputs && forLead(deps.inputs, i.lead).proofLine) ?? proofLine(deps.rules);
  const offers = deps.inputs?.offers ?? DEFAULT_OFFERS;
  const lead = i.lead, town = cityOf(str(lead.address));
  const first = str((lead.contact_name ?? "") as string).split(/\s+/)[0];
  const who = i.channel === "linkedin" ? (first ? `Address them as "${first}" (first name only).` : "No confirmed first name: do not use one.") : (first ? `The owner is confirmed: "${first}" may be used.` : "Facebook and Instagram go to the business page: use no first name.");
  const user = [
    `WRITE ${i.channel.toUpperCase()} ${i.key}`,
    `This is the ${kind === "note" ? "connection note" : kind === "first" ? "first message" : kind === "follow_up" ? "follow-up" : "last message"}. Length: ${limits}. ${who}`,
    `Rules row (from the rules file): ${socialRow(deps.rules, STEP_OF[kind]) || kind}`,
    ...(kind === "follow_up" ? [`Use the proof line exactly as written, without a domain name: "${proof}"`, `End with this offer, word for word: "${fillOffer(offers.social, str(i.lead.name))}"`] : []),
    "",
    `Business: ${str(lead.name) || "this business"}`,
    ...(town ? [`Town: ${town}`] : []),
    ...(kind === "first" ? openingLines(lead) : []),
    "Saved facts about them (use only these; never claim anything else about this business):",
    ...(leadEvidence(lead).length ? leadEvidence(lead).map((e) => `- ${e}`) : ["- (none)"]),
    ...(i.earlier.length ? ["", "EARLIER MESSAGES TO THIS BUSINESS ON THIS CHANNEL (do not repeat their wording):", ...i.earlier.map((t) => `> ${t}`)] : []),
    "",
    'Answer with JSON only: {"message": string}. Plain text, no emoji, no dashes, no exclamation marks, no links.',
  ].join("\n");
  const system = systemPrompt(deps.rules).replace(/Answer with JSON only: \{"subject": string, "body": string\}\.[^\n]*/, "");
  const ctx = { channel: i.channel, proofLine: proof, freeAsset: offers.social, businessName: str(lead.name) || null, earlierChars: i.earlier.map((t) => t.length) };
  const parse = (json: unknown) => { const t = str(((json ?? {}) as Record<string, unknown>).message ?? ((json ?? {}) as Record<string, unknown>).body).replace(/\r/g, "").trim(); if (!t) throw code("writer_bad_answer"); return t; };
  const hitsOf = (t: string) => [...checkStep(STEPKIND[kind], t, ctx), ...socialOfferHits(kind, t, offers), ...referBackHitsSocial(kind, t), ...(kind === "first" ? factHits(t, lead) : [])];
  const must = (h: Hit[]) => h.filter((x) => x.level === "hard");
  let a = await deps.gemini({ system, user });
  let text = parse(a.json), model = a.model, retried = false;
  let bad = must(hitsOf(text));
  if (bad.length) {
    retried = true;
    a = await deps.gemini({ system, user: `${user}\n\nYOUR DRAFT HAD THESE PROBLEMS. Rewrite the whole message and fix every one:\n${reasons(bad).join("\n")}\n\nYour draft was:\n${text}` });
    text = parse(a.json); model = a.model; bad = must(hitsOf(text));
  }
  void wordCount;
  return { text, model, retried, hits: hitsOf(text) };
}
