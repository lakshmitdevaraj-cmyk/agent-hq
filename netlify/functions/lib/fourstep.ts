/**
 * The "Alcance 4-step" email framework (batch 8c): defaults, prompts and pure helpers. No I/O.
 *
 * One model call per lead writes all four emails at once. Sending stays manual, one step at a time; emails 2 to 4 go as replies under email 1.
 *   email 1 (day 0):  a true observation about them, what I do for their kind of business, one honest supporting fact,
 *                     and a yes/no offer to send something free
 *   email 2 (day 3):  a clause pointing back at email 1, a new angle, a DIFFERENT free thing as a yes/no offer
 *   email 3 (day 8):  short proof (the Settings proof line, close to its own words) and a yes/no offer
 *   email 4 (day 15): the last email: who is the right person, says it is the last, a no is fine
 * Each email is shorter than the one before. The days come from Settings.
 */
import { resolveOffers, fillOffer, type Offers } from "./offers";
import { checkStep, checkSubject, statusOf, mentionsRating, dedupeReasons, tidySubject, type Hit, type StepStatus } from "./messagerules";

export const DEFAULT_ASSET_1 = "a 2-minute recording of an AI receptionist answering a call for [business name]: taking the job details and booking it";
export const DEFAULT_ASSET_2 = "a phone number you can call to hear the assistant yourself";
export const DEFAULT_PROOF = "I've built a demo AI receptionist for a home-service business. It answers the call, takes the caller's details and books the job.";
/** Earlier built-in proof lines (website chatbot wording): a Settings value that is only one of these counts as never saved. */
export const OLD_PROOFS = [
  "I built an assistant for my own website that answers home-service owners' questions about missed calls and books a discussion call.",
  "I built an assistant for my agency's website that answers home-service owners' questions about missed calls and books a discussion call.",
];
export const currentProof = (saved: string | undefined): string => (saved === undefined || OLD_PROOFS.includes(saved.trim()) ? DEFAULT_PROOF : saved).trim();
export const DEFAULT_GAPS = [3, 8, 15];

export type StepInputs = { freeAsset1: string; freeAsset2: string; proofLine: string; proofClinic: string; proofRemodeler: string; namedSources: string; offers: Offers };

// 18 Dec (item 25): clinics / med spas and remodelers have their own approved proof line (writing rules §4).
export const DEFAULT_PROOF_CLINIC = "I've built a demo AI receptionist for a local business. It answers the call, takes the caller's details and books the appointment.";
export const DEFAULT_PROOF_REMODELER = "I've built a demo AI receptionist for a home-service business. It answers the call, takes the caller's details and books the estimate visit.";
export const REMODELER_EMAIL1 = "ShiftForge AI sets up AI receptionists that answer every call, take the caller's details and book the estimate visit.";
export const REMODELER_EMAIL4 = "Is there someone else at [Business] who handles new estimate requests? A simple no is fine.";
type TradeLead = { name?: unknown; category?: unknown };
export type TradeKind = "clinic" | "remodeler" | null;
export function tradeKind(lead: TradeLead | null | undefined): TradeKind {
  const t = `${String(lead?.category ?? "")} ${String(lead?.name ?? "")}`;
  if (/remodel|renovat/i.test(t)) return "remodeler";
  if (/\b(?:med(?:ical)?\s?spas?|medspas?|spas?|clinic|aesthetics?|dermatolog\w*|dental|dentist|chiropract\w*)\b/i.test(t) && !/\bpools?\b|hot tub/i.test(t)) return "clinic";
  return null;
}
/** The inputs for one lead: its trade's proof line, else the general one. */
export function forLead(inp: StepInputs, lead: TradeLead | null | undefined): StepInputs {
  const k = tradeKind(lead);
  return k === "clinic" ? { ...inp, proofLine: inp.proofClinic } : k === "remodeler" ? { ...inp, proofLine: inp.proofRemodeler } : inp;
}
/** Approved wording the writer is also told for this trade and step ("" when there is none). */
export function tradeLines(lead: (TradeLead & { name?: unknown }) | null | undefined, step: number): string {
  if (tradeKind(lead) !== "remodeler") return "";
  if (step === 1) return `They are remodelers: say what you do in exactly these words: "${REMODELER_EMAIL1}"`;
  if (step === 4) return `They are remodelers: the question in this email is exactly: "${REMODELER_EMAIL4.replace("[Business]", String(lead?.name ?? "").trim() || "your business")}"`;
  return "";
}

