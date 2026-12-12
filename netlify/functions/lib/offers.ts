// Writing rules v3: the one offer of each step. The texts live in Settings > Writing (editable, no code change needed); these are
// the defaults. A draft offers a step's thing when it CONTAINS the saved text (case and punctuation ignored, [Business] = any name).
import type { Hit } from "./messagerules";

export type Offers = { email1: string; email2: string; email3: string; social: string };

export const DEFAULT_OFFERS: Offers = {
  email1: "Would you like a 2-minute recording of an AI receptionist answering a call like yours?",
  email2: "Would you like a number you can call to hear an AI receptionist answer for yourself?",
  email3: "Would it help if I made a short recording of it answering as [Business]?",
  social: "Want a short recording of it answering a call for [Business]?",
};

/** The Settings fields, in the order of the screen. */
export const OFFER_FIELDS = ["offer_email1", "offer_email2", "offer_email3", "offer_social"] as const;

/** The email 1 default before 11 Dec: saved as it was, it counts as never saved. */
const OLD_EMAIL1 = "2-minute recording";
type OfferSettings = { offer_email1?: string; offer_email2?: string; offer_email3?: string; offer_social?: string };
/** A field never saved gets the default; one the user cleared stays empty. */
export function resolveOffers(s: OfferSettings): Offers {
  return {
    email1: (s.offer_email1 === undefined || s.offer_email1.trim() === OLD_EMAIL1 ? DEFAULT_OFFERS.email1 : s.offer_email1).trim(),
    email2: (s.offer_email2 ?? DEFAULT_OFFERS.email2).trim(),
    email3: (s.offer_email3 ?? DEFAULT_OFFERS.email3).trim(),
    social: (s.offer_social ?? DEFAULT_OFFERS.social).trim(),
  };
}

const BUSINESS_RE = /\[business(?: name)?\]/gi;
const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
/** The offer text with the business name filled in (for prompts and screens). */
export const fillOffer = (offer: string, business?: string | null): string => offer.replace(BUSINESS_RE, (business ?? "").trim() || "your business");

/** Does `text` contain the saved offer? An empty offer is never contained. */
export function offerIn(text: string, offer: string): boolean {
  const parts = offer.split(BUSINESS_RE).map(norm);
  if (!parts.some(Boolean)) return false;
  const rx = parts.join("(?: .{1,60}?)? ?").trim();
  return new RegExp(`(?:^| )${rx}`).test(norm(text));
}

const RECORDING = /\brecording\b/i;
const NUMBER = /\ba number you can call\b/i;
const ANY_OFFER = /\b(recording|a number you can call|demo|trial|free (?:audit|assessment|trial)|book a|schedule a|call me|hop on)\b/i;
/** A recording "for / as <a business name>" is email 3's offer: email 1 offers a call like theirs. */
const NAMED = /\b(?:for|as)\s+(?!(?:[Yy]ou|[Yy]ours|[Yy]our|[Aa]n?|[Tt]he)\b)[A-Z\[]/;
const namesBusiness = (body: string) => (body.match(/[^.?!\n]*\?/g) ?? []).some((q) => RECORDING.test(q) && NAMED.test(q));
const STEPS = ["email1", "email2", "email3"] as const;
const WRONG: Record<number, RegExp> = { 1: NUMBER, 2: RECORDING, 3: NUMBER };

const hit = (id: string, because: string): Hit => ({ id, level: "hard", label: "The offer does not match this step", because });

export function emailOfferHits(step: number, body: string, offers: Offers = DEFAULT_OFFERS): Hit[] {
  const all = [offers.email1, offers.email2, offers.email3, offers.social];
  if (step === 4) {
    // The proof line is allowed to say "demo"; only an ask counts, so look at the questions and at the saved offers.
    const asks = (body.match(/[^.?!\n]*\?/g) ?? []).join(" ");
    return all.some((o) => offerIn(body, o)) || ANY_OFFER.test(asks) ? [hit("offer_step4", "Email 4 has no offer: it says it is the last email and asks who is the right person.")] : [];
  }
  const mine = offers[STEPS[step - 1]];
  const out: Hit[] = [];
  if (!mine) return [hit(`offer_step${step}`, `No offer text is saved for email ${step} in Settings > Writing.`)];
  if (!offerIn(body, mine)) out.push(hit(`offer_step${step}`, `Email ${step} offers the text saved in Settings > Writing: "${mine}"`));
  const otherSaved = STEPS.some((k, i) => i !== step - 1 && offers[k] !== mine && offerIn(body, offers[k]));
  if (otherSaved || (WRONG[step].test(body) && !WRONG[step].test(mine)) || (step === 1 && namesBusiness(body))) out.push(hit(`offer_step${step}_wrong`, `Email ${step} carries another step's offer.`));
  return out;
}

/** Social: only the follow-up offers (the saved follow-up text); the other messages never do. */
export function socialOfferHits(kind: "note" | "first" | "follow_up" | "last", text: string, offers: Offers = DEFAULT_OFFERS): Hit[] {
  if (kind === "follow_up") return offerIn(text, offers.social) ? [] : [hit("offer_follow_up", offers.social ? `The follow-up offers the text saved in Settings > Writing: "${offers.social}"` : "No social follow-up offer is saved in Settings > Writing.")];
  const asks = (text.match(/[^.?!\n]*\?/g) ?? []).join(" ");
  return offerIn(text, offers.social) || RECORDING.test(asks) ? [hit("offer_not_here", "No offer in this message: only the follow-up offers.")] : [];
}
