// P4 part D2: the reply draft by the backup writer. Gemini writes the two short parts (the answer, why a call helps) from the rules file;
// code adds the greeting, three call times and the booking link (lib/replydraft.ts assembleReply). One retry with the reasons, then the
// offending sentences are cut. The result is only a draft ("Check this"): nothing here sends.
import { scanBanned } from "../messagerules";
import { assembleReply, firstNameFromSender, firstSentences, sentenceCount, type Slot } from "../replydraft";
import { greeting } from "./evidence";
import type { GeminiCall } from "./gemini";
import { systemPrompt } from "./rules";

const TIME_WORDS = /\b(?:mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?|sun)(?:day)?\b|\b(?:today|tomorrow|tonight|morning|afternoon|evening|noon)\b|\b\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)\b|\b\d{1,2}\/\d{1,2}\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b/i;
const code = (c: string) => Object.assign(new Error(c), { code: c });
const str = (v: unknown) => (typeof v === "string" ? v : "");
const REPLY_FORMAT = 'This time answer with JSON only: {"answer": string, "why_call": string}. "answer": ONE or TWO plain sentences that answer what the person wrote or asked (section 7 of the rules), using only their message and the saved facts; if they asked for a call at a time, say yes in plain words without naming any day, date or time. "why_call": exactly ONE sentence on why a 30-minute call helps THEM. No greeting, no sign-off, no times, no links (the app adds them), no exclamation marks, no dashes, no emoji.';

export type ReplyInput = {
  reply: { from?: string | null; subject?: string | null; text: string };
  lead: Record<string, unknown>;
  ourEmail1?: string | null;
  slots: Slot[];
  bookingLink: string;
  senderName: string;
};

export async function writeReplyDraft(i: ReplyInput, deps: { gemini: GeminiCall; rules: string }): Promise<{ text: string; model: string; retried: boolean }> {
  const system = `${systemPrompt(deps.rules)}\n\n${REPLY_FORMAT}`;
  const user = JSON.stringify({ their_reply: i.reply.text.slice(0, 1500), their_subject: i.reply.subject ?? null, business: str(i.lead.name) || null, our_first_email: i.ourEmail1 ? i.ourEmail1.slice(0, 900) : null });
  const parts = (json: unknown) => { const j = (json ?? {}) as Record<string, unknown>; return { answer: str(j.answer).trim(), whyCall: str(j.why_call ?? j.whyCall).trim() }; };
  const problems = (a: { answer: string; whyCall: string }) => {
    const out: string[] = [];
    if (!a.answer || !a.whyCall) out.push("both parts are needed");
    if (scanBanned(`${a.answer} ${a.whyCall}`).some((h) => h.level === "hard")) out.push("a banned word or punctuation was used");
    if (sentenceCount(a.answer) > 2 || sentenceCount(a.whyCall) > 1) out.push("the answer must be at most two sentences and why_call exactly one");
    if (TIME_WORDS.test(`${a.answer} ${a.whyCall}`)) out.push("do not name any weekday, date or clock time (the times are listed separately)");
    return out;
  };
  let res = await deps.gemini({ system, user });
  let a = parts(res.json), model = res.model, retried = false;
  const bad = problems(a);
  if (bad.length) {
    retried = true;
    res = await deps.gemini({ system, user: `${user}\n\nYOUR LAST ANSWER HAD THESE PROBLEMS. Answer again and fix each one: ${bad.join("; ")}.\nLast answer: ${JSON.stringify({ answer: a.answer, why_call: a.whyCall })}` });
    a = parts(res.json); model = res.model;
  }
  if (!a.answer || !a.whyCall) throw code("writer_bad_answer");
  // Still wrong after the one retry: keep what is allowed (the times are listed below the text, so no sentence may name one).
  const sentences = (t: string) => t.match(/[^.?!]+[.?!]+/g) ?? [t];
  if (TIME_WORDS.test(`${a.answer} ${a.whyCall}`)) {
    a.answer = sentences(a.answer).filter((x) => !TIME_WORDS.test(x)).join(" ").trim() || "Yes, happy to set up a call.";
    a.whyCall = sentences(a.whyCall).filter((x) => !TIME_WORDS.test(x)).join(" ").trim() || "A short call lets you hear it answer a call for your business.";
  }
  if (sentenceCount(a.answer) > 2 || sentenceCount(a.whyCall) > 1) { a.answer = firstSentences(a.answer, 2); a.whyCall = firstSentences(a.whyCall, 1); }
  const fromName = /^hi there,$/i.test(greeting(i.lead)) ? firstNameFromSender(i.reply.from) : null;
  const text = assembleReply({ greeting: fromName ? `Hi ${fromName},` : greeting(i.lead), answer: a.answer, whyCall: a.whyCall, slots: i.slots, bookingLink: i.bookingLink, senderName: i.senderName });
  return { text, model, retried };
}