type SettingsLike = { proof_line?: string; proof_line_clinic?: string; proof_line_remodeler?: string; named_sources?: string; offer_email1?: string; offer_email2?: string; offer_email3?: string; offer_social?: string };

/** A field never saved gets the default; one the user cleared stays empty (the writer then refuses rather than inventing one). */
export function resolveInputs(s: SettingsLike, businessName: string): StepInputs {
  const o = resolveOffers(s);
  const fill = (t: string) => (t ? fillOffer(t, businessName) : "");
  const offers: Offers = { email1: fill(o.email1), email2: fill(o.email2), email3: fill(o.email3), social: fill(o.social) };
  // freeAsset1/2 = what emails 1 and 2 offer (the older writer and the checks read these names).
  return { freeAsset1: offers.email1, freeAsset2: offers.email2, proofLine: currentProof(s.proof_line), proofClinic: (s.proof_line_clinic ?? DEFAULT_PROOF_CLINIC).trim(), proofRemodeler: (s.proof_line_remodeler ?? DEFAULT_PROOF_REMODELER).trim(), namedSources: (s.named_sources ?? "").trim(), offers: o };
}

/** Follow-up gaps in days after the first message: "3, 8, 15" or an array -> [3, 8, 15]. Invalid input gives the defaults. */
export function parseGaps(v: unknown): number[] {
  const arr = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,\s]+/).filter(Boolean) : [];
  const nums = arr.map((x) => Number(x));
  if (nums.length === 0 || nums.some((x) => !Number.isInteger(x) || x < 1 || x > 120)) return [...DEFAULT_GAPS];
  return nums;
}

// ── Prompts (our own wording) ─────────────────────────────────────────

