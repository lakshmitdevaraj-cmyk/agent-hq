// P3 run I: sorting replies. Plain word rules (no AI, no paid call), so they are free and can be tested one by one.
//   isDeclineReply: "no thank you", "we're all set", "please remove us" and the old opt-out words (stop, unsubscribe...).
//   It never looks at quoted history (our own footer says "reply stop"), never at an out-of-office, and a soft phrase
//   ("we're good") only counts in a short reply with nothing that sounds like yes ("No problem, call me Thursday").
// Pure: no imports from the database, so the unit tests load it alone.
import { isOptOutReply, newPartOfReply, AUTO_REPLY } from "./outreach.ts";

/** What a lead that replied can be marked as (Lead tracker side panel). "replied" = not sorted yet. */
export const REPLY_STATUSES = ["interested", "not_now", "do_not_contact", "replied"] as const;
export type ReplyStatus = (typeof REPLY_STATUSES)[number];

/** "we're all set" and friends. Only counted in a short reply with nothing positive in it. */
const SOFT_NO = [
  // 18 Dec (item 31): "don't need the service". Not "not until May", and only counted in a short reply with nothing positive.
  /\b(?:don(?:'|’)?t|do not) need (?:the|your|this) services?\b(?!\s+(?:until|till|before|right now|yet)\b)/i,
  /\bwe(?:'|’)?re (?:all set|covered|(?:good|fine)(?!\s+(?:to|with|for|on|at|if|by|after|before)\b))/i,
  /\bwe are (?:all set|covered|(?:good|fine)(?!\s+(?:to|with|for|on|at|if|by|after|before)\b))/i,
  /\bi(?:'|’)?m (?:all set|good(?!\s+(?:to|with|for|on|at|if|by|after|before)\b))/i,
  /\bi am (?:all set|good(?!\s+(?:to|with|for|on|at|if|by|after|before)\b))/i,
  /\bno,? thanks?\b/i,
  /\bno,? thank you\b/i,
];
/** Plain requests to stop that are clear in any length of reply. */
const FIRM_NO = [
  /\bplease (?:remove|take) (?:us|me)\b/i,
  /\b(?:remove|delete) us\b/i,
  /\btake us off\b/i,
];
/** Anything that sounds like yes, or a question: a soft no next to one of these is not a no. */
const POSITIVE = /\byes\b|\bsure\b|\binterested\b|\bcall (?:me|us)\b|\bgive (?:me|us) a call\b|\btell (?:me|us) more\b|\bsend (?:me|us|over|more|the|it|a|details|info)\b|\bsounds (?:good|great)\b|\bschedul|\bbook\b|\btalk\b|\bchat\b|\bmeeting\b|\bdemo\b|\bhow (?:much|does|do|would)\b|\bpric(?:e|ing)\b|\bmore info|\bdetails\b|\bcurious\b/i;

export function isDeclineReply(subject: string | null | undefined, text: string | null | undefined): boolean {
  if (isOptOutReply(subject, text)) return true;
  const body = newPartOfReply(text ?? "");
  if (!body.trim()) return false;
  if (AUTO_REPLY.test(subject ?? "") || AUTO_REPLY.test(body.slice(0, 300))) return false;
  if (FIRM_NO.some((re) => re.test(body)) && body.length <= 400) return true;
  if (body.length > 300) return false;
  const withoutNegatives = body.replace(/not interested/gi, "");
  if (POSITIVE.test(withoutNegatives)) return false;
  return SOFT_NO.some((re) => re.test(body));
}

export const isDateOnly = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** Three months on (default check-back date), as YYYY-MM-DD. A short month stops at its last day (30 Nov + 3 months = 28 Feb). */
export function defaultCheckBack(from: Date, months = 3): string {
  const y = from.getUTCFullYear(), m = from.getUTCMonth() + months, d = from.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
}
