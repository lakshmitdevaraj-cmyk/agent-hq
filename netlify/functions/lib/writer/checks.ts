// P4 part D: the free code checks the backup writer runs on its own draft BEFORE saving (the same rules the app checks every draft
// with: checkStep, checkSubject, the banned list), plus the new one: the offer must match the step (docs/writing-rules.md section 4).
import { checkStep, checkSubject, type Hit, type StepKind, type StepCtx } from "../messagerules";
import { emailOfferHits, DEFAULT_OFFERS, type Offers } from "../offers";

export const offerHits = emailOfferHits;

const LOOK_BACK = /\bI (?:wrote|sent|emailed|messaged|mentioned|reached out)\b|\b(?:my|the) (?:last|earlier|first|previous) (?:email|message|note)\b|\blast (?:week|time)\b|\bthe other day\b/i;
/** A follow-up refers back to the earlier message in one clause (rules section 4: "I wrote to you last week about missed calls."). */
export function referBackHits(step: number, body: string): Hit[] {
  if (step !== 2 || LOOK_BACK.test(body)) return [];
  return [{ id: "no_look_back", level: "hard", label: "The follow-up does not refer back", because: 'Refer back to your earlier email in one clause, for example "I wrote to you last week about missed calls."' }];
}

const KINDS: StepKind[] = ["email1", "email2", "email3", "email4"];
/** Every hit for one email. `ctx` carries the earlier emails' lengths and the business name for the existing rules. */
export function checkEmail(step: number, subject: string, body: string, ctx: StepCtx = {}, offers?: Offers): Hit[] {
  const kind = KINDS[Math.min(4, Math.max(1, step)) - 1];
  const hits = [...checkStep(kind, body, { channel: "email", stepOffer: [(offers ?? DEFAULT_OFFERS).email1, (offers ?? DEFAULT_OFFERS).email2, (offers ?? DEFAULT_OFFERS).email3][step - 1], ...ctx }), ...offerHits(step, body, offers), ...referBackHits(step, body)];
  if (step === 1) hits.push(...checkSubject(subject));
  return hits;
}

/** Hits that send the draft back to the writer once: hard hits and offer hits. */
export const mustFix = (hits: Hit[]): Hit[] => hits.filter((h) => h.level === "hard");