export const SEQUENCE_SYSTEM_PROMPT = `You write a four-email cold sequence from Lakshmi Devaraj (ShiftForge AI) to the owner or office of a local home-service business in the US. Each email is plain text, one person writing to one other person, in plain English a teenager could follow. "I" is Lakshmi.

You are given: BUSINESS, GREETING, CITY, TRADE, TRUE DETAILS ABOUT THEM (numbered, saved from their own site or Google), FACTS YOU MAY USE (numbered; nothing else may be claimed about them), HOW THE ASSISTANT WORKS (background), FREE THING 1, FREE THING 2, OFFER 3 and PROOF LINE.

Write all four at once and answer with JSON only:
{"subject": "...", "email_1": "...", "email_2": "...", "email_3": "...", "email_4": "...", "fact_used": <number of the fact used, or null>}

EMAIL 1 (sent on day 0; about 400 characters at most)
- Start with the GREETING you are given and a comma, then a new line.
- First sentence: one specific true thing about THEM that the reader could check in a minute. Take it from TRUE DETAILS or FACTS only. State a rating plainly if you use one, with no praise.
- Then say what you do, in first person, in the shape "I help <their kind of business> <one concrete outcome>". The outcome is about calls they would otherwise lose.
- NO proof line and no sentence about where or how the assistant is used: the proof belongs in email 3 only. Never say "my business" or "my company": the sender does not run one. Never invent a client, a result or a number.
- Close with one yes/no question that contains FREE THING 1 word for word. Never ask for a call, a meeting, a demo or any time.
- After the first sentence, use "you" and "your" more than "I" (the one "I help ..." sentence is not counted). No links, no email addresses, no phone numbers.

EMAIL 2 (sent on day 3; shorter than email 1, aim for about 280 characters and never above 340)
- Greeting, then open with one short clause that points back at email 1 (for example "I wrote to you earlier about missed calls."), without repeating what it said.
- The same help seen from a new angle (a different moment in their day when a call is lost; do not repeat a fact from email 1, and do not state their rating again).
- Close with one yes/no question offering FREE THING 2 word for word, which is different from FREE THING 1.

EMAIL 3 (sent on day 8; shorter than email 2, aim for about 220 characters and never above 290)
- Greeting, then the PROOF LINE copied WORD FOR WORD, with no word added, dropped or swapped (never "my business" or "my website"; never "the same assistant", never claim you own or run a home-service business; if the PROOF LINE is empty, skip the proof and say one plain true thing about calls instead).
- Close with OFFER 3, word for word.
- No new argument.

EMAIL 4 (sent on day 15; the shortest, aim for about 160 characters and never above 230)
- Greeting, then say plainly that this is your last email.
- Ask who else is the right person for new customer calls, and say that a no is fine.
- No offer, no proof and no new argument.

SUBJECT: up to three lowercase words, plain, never a question, never starting with "re" or "fwd". It is used for email 1 only; emails 2 to 4 go as replies in the same thread.

WRITING RULES FOR ALL FOUR
- No dashes as punctuation (use commas, full stops or colons), no exclamation marks, no emoji, no brackets, no placeholders.
- No flattery and no compliments on their logo, branding or website. NEVER write about their website: not what their contact form, live chat, online booking or phone number offers or lacks, not "no chat", "only a form" or "phone only". Describe the problem only as calls or customers they lose when nobody picks up.
- This is a first contact: never say or imply you already spoke. No "we discussed", "our chat", "our conversation", "as we talked", "when we spoke".
- State their rating or review count in at most ONE of the four emails (and in none if RATING ALREADY USED says so); use a different true detail otherwise.
- Never say "following up", "checking in", "circling back", "touching base", "quick question", "quick chat", "hope you are well", "caught my eye", "came across", "let's connect" or "discovery call".
- Never mention that you are not selling or not pitching. Never apologise for writing.
- Never quote any figure that is not in TRUE DETAILS or FACTS. Do not mention demo businesses or industry statistics.
- Say nothing about the assistant that HOW THE ASSISTANT WORKS does not say. It answers phone calls, takes the details and passes them on. Never say it handles website messages, chat, forms or texts, and never say anything about their website. It does not text, dispatch, quote or take payments.
- No signature, no company line, no website, no opt-out line: those are added when the email is sent.
- Separate short paragraphs with a blank line.`;

export const FOUR_STEP_REVIEW_PROMPT = `You check four cold emails written for ShiftForge AI (sender: Lakshmi Devaraj) before a person sends them. You get one LEAD with SAVED_EVIDENCE (the only things we know about the business), the four emails, and CODE_FINDINGS (problems a program already found).

For each email answer with a verdict:
- "ready": nothing to fix.
- "check": a person should look (thin evidence, awkward wording).
- "blocked": a claim about the business that SAVED_EVIDENCE does not support, a result or client that is invented, a claim that the sender runs a business of their own (the sender built a demo AI receptionist for a home-service business and does not run one), or a wrong owner name in the greeting.

SENDER_SETTINGS holds the sender's own proof line and two free things. The proof line is TRUE and allowed to be quoted or closely paraphrased, even though it speaks of a home-service business (it is a demo: that is not a claim that the sender runs one). The proof line belongs in email 3 only; email 1 must not carry it. A free thing that is a recording or a number to ring to hear the assistant is the free offer itself, not a request for a call or meeting with the sender.

Email 4 is meant to ask who the right person is for new customer calls; that is not a request for a call or meeting and is no reason for "check".

Do NOT judge these: the program checks them. Whether an email ends with a yes/no offer, its length, the balance of I and you, its style words, whether it says it is the last email, and whether the proof matches the Settings proof line. Never mention them in a reason. Any statement about what their website, contact form, chat or booking offers or lacks is "blocked" (messages may only describe lost calls and customers). Claims of a past talk ("we discussed", "our chat"), "the same assistant", and claims that the sender owns a home-service business are "blocked".

Look only for: unsupported claims about the business, invented facts, numbers, clients or results, a wrong greeting, a claim that someone said something they did not, pushy or odd wording, a call, meeting or demo ask, and the rating or review count repeated across emails.

Answer with a JSON array, one object per email: [{"step": 1, "verdict": "ready" | "check" | "blocked", "reasons": ["short plain sentence", ...]}, ...]. At most 4 reasons per email, each under 20 words.`;

