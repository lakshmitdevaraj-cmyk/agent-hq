/**
 * Free code checks for the "Alcance 4-step" email sequence and the social messages (batch 8c). Pure, no I/O.
 *
 * Written from the house principles, in our own words:
 *   - the first line is a true observation about them, not a cliché
 *   - the ask is a yes/no offer to send something free; no call, meeting or demo ask and no link before they reply
 *   - follow-ups are shorter and bring a new angle; the last message is a polite redirect
 *   - plain text: no dashes used as punctuation, no emoji, no placeholders, no hype, no flattery, no exclamation marks
 * Hard hits block a draft (status "blocked"); soft hits make it "check".
 */

export type Level = "hard" | "soft";
export type Hit = { id: string; level: Level; label: string; because: string; excerpt?: string };

type Rule = { id: string; level: Level; label: string; because: string; re: RegExp };

const R = (id: string, level: Level, label: string, because: string, re: RegExp): Rule => ({ id, level, label, because, re });

/** Phrases and marks that never belong in a cold message. */
export const BANNED: Rule[] = [
  R("cliche-opener", "hard", "Cliché opener", "An opener that fits any stranger proves nothing about them. Start with something true about this business.", /\b(?:caught my eye|(?:i )?(?:came across|stumbled (?:up)?on|ran across|found) (?:your|you)\b|hope (?:you(?:'|’)?re|you are) (?:doing )?(?:well|good|great)|hope this (?:email |message |note )?finds you)/i),
  R("quick-ask", "hard", "\"Quick question\" or \"quick chat/call\"", "Reads as a template. Ask the actual question.", /\bquick (?:question|chat|call|word|sync)\b/i),
  R("meeting-name", "hard", "Naming a meeting after its format", "\"Discovery call\" or \"let's connect\" announces a pitch. Offer something the reader receives instead.", /\b(?:discovery|intro(?:ductory)?|sales) call\b|\blet(?:'|’)?s (?:connect|hop on|jump on)\b/i),
  R("nudge", "hard", "A nudge with nothing new in it", "A follow-up must bring something new, not just poke.", /\b(?:just )?(?:following up|follow(?:ing)? up on|checking in|circling back|touching base|bumping this|resurfacing)\b/i),
  R("availability", "hard", "Asking when they are free", "Makes the reader do the scheduling work. A cold message does not ask for time at all.", /\bwhen (?:are|would) you (?:be )?(?:free|available)\b|\blet me know (?:a |what )?(?:good )?(?:time|works|your availability)\b|\bwhat(?:'|’)?s your availability\b/i),
  R("apology", "hard", "Apologising for writing", "Apologising hands the reader a reason to stop.", /\bsorry (?:to|for) (?:bother|bothering|interrupt|interrupting|the (?:random|cold|unsolicited))\b|\bapologi[sz]e for the (?:cold|random|unsolicited|intrusion)\b/i),
  R("design-compliment", "hard", "Compliment on their logo, branding or website design", "Judging their marketing is not an observation about their business.", /\b(?:love|like|admire|great|nice|beautiful|impressive|clean)\s+(?:your|the)\s+(?:new\s+)?(?:logo|brand(?:ing)?|web ?site(?: design)?|web design|site design)\b/i),
  R("hype", "hard", "Hype with nothing behind it", "Every claim needs a plain fact behind it.", /\b(?:cutting[- ]edge|game[- ]?chang\w*|skyrocket\w*|guaranteed (?:results|roi)|revolutioni[sz]\w*|world[- ]class|best[- ]in[- ]class|state[- ]of[- ]the[- ]art|supercharge\w*|no[- ]brainer|10x)\b/i),
  R("flattery", "hard", "Flattery", "Plain facts only; flattery reads as a template.", /\b(?:amazing|awesome|fantastic|incredible|stellar|outstanding|impressive|wonderful|phenomenal|(?:a |an )?(?:great|solid|strong|stellar|excellent|terrific|fabulous) (?:\d(?:\.\d)? )?(?:rating|reviews?|reputation|stars?|job|work)|great to see|good to see)\b/i),
  R("exclamation", "hard", "Exclamation mark", "Keep the tone flat and plain.", /!/),
  R("dash", "hard", "Dash used as punctuation", "Use a comma, a full stop or a colon.", /[—–]|\s-\s|--/),
  R("merge-field", "hard", "Unfilled placeholder", "A visible placeholder shows nobody wrote this.", /\{\{[^}]*\}\}|\[(?:first ?name|last ?name|name|business|company|city|owner)[^\]]*\]|\{(?:first ?name|last ?name|name|business|company|city|owner)\}|%(?:first ?name|name|business|company)%|<<[^>]*>>/i),
  R("html", "hard", "HTML in a plain-text message", "Plain text only.", /<\/?(?:a|b|i|u|p|br|div|span|img|table|ul|li|strong|em|h[1-6])(?:\s[^<>]*)?\/?>|&nbsp;/i),
  R("negated-pitch", "hard", "Saying what you are not doing", "\"Not selling\" makes the reader think of selling. Say what you are doing.", /\b(?:not (?:here )?(?:to )?(?:pitch|pitching|sell|selling|trying to sell)|no (?:sales )?pitch|this isn(?:'|’)?t a (?:sales )?pitch)\b/i),
  R("hedge", "hard", "Hedging", "Write flat and sure.", /\b(?:hope this isn(?:'|’)?t weird|worth (?:a |30 )?(?:seconds?|minute)|if you have a (?:sec|second|minute|moment))\b/i),
  R("false-business-claim", "hard", "Claims a business the sender does not run", "The sender built the assistant on their own website. Never write \"my business\", \"my company\" or \"my home-services business\".", /\b(?:my|our) (?:own )?(?:home[- ]?services? |plumbing |hvac |roofing |electrical |service )?(?:business|company)\b|\bI (?:own|run|operate) (?:a |an )?(?:home[- ]?services?|plumbing|hvac|roofing|electrical)\b/i),
  R("false-familiarity", "hard", "Claims a past talk that never happened", "Nothing was discussed yet: this is a first contact. Never write \"we discussed\", \"our chat\", \"our conversation\", \"great talking with you\" or \"as promised\".", /\b(?:we|i)(?:'ve| have)? (?:discussed|talked|spoke|chatted)\b|\bour (?:earlier |previous |last |recent )?(?:chat|conversation|talk|call|discussion|meeting)\b|\bas (?:we|i) (?:discussed|talked|spoke|mentioned)\b|\b(?:calls?|things?|topics?) (?:we|that we) (?:discussed|talked about|covered)\b|\bwhen (?:we|i) (?:spoke|talked|chatted)\b|\bgood (?:chatting|talking|speaking) (?:with|to) you\b|\b(?:great|nice|good|lovely) (?:to )?(?:talk(?:ing)?|speak(?:ing)?|chat(?:ting)?)\b|\bas promised\b|\bfollowing up on (?:our|the|my) (?:call|chat|conversation|talk)\b/i),
  R("website-messages", "hard", "Claim about website messages, chat or forms", "The assistant answers phone calls only. Say nothing about website messages, chat or forms.", /\b(?:website|web|online) (?:messages?|chats?|enquir(?:y|ies)|inquir(?:y|ies))\b|\bwebsite and (?:phone )?calls\b|\bcalls and (?:website |web |online )?(?:messages|chats|texts)\b/i),
  R("same-assistant", "hard", "\"The same assistant\" claim", "Say what the proof line says: an assistant was built for the agency's website. Never \"the same assistant\" as theirs.", /\bsame (?:ai |virtual )?(?:assistant|receptionist|system|tool)\b/i),
  // 10 Dec (UAT 1): rules the writing rules (docs/writing-rules.md section 3) always had but the code did not check. Soft: "Check this", never Blocked.
  R("noticed-opener", "soft", "Opens with \"I noticed\"", "The writing rules ban this opener. Start with the plain fact about them.", /\bI noticed\b/i),
  R("your-assistant", "soft", "\"Your assistant\"", "They do not have one. Say \"an assistant\" or \"it\".", /\byour (?:ai |virtual |new )?assistant\b/i),
  R("ai-filler", "soft", "Template filler", "Filler that signals a template.", /\b(?:in today(?:'|’)?s (?:fast[- ]paced|digital)|delve into|leverage synerg\w+|it(?:'|’)?s worth noting)\b/i),
  R("emoji", "hard", "Emoji", "Wrong register for a first message and a spam signal.", /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u),
  R("claimed-memory", "soft", "Claiming they said something", "Only true if they actually said it. Check this.", /\b(?:as you (?:mentioned|said|told me)|you told me|like you said|you mentioned (?:that|in))\b/i),
];

const excerpt = (text: string, m: RegExpExecArray): string => {
  const a = Math.max(0, m.index - 24), b = Math.min(text.length, m.index + m[0].length + 24);
  return `${a > 0 ? "…" : ""}${text.slice(a, b).trim()}${b < text.length ? "…" : ""}`;
};

/** Banned phrases and marks in one text. One hit per rule. */
export function scanBanned(text: string): Hit[] {
  const out: Hit[] = [];
  for (const r of BANNED) {
    const m = new RegExp(r.re.source, r.re.flags.replace("g", "")).exec(text);
    if (m) out.push({ id: r.id, level: r.level, label: r.label, because: r.because, excerpt: excerpt(text, m) });
  }
  return out;
}

// ── Structure checks ──────────────────────────────────────────────────

export type StepKind = "email1" | "email2" | "email3" | "email4" | "social_first" | "social_follow_up" | "social_last" | "linkedin_note";

export type StepCtx = {
  channel?: "email" | "facebook" | "instagram" | "linkedin";
  /** Plain-text character counts of the earlier messages of this lead on this channel (for the "shorter than" rules). */
  earlierChars?: number[];
  /** True when an earlier message of this lead already stated the rating or review count. */
  ratingAlready?: boolean;
  /** Settings: free asset and proof line (an empty one makes the writer refuse rather than invent one). */
  freeAsset?: string;
  /** UAT 4: the offer saved in Settings for THIS step: a message that carries it always counts as the yes/no offer. */
  stepOffer?: string;
  /** Settings proof line: a claim that the sender built or uses the assistant must stay close to it. */
  proofLine?: string;
  /** Texts of the lead's earlier emails (email 1 first): used to find a sentence repeated word for word. */
  earlierTexts?: string[];
  /** Figures the sender has put a named source behind in Settings (these demo and statistic figures may then be quoted). */
  namedSources?: string;
  /** The lead's business name: left out before the rating rule (F38, "5 Star ..." names). */
  businessName?: string | null;
};

const PROOF_STOP = new Set(["that", "this", "with", "from", "your", "have", "about", "their", "which", "where", "would", "there", "them", "they", "then", "than", "into", "does", "being", "what"]);
/** How many distinctive words (5+ letters) of the proof line also appear in the text. */
export function proofOverlap(text: string, proof: string): number {
  const words = new Set((proof.toLowerCase().match(/[a-z]{5,}/g) ?? []).filter((w) => !PROOF_STOP.has(w)));
  const have = new Set(text.toLowerCase().match(/[a-z]{5,}/g) ?? []);
  let n = 0;
  const stems = new Set([...have].map((h) => h.slice(0, 5)));
  for (const w of words) if (stems.has(w.slice(0, 5))) n++;
  return n;
}

/** The distinctive words (5+ letters) a faithful copy of the proof line must keep. */
export function proofWordCount(proof: string): number {
  return new Set((proof.toLowerCase().match(/[a-z]{5,}/g) ?? []).filter((w) => !PROOF_STOP.has(w))).size;
}

export const wordCount = (t: string): number => (t.trim().match(/\S+/g) ?? []).length;

const URL_RE = /\bhttps?:\/\/\S+|\bwww\.\S+|\b[a-z0-9-]+\.(?:com|net|org|io|ai|co|us|app|site|biz|info)\b(?:\/\S*)?/i;
const ADDRESS_RE = /[\w.+-]+@[\w-]+\.[a-z]{2,}/i;
const PHONE_RE = /\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/;
const CALL_ASK_RE = /\b(?:book|schedule|set up|hop on|jump on|grab|arrange|have|take|get on|do|fit in)\s+(?:a|an|some|\d+|\d+-minute|\d+ minutes?)\s+(?:quick |short |brief |free |discovery |intro |30-minute |15-minute )*(?:call|chat|demo|meeting|sync|zoom|walkthrough|conversation)\b|\b(?:30|15|20)[- ]?minute (?:free )?(?:call|chat|demo|meeting)\b|\b(?:free )?(?:call|demo|meeting) (?:with me|this week|next week|tomorrow)\b|\bcan we (?:talk|speak|chat|meet)\b|\bwould you (?:be )?(?:open|up) (?:to|for) a (?:call|chat|demo|meeting)\b|\bdiscussion calls?\b/i;
const OFFER_RE = /\b(?:we set up|we build|i set up|i build|i built|i help|i can set up|ai (?:receptionist|assistant|agent|phone)|answering service|our (?:service|product|software)|virtual receptionist|shiftforge)\b/i;
const RATING_RE = /\b\d(?:\.\d)?\s*-?\s*(?:stars?|\/\s*5|rating)\b|\b\d[\d,]*\s+(?:google\s+)?reviews?\b|★/i;
// F38: "5 Star" as part of a name ("5 Star Made-up Air", "5 Star Plumbing") is not a rating: a capital-S "Star(s)" followed by
// another capitalised word (not Google, Rating, Reviews, Yelp, On, In). The lead's own name, when known, is left out too.
const NAME_STAR_RE = /\b\d\s*-?\s*Stars?(?=\s+(?!(?:Google|Ratings?|Reviews?|Yelp|On|In|And)\b)[A-Z0-9])/g;
const escRx = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The text the rating rule reads: without the business's own name and without "N Star <Name>" name parts. */
export function ratingText(text: string, businessName?: string | null): string {
  const name = (businessName ?? "").trim();
  const t = name.length >= 3 ? text.replace(new RegExp(escRx(name), "gi"), " ") : text;
  return t.replace(NAME_STAR_RE, " ");
}
const CRITICISM_RE = /\byour (?:web ?site|site|page|contact form|form|live chat|chat|online booking|booking (?:form|page))\b[^.?!]{0,60}\b(?:is|looks|seems|feels|has)\b[^.?!]{0,30}\b(?:outdated|old|dated|bad|poor|slow|ugly|broken|confusing|clunky|lacking|weak|missing|terrible)\b|\b(?:your (?:web ?site|site|contact form|form)) (?:doesn(?:'|’)?t|does not|fails to|lacks)\b|\b(?:wrong|bad|poor|broken) with your (?:web ?site|site)\b/i;
// Figures that belong to a demo or to a chatbot's own statistics: never quoted as results unless a named source is saved in Settings.
// What their website lacks ("offers a form but no live chat or online booking", "phone only", "only a contact form"): never said, only lost calls and customers.
const SITE_LACKS_RE = /\b(?:your|their)\s+(?:web ?site|site|page|contact form|form|call-?back form)\b[^.?!]{0,90}\b(?:but|though|however|and|with)\s+(?:no|not|without|nothing|only)\b|\b(?:no|without|lacks?|missing|doesn(?:'|’)?t (?:have|offer|show|list)|does not (?:have|offer|show|list))\s+(?:a |an |any )?(?:live[- ]?chat|chat(?: ?bot| widget| box)?|online (?:booking|scheduling)|booking (?:tool|form|page|widget|system)|scheduling (?:tool|page)|contact form|web ?form|call-?back form)\b|\b(?:phone[- ]only|only (?:a |an )?(?:phone number|contact form|call-?back form))\b|\b(?:site|web ?site|page) (?:offers|has|shows|lists|only) [^.?!]{0,60}\bbut no\b/i;
const UNSOURCED_RE = /\bapex cooling\b|\+\s?38\s?%|\b38\s?%|\$\s?30\s?k\b|\$\s?45\s?k\b|\b27\s?%\s+of (?:all )?(?:calls|phone calls)\b|\$\s?81\.9\s?k\b|\b81\.9\s?k\b/i;
const ASSET_ASK_RE = /\b(?:would it help|want|would you (?:still |also )?(?:like|(?:be )?interested)|are you (?:still )?interested|shall i|should i|can i|may i|ok if i|okay if i|happy to|glad to|care to|like me to|up for)\b[^.?!]{0,60}\b(?:send|share|record|recording|number|hear|listen|try|demo|sample)\b/i;
const SOCIAL_LOOK_BACK = /\bI (?:wrote|sent|emailed|messaged|mentioned|reached out)\b|\b(?:my|the) (?:last|earlier|first|previous) (?:email|message|note|dm)\b|\blast (?:week|time)\b|\bthe other day\b|\bearlier\b/i;
const REDIRECT_RE = /\b(?:right person|someone else|who (?:else )?(?:handles|looks after|manages|should)|point me to|pass (?:this|it) (?:on|along))\b/i;
const LAST_RE = /\b(?:last (?:message|note|email|one)|won(?:'|’)?t (?:message|write|email|bother) (?:you )?again|closing (?:the|this) (?:file|loop)|close (?:the|this) (?:file|loop))\b/i;

const H = (id: string, level: Level, label: string, because: string): Hit => ({ id, level, label, because });

/** Words (not characters) allowed per social step; null = checked by characters instead. */
export const SOCIAL_WORD_LIMITS: Record<string, { min?: number; max: number }> = {
  facebook_first: { max: 85 }, instagram_first: { min: 25, max: 50 },
  facebook_follow_up: { max: 70 }, instagram_follow_up: { max: 50 }, linkedin_follow_up: { max: 80 },
  facebook_last: { max: 55 }, instagram_last: { max: 45 }, linkedin_last: { max: 60 }, linkedin_first: { max: 100 },
};

/** The sentences of a message without its greeting line, lowercased and stripped to letters and digits. */
export function sentencesOf(text: string): string[] {
  const lines = text.split(/\n+/).map((x) => x.trim()).filter(Boolean);
  if (lines.length && /^(?:hi|hello|hey|dear)\b[^.?!]{0,40},?$/i.test(lines[0])) lines.shift();
  return lines.join(" ").split(/(?<=[.?!])\s+/).map((x) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()).filter((x) => x.length >= 15);
}

/** "I" versus "you" after the first sentence (the observation about them); one "I help ..." sentence is allowed. */
export function iVersusYou(text: string): { i: number; you: number } {
  const lines = text.split(/\n+/).map((x) => x.trim()).filter(Boolean);
  if (lines.length && /^(?:hi|hello|hey|dear)\b[^.?!]{0,40},?$/i.test(lines[0])) lines.shift();
  const sentences = lines.join(" ").split(/(?<=[.?!])\s+/).slice(1);
  let helpAllowed = true;
  const rest = sentences.filter((x) => { if (helpAllowed && /^I help\b/i.test(x)) { helpAllowed = false; return false; } return true; }).join(" ");
  return { you: (rest.match(/\byou(?:r|rs)?\b/gi) ?? []).length, i: (rest.match(/\b(?:i|i'm|i've|i'll|my)\b/gi) ?? []).length };
}

const offerWords = (t: string): string[] => t.toLowerCase().replace(/[’']/g, "").match(/[a-z0-9]+/g) ?? [];
/** Words of `a` found in `b` in the same order (longest common subsequence). */
function inOrder(a: string[], b: string[]): number {
  const row = new Array<number>(b.length + 1).fill(0);
  for (const w of a) for (let j = 1, diag = 0; j <= b.length; j++) { const up = row[j]; row[j] = w === b[j - 1] ? diag + 1 : Math.max(up, row[j - 1]); diag = up; }
  return row[b.length] ?? 0;
}
/** UAT 4: does a question in `text` carry this step's saved offer? The business name may be anything, and about one word in five may differ. */
export function offerAsked(text: string, offer: string | undefined): boolean {
  const want = offerWords((offer ?? "").replace(/\[business(?: name)?\]/gi, " "));
  if (!want.length) return false;
  const questions = text.match(/[^.?!\n]*\?/g) ?? [];
  return questions.some((x) => inOrder(want, offerWords(x)) >= Math.ceil(want.length * 0.8));
}

export function checkStep(kind: StepKind, text: string, ctx: StepCtx = {}): Hit[] {
  const hits: Hit[] = [...scanBanned(text)];
  const t = text.trim();
  if (!t) return [H("empty", "hard", "Empty message", "The writer returned nothing.")];
  const chars = t.length;
  const email = kind.startsWith("email");
  const asked = ASSET_ASK_RE.test(t) || offerAsked(t, ctx.stepOffer ?? (kind === "social_follow_up" ? ctx.freeAsset : undefined));

  // Pre-reply: no link, no address, no phone number in any message.
  if (URL_RE.test(t) || ADDRESS_RE.test(t) || PHONE_RE.test(t)) hits.push(H("link-before-reply", "hard", "Link, address or number before they replied", "Nothing to click or call goes in before a reply; send it by hand after a yes."));
  // Pre-reply: never a call, meeting or demo ask.
  const forCallAsk = t.replace(/\bbooks? a discussion calls?\b/gi, "books a booking"); // "books a discussion call" is (old) proof wording, not an ask: proof-drift flags it
  if (CALL_ASK_RE.test(forCallAsk)) hits.push(H("call-ask", "hard", "A call, meeting or demo ask", "Before a reply the only ask is a yes or no to receive something free."));
  if (UNSOURCED_RE.test(t) && !(ctx.namedSources ?? "").trim()) hits.push(H("unsourced-figure", "hard", "A demo or statistic figure with no named source", "Demo figures and chatbot statistics are not results. Add a named source in Settings or leave them out."));
  if (CRITICISM_RE.test(t) || SITE_LACKS_RE.test(t)) hits.push(H("site-criticism", "hard", "Criticises their website", "Describe the problem as lost calls or customers, never as what their website, form, chat or booking lacks."));
  if ((t.match(/\?/g) ?? []).length > 1) hits.push(H("one-ask", "soft", "More than one question", "One ask only."));
  // 10 Dec (Lakshmi, UAT round 2): social messages follow the same rule as emails (one rule everywhere).
  if (RATING_RE.test(ratingText(t, ctx.businessName))) hits.push(H("rating-mentioned", "soft", "Mentions their rating or reviews", "The writing rules: never mention their rating or reviews, in an email or a social message."));
  if (RATING_RE.test(ratingText(t, ctx.businessName)) && ctx.ratingAlready) hits.push(H("rating-twice", "hard", "Rating or review count repeated", "State the rating or review count at most once across all of a lead's messages (email and every social channel). Use a different true detail."));

  // A claim that the sender built or uses the assistant must stay close to the Settings proof line (their own website, never "my business").
  if (ctx.proofLine?.trim()) {
    const claims = /\bI(?:'ve| have)? (?:built|made|created|use|run|put together)\b/i.test(t);
    if ((claims || kind === "email3") && (proofOverlap(t, ctx.proofLine) < proofWordCount(ctx.proofLine) || (!/\bmy own\b/i.test(ctx.proofLine) && /\bmy own\b|\bown website\b/i.test(t)))) hits.push(H("proof-drift", "soft", "The proof sentence strays from your Settings proof line", "Say the proof the way the Settings proof line says it; do not add or change what was built."));
  }
  // 10 Dec (Lakshmi): drafts written with the old default proof line ("my agency's website") are flagged once Settings holds a proof line that does not say it.
  if (ctx.proofLine?.trim() && !/\bagency\b/i.test(ctx.proofLine) && /\bmy agency\b|\bagency'?s website\b/i.test(t)) hits.push(H("proof-drift", "soft", "Old proof line (\"my agency's website\")", "Your Settings proof line says it differently now; use the Settings proof line word for word."));
  // v3 (9 Dec): the website chatbot proof line is retired.
  if (ctx.proofLine?.trim() && !/website|discussion call/i.test(ctx.proofLine) && /\b(?:my|our) (?:own )?website\b|\bbooks? a discussion calls?\b/i.test(t) && !hits.some((h) => h.id === "proof-drift")) hits.push(H("proof-drift", "soft", "Old proof line (website chatbot wording)", "Your Settings proof line says it differently now; use the Settings proof line word for word."));
  const earlierMin = (ctx.earlierChars ?? []).length ? Math.min(...(ctx.earlierChars ?? [])) : null;

  if (kind === "email1") {
    if (chars > 450) hits.push(H("too-long", "soft", `Email 1 is ${chars} characters`, "About 450 characters at most."));
    if (!ctx.freeAsset?.trim()) hits.push(H("no-asset", "soft", "No free asset in Settings", "Check this: add a free asset in Settings."));
    else if (!asked) hits.push(H("no-asset-ask", "soft", "No yes/no offer to send something", "Close by offering to send the free asset."));
    const { i, you } = iVersusYou(t);
    if (ctx.proofLine?.trim() && (/\bI(?:'ve| have)? (?:built|made|created|use|run|put together)\b/i.test(t) || /\bmy own\b|\b(?:my|our) (?:own )?website\b|\bsame assistant\b/i.test(t))) hits.push(H("proof-in-email1", "soft", "The proof line is in email 1", "Email 1 is the observation, what you help with and the offer. The proof line goes in email 3."));
    if (i > you) hits.push(H("more-i-than-you", "soft", "More \"I\" than \"you\"", "Talk about them more than about you."));
  } else if (kind === "email2") {
    if (chars > 350) hits.push(H("too-long", "soft", `Email 2 is ${chars} characters`, "About 350 characters at most."));
    if (earlierMin !== null && chars >= earlierMin) hits.push(H("not-shorter", "soft", "Not shorter than email 1", "Each follow-up should be shorter than the one before."));
    if (!ctx.freeAsset?.trim()) hits.push(H("no-asset", "soft", "No second free asset in Settings", "Check this: add a free asset in Settings."));
  } else if (kind === "email3") {
    if (chars > 300) hits.push(H("too-long", "soft", `Email 3 is ${chars} characters`, "About 300 characters at most."));
    if (earlierMin !== null && chars >= earlierMin) hits.push(H("not-shorter", "soft", "Not shorter than the earlier emails", "Each email should be shorter than the one before."));
    if (!ctx.freeAsset?.trim()) hits.push(H("no-asset", "soft", "No free asset in Settings", "Check this: add a free asset in Settings."));
    else if (!asked) hits.push(H("no-asset-ask", "soft", "No yes/no offer to send something", "Close with one yes/no offer to send the free asset."));
    const seen = new Set((ctx.earlierTexts ?? []).flatMap(sentencesOf));
    const rep = sentencesOf(t).find((x) => seen.has(x));
    if (rep) hits.push(H("repeats-earlier", "soft", "Repeats a sentence from an earlier email", "Email 3 must not repeat any sentence of email 1: re-offer the free asset in new, shorter words.", ), );
  } else if (kind === "email4") {
    if (chars > 240) hits.push(H("too-long", "soft", `Email 4 is ${chars} characters`, "About 240 characters at most."));
    if (earlierMin !== null && chars >= earlierMin) hits.push(H("not-shorter", "soft", "Not shorter than the earlier emails", "The last email should be the shortest."));
    if (!REDIRECT_RE.test(t)) hits.push(H("no-redirect", "soft", "No \"who is the right person\" question", "Ask who else is the right person, and say declining is fine."));
    if (!LAST_RE.test(t)) hits.push(H("not-last", "soft", "Does not say it is the last email", "Say plainly that this is the last email."));
    if (ASSET_ASK_RE.test(t)) hits.push(H("new-offer", "soft", "A new offer in the last email", "No new offer or argument in the last email."));
  } else if (kind === "linkedin_note") {
    if (chars > 200) hits.push(H("too-long", "hard", `Connection note is ${chars} characters`, "200 characters at most."));
    if (OFFER_RE.test(t) || ASSET_ASK_RE.test(t)) hits.push(H("pitch-in-note", "hard", "A pitch in the connection note", "Observation only."));
    if (/\bthank(?:s| you) for (?:accepting|connecting)\b/i.test(t)) hits.push(H("thanks-accepting", "hard", "Thanks for accepting", "The note is sent before they accept."));
  } else {
    const ch = ctx.channel ?? "facebook";
    const step = kind === "social_first" ? "first" : kind === "social_follow_up" ? "follow_up" : "last";
    const lim = SOCIAL_WORD_LIMITS[`${ch}_${step}`];
    const w = wordCount(t);
    if (lim) {
      if (w > lim.max) hits.push(H("too-long", "soft", `${w} words`, `At most ${lim.max} words on ${ch}.`));
      if (lim.min && w < lim.min) hits.push(H("too-short", "soft", `${w} words`, `At least ${lim.min} words on ${ch}.`));
    }
    if (kind === "social_first") {
      // First message: observation, one problem, an easy question. No offer, no proof, no service description, no asset.
      if (OFFER_RE.test(t) || ASSET_ASK_RE.test(t)) hits.push(H("pitch-in-first", "hard", "An offer or service description in the first message", "Observation, one problem and an easy question only."));
      if (!/\?/.test(t)) hits.push(H("no-question", "soft", "No closing question", "Close on one easy question."));
    } else if (kind === "social_follow_up") {
      if (earlierMin !== null && chars >= earlierMin) hits.push(H("not-shorter", "soft", "Not shorter than the first message", "A follow-up should be shorter than the first message."));
      if (!SOCIAL_LOOK_BACK.test(t)) hits.push(H("no_look_back", "soft", "The follow-up does not refer back", "Refer back to your earlier message in one clause, for example \"I messaged you last week about missed calls.\""));
      if (!ctx.freeAsset?.trim()) hits.push(H("no-asset", "soft", "No free asset in Settings", "Check this: add a free asset in Settings."));
      else if (!asked) hits.push(H("no-asset-ask", "soft", "No yes/no offer to send something", "Offer to send the free asset so that \"yes\" is the whole reply."));
    } else {
      if (!REDIRECT_RE.test(t)) hits.push(H("no-redirect", "soft", "No \"who is the right person\" question", "Ask who else is the right person."));
      if (!LAST_RE.test(t)) hits.push(H("not-last", "soft", "Does not say it is the last message", "Say plainly that this is the last message."));
      if (ASSET_ASK_RE.test(t)) hits.push(H("new-offer", "soft", "A new offer in the last message", "The wrong offer for this step: no new offer or argument in the last message."));
    }
  }
  void email;
  return hits;
}

/** Subject line rules for email 1: 3 words or fewer, lowercase, plain, never a question, never Re:/Fwd:. Email 2 and 3 never carry a made-up "Re:". */
export function checkSubject(subject: string): Hit[] {
  const s = subject.trim();
  const hits: Hit[] = [];
  if (!s) return [H("empty-subject", "hard", "Empty subject", "Email 1 needs a subject.")];
  if (/^\s*(?:re|fwd?)\s*:/i.test(s)) hits.push(H("fake-re", "hard", "\"Re:\" or \"Fwd:\" in a subject", "Never fake a reply or a forward."));
  if (wordCount(s) > 3) hits.push(H("subject-long", "hard", `Subject has ${wordCount(s)} words`, "3 words or fewer."));
  if (/[A-Z]/.test(s)) hits.push(H("subject-case", "hard", "Subject is not lowercase", "Lowercase, plain."));
  if (/\?/.test(s)) hits.push(H("subject-question", "hard", "Subject is a question", "Never a question."));
  if (/[!:;]|[\u{1F300}-\u{1FAFF}]/u.test(s)) hits.push(H("subject-marks", "hard", "Punctuation tricks in the subject", "Plain words only."));
  if (/^\s*quick update\s*$/i.test(s)) hits.push(H("subject-quick-update", "hard", "\"Quick update\" as a subject", "Reads as a template. Name the actual topic."));
  hits.push(...scanBanned(s).filter((h) => h.level === "hard" && h.id !== "dash"));
  return hits;
}

export type StepStatus = "ready" | "check" | "blocked";

/** Hard hits block the draft; soft hits make it "check". */
/** Bump this whenever a check rule changes: unsent drafts last checked under an older version are re-checked once (and saved). */
export const RULES_VERSION = 16; // 16: a proof line per trade and saved facts count as used, so saved drafts are checked again, 18 Dec. 15: the website-domain warning on the address is gone, so saved drafts are checked again, 13 Dec. 14: email 2's default offer names the AI receptionist (writing rules v3.2), so saved drafts are checked again, 11 Dec. 13: a message carrying the step's saved offer counts as the yes/no offer, and "would it help" is an offer word, 11 Dec. 11: writing rules v3 (new proof line; each step's offer is the Settings text; website chatbot proof wording is flagged), 9 Dec. 10: 10: the default proof line is the v2 one (my own website), the social writer prompt follows the v2 rules. 9: the rating rule and a follow-up that does not refer back also apply to social messages, a new offer in the last message is flagged, 10 Dec. 8: soft checks for "I noticed", "your assistant" and a rating in an email (writing rules section 3), 10 Dec. 7: the subject limit is 3 words (was 2 by mistake; the writing rules always said 3), 8 Dec. 6: 6: the offer must match the step and a follow-up refers back (soft, four-step only), 7 Dec. 5: F38 ("5 Star" names) and F39 (sameness ignores the offer; "busy schedules"), 27 Nov

export function statusOf(hits: Hit[]): { status: StepStatus; reasons: string[] } {
  // Every reason is kept (the screens show them all), but the same rule is never listed twice and a reason never repeats itself.
  const seen = new Set<string>();
  const uniq = hits.filter((h) => { const k = `${h.id ?? h.label}|${h.excerpt ?? ""}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const hard = uniq.filter((h) => h.level === "hard"), soft = uniq.filter((h) => h.level === "soft");
  const line = (h: Hit) => {
    const lead = `${h.label}${h.excerpt ? ` ("${h.excerpt}")` : ""}`;
    const because = h.because.trim();
    return (because && because.toLowerCase() !== h.label.toLowerCase() ? `${lead}. ${because}` : lead).slice(0, 240);
  };
  if (hard.length) return { status: "blocked", reasons: [...hard, ...soft].map(line) };
  if (soft.length) return { status: "check", reasons: soft.map(line) };
  return { status: "ready", reasons: [] };
}

/** Reasons without repeats: the same text, or one that only restates another (shared first words), is listed once. Nothing is cut off. */
export function dedupeReasons(list: string[]): string[] {
  const norm = (r: string) => r.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const out: string[] = [];
  const keys: string[] = [];
  for (const r of list) {
    const k = norm(r);
    if (!k) continue;
    if (keys.some((x) => x === k || x.startsWith(k.slice(0, 40)) && k.length > 20 || k.includes(x) && x.length > 25 || x.includes(k) && k.length > 25)) continue;
    keys.push(k); out.push(r);
  }
  return out;
}

/** Does this text state the rating or the review count? (for the once-per-lead rule) */
export const mentionsRating = (t: string, businessName?: string | null): boolean => RATING_RE.test(ratingText(t, businessName));

/** Safe repair of an email 1 subject before it is checked: lowercase, no question mark or leading Re:/Fwd:, first three words. */
export function tidySubject(subject: string): string {
  const words = subject.replace(/^\s*(?:re|fwd?)\s*:\s*/i, "").replace(/[?!:;"]/g, " ").toLowerCase().split(/\s+/).filter(Boolean);
  return words.slice(0, 3).join(" ");
}
