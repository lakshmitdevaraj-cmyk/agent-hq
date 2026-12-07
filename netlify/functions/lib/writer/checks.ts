// P4 part D: the free code checks the backup writer runs on its own draft BEFORE saving (the same rules the app checks every draft
// with: checkStep, checkSubject, the banned list), plus the new one: the offer must match the step (docs/writing-rules.md section 4).
import { checkStep, checkSubject, type Hit, type StepKind, type StepCtx } from "../messagerules";

const hit = (id: string, because: string): Hit => ({ id, level: "hard", label: "The offer does not match this email's step", because });
const RECORDING = /\brecording\b/i;
const NUMBER = /\ba number you can call\b/i;
const AS_BUSINESS = /\bshort recording of it answering as\b/i;
const ANY_OFFER = /\b(recording|a number you can call|demo|trial|free (?:audit|assessment|trial)|book a|schedule a|call me|hop on)\b/i;

/** The offer in each step: 1 the 2-minute recording; 2 a number to call; 3 a short recording answering as the business; 4 none. */
export function offerHits(step: number, body: string): Hit[] {
  const out: Hit[] = [];
  if (step === 1 && !RECORDING.test(body)) out.push(hit("offer_step1", "Email 1 offers the 2-minute recording of an AI receptionist answering a call."));
  if (step === 1 && NUMBER.test(body)) out.push(hit("offer_step1_wrong", "Email 1 must not offer a number to call (that is email 2)."));
  if (step === 2 && !NUMBER.test(body)) out.push(hit("offer_step2", 'Email 2 ends by asking: "Would you like a number you can call to hear it answer for yourself?"'));
  if (step === 2 && RECORDING.test(body)) out.push(hit("offer_step2_wrong", "Email 2 must not offer a recording (that is emails 1 and 3)."));
  if (step === 3 && !AS_BUSINESS.test(body)) out.push(hit("offer_step3", 'Email 3 asks: "Would it help if I made a short recording of it answering as [Business]?"'));
  if (step === 3 && NUMBER.test(body)) out.push(hit("offer_step3_wrong", "Email 3 must not offer a number to call (that was email 2)."));
  if (step === 4 && ANY_OFFER.test(body)) out.push(hit("offer_step4", "Email 4 has no offer: it says it is the last email and asks who is the right person."));
  return out;
}

const LOOK_BACK = /\bI (?:wrote|sent|emailed|messaged|mentioned|reached out)\b|\b(?:my|the) (?:last|earlier|first|previous) (?:email|message|note)\b|\blast (?:week|time)\b|\bthe other day\b/i;
/** A follow-up refers back to the earlier message in one clause (rules section 4: "I wrote to you last week about missed calls."). */
export function referBackHits(step: number, body: string): Hit[] {
  if (step !== 2 || LOOK_BACK.test(body)) return [];
  return [{ id: "no_look_back", level: "hard", label: "The follow-up does not refer back", because: 'Refer back to your earlier email in one clause, for example "I wrote to you last week about missed calls."' }];
}

const KINDS: StepKind[] = ["email1", "email2", "email3", "email4"];
/** Every hit for one email. `ctx` carries the earlier emails' lengths and the business name for the existing rules. */
export function checkEmail(step: number, subject: string, body: string, ctx: StepCtx = {}): Hit[] {
  const kind = KINDS[Math.min(4, Math.max(1, step)) - 1];
  const hits = [...checkStep(kind, body, { channel: "email", ...ctx }), ...offerHits(step, body), ...referBackHits(step, body)];
  if (step === 1) hits.push(...checkSubject(subject));
  return hits;
}

/** Hits that send the draft back to the writer once: hard hits and offer hits. */
export const mustFix = (hits: Hit[]): Hit[] => hits.filter((h) => h.level === "hard");