export type SequenceLead = {
  name?: string; greeting: string; city: string; trade: string;
  details: string[]; facts: Array<{ n: number; text: string }>;
};

/** The user message for the writer. */
export function sequenceUserPrompt(l: SequenceLead, inp: StepInputs, offerBackground: string, hint?: string, ratingElsewhere = false): string {
  return [
    `BUSINESS: ${l.name ?? "the business"}`,
    `GREETING: ${l.greeting}`,
    `CITY: ${l.city || "(unknown)"}`,
    `TRADE: ${l.trade}`,
    l.details.length ? `TRUE DETAILS ABOUT THEM:\n${l.details.map((d, i) => `${i + 1}. ${d}`).join("\n")}` : "TRUE DETAILS ABOUT THEM:\n(none saved)",
    l.facts.length ? `FACTS YOU MAY USE:\n${l.facts.map((f) => `${f.n}. ${f.text}`).join("\n")}` : "FACTS YOU MAY USE:\n(none: open with a true detail, or the town and trade, and claim nothing else about them)",
    `HOW THE ASSISTANT WORKS (background, rewrite in your own words): ${offerBackground}`,
    `FREE THING 1 (offer it in email 1; email 3 re-offers it in new words): ${inp.freeAsset1 || "(empty)"}`,
    `FREE THING 2 (offer it in email 2): ${inp.freeAsset2 || "(empty)"}`,
    `OFFER 3 (email 3 ends with this): ${fillOffer(inp.offers.email3, l.name) || "(empty)"}`,
    `PROOF LINE: ${inp.proofLine || "(empty)"}`,
    ratingElsewhere ? "RATING ALREADY USED: another message to this business already states their rating or review count. Do NOT state any rating, star count or review count in these emails." : "",
    hint ? `\nYOUR LAST ANSWER FAILED THESE CHECKS: ${hint}\nWrite all four again and fix them. JSON only.` : "",
  ].filter(Boolean).join("\n");
}

export type SeqStep = { step: 1 | 2 | 3 | 4; subject: string; body: string };

/** Reads the writer's JSON. Email 2 and 3 carry email 1's subject: they go out as real replies, so no new subject (and never a fake "Re:") is written. */
export function parseSequence(json: unknown): { steps: SeqStep[]; fact_used: number | null } | null {
  if (!json || typeof json !== "object") return null;
  const o = json as Record<string, unknown>;
  // A greeting line is always followed by one blank line, whatever the writer returned.
  const s = (k: string) => String(o[k] ?? "").replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").trim().replace(/^((?:hi|hello|hey|dear)\b[^\n]{0,40},)\n(?!\n)/i, "$1\n\n");
  const subject = tidySubject(s("subject"));
  const e1 = s("email_1") || s("email1"), e2 = s("email_2") || s("email2"), e3 = s("email_3") || s("email3"), e4 = s("email_4") || s("email4");
  if (!e1 || !e2 || !e3 || !e4) return null;
  const fu = typeof o.fact_used === "number" && Number.isInteger(o.fact_used) ? o.fact_used : null;
  return { steps: [{ step: 1, subject, body: e1 }, { step: 2, subject, body: e2 }, { step: 3, subject, body: e3 }, { step: 4, subject, body: e4 }], fact_used: fu };
}

export type StepCheck = { step: 1 | 2 | 3 | 4; status: StepStatus; reasons: string[]; hits: Hit[] };

/** The free code checks for all four emails together (length order, one rating, subject, Settings inputs). */
export function checkSequence(steps: SeqStep[], inp: StepInputs, opts: { ratingElsewhere?: boolean } = {}): StepCheck[] {
  const kinds = ["email1", "email2", "email3", "email4"] as const;
  const lens: number[] = [];
  let ratingSeen = !!opts.ratingElsewhere; // another message of this lead (any channel) already stated the rating
  return steps.map((s, i) => {
    const hits = checkStep(kinds[i], s.body, { channel: "email", earlierChars: lens.slice(), ratingAlready: ratingSeen, freeAsset: fillOffer(i === 1 ? inp.offers.email2 : inp.offers.email1, null), stepOffer: [inp.offers.email1, inp.offers.email2, inp.offers.email3][i], proofLine: inp.proofLine, earlierTexts: steps.slice(0, i).map((x) => x.body), namedSources: inp.namedSources });
    if (i === 0) hits.push(...checkSubject(s.subject));
    lens.push(s.body.length);
    if (mentionsRating(s.body)) ratingSeen = true;
    return { step: s.step, ...statusOf(hits), hits };
  });
}

/** Failure lines for the one rewrite request: every HARD hit plus the soft ones that name a length or structure problem. */
export function failureLines(checks: StepCheck[]): string[] {
  return checks.flatMap((c) => c.hits.filter((h) => h.level === "hard" || /too-long|not-shorter|no-redirect|not-last|no-asset|proof-drift/.test(h.id)).map((h) => `email ${c.step}: ${h.label}${h.excerpt ? ` ("${h.excerpt}")` : ""}`));
}

export type AiStepVerdict = { step: number; verdict: StepStatus; reasons: string[] };

/** Reads the reviewer's JSON array. Anything unreadable is "check" for that step. */
export function parseReview(json: unknown): AiStepVerdict[] {
  const arr = Array.isArray(json) ? json : json && typeof json === "object" && Array.isArray((json as { steps?: unknown }).steps) ? (json as { steps: unknown[] }).steps : [];
  return arr.map((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const v = o.verdict === "ready" || o.verdict === "blocked" ? o.verdict : "check";
    return { step: Number(o.step), verdict: v as StepStatus, reasons: Array.isArray(o.reasons) ? o.reasons.map((r) => String(r).slice(0, 200)).slice(0, 4) : [] };
  }).filter((v) => v.step >= 1 && v.step <= 4);
}

const RANK: Record<StepStatus, number> = { ready: 0, check: 1, blocked: 2 };

/** The final status of one step: the worse of the code checks and the AI reviewer (a missing AI verdict counts as "check"). */
export function mergeStatus(code: StepCheck, ai: AiStepVerdict | undefined): { status: StepStatus; reasons: string[] } {
  const a0 = ai ?? { step: code.step, verdict: "check" as StepStatus, reasons: ["The AI reviewer did not answer for this email"] };
  // Whether an email ends with a yes/no offer is a CODE check. If the code found the offer, an AI remark about it is dropped; an AI "check" that rested only on such remarks becomes "ready".
  const offerOk = !code.hits.some((h) => h.id === "no-asset" || h.id === "no-asset-ask");
  const OFFER_TALK = /yes\/no|offer|free (?:asset|thing)|recording|ask(?:s|ing)? (?:for )?(?:a )?(?:yes|no)|closing question|does not end/i;
  const kept = offerOk ? a0.reasons.filter((r) => !OFFER_TALK.test(r)) : a0.reasons;
  const a = a0.verdict === "check" && offerOk && a0.reasons.length > 0 && kept.length === 0 ? { ...a0, verdict: "ready" as StepStatus, reasons: [] } : { ...a0, reasons: kept };
  const status = RANK[a.verdict] > RANK[code.status] ? a.verdict : code.status;
  const reasons = status === "ready" ? [] : dedupeReasons([...code.reasons, ...(a.verdict === "ready" ? [] : a.reasons)]);
  return { status, reasons };
}
