// P4 part D: what the writer may say about a lead. Only saved facts, each from the lead's own record. Never the rating, the review
// count or review words (docs/writing-rules.md: never mention their rating or reviews). A confirmed owner first name only.
import type { Hit } from "../messagerules.ts";

type Row = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** The greeting the rules allow: "Hi <first name>," only for a confirmed owner (contact_name is set only for a high-confidence owner), else "Hi there,". */
export function greeting(lead: Row): string {
  const n = s(lead.contact_name);
  const first = n ? n.split(/\s+/)[0] : null;
  return first ? `Hi ${first},` : "Hi there,";
}

export function leadEvidence(lead: Row): string[] {
  const sc = (lead.site_check ?? {}) as Row;
  const out: string[] = [];
  const trade = s(sc.real_trade) ?? s(lead.category);
  if (trade) out.push(`Their real trade: ${trade}.`);
  if (sc.mentions_24_7 === true) out.push("Their website says they are available 24/7 or for emergencies (it does not say who answers the phone).");
  if (sc.advertises_emergency === true) out.push("Their website advertises emergency service.");
  if (!s(sc.chat_widget) && sc.checked_at) out.push("Their website has no live chat that we could find.");
  if (s(sc.booking_tool)) out.push(`Their website has online booking (${String(sc.booking_tool).slice(0, 40)}).`);
  if (sc.has_contact_form === true && !s(sc.booking_tool)) out.push("Their website has a contact form but no online booking.");
  const details = Array.isArray(sc.details) ? (sc.details as Row[]) : [];
  for (const d of details.slice(0, 3)) { const t = s(d.text); if (t) out.push(`From their website: ${t.slice(0, 160)}`); }
  return out;
}

// ── Item 34 (13 Dec): email 1 and a first message start from a real saved fact ──

const detailTexts = (sc: Row): string[] => (Array.isArray(sc.details) ? (sc.details as Row[]) : []).map((d) => s(d.text)).filter((t): t is string => !!t).slice(0, 3);

/** The facts worth opening with, strongest first: something their site says about them, then 24/7, emergency service, a form with no booking. */
export function strongFacts(lead: Row): string[] {
  const sc = (lead.site_check ?? {}) as Row;
  return [
    ...detailTexts(sc).map((t) => `From their website: ${t.slice(0, 160)}`),
    ...(sc.mentions_24_7 === true ? ["Their website says they are available 24/7 or for emergencies."] : []),
    ...(sc.advertises_emergency === true ? ["Their website advertises emergency service."] : []),
    ...(sc.has_contact_form === true && !s(sc.booking_tool) ? ["Their website has a contact form but no online booking."] : []),
  ];
}

/** The prompt lines that say what to open with (writing rules §4). */
export function openingLines(lead: Row): string[] {
  const [best] = strongFacts(lead);
  return best ? [`Open with this fact, then say in the next sentence why it costs them calls or jobs, joined with "so", "because" or "that means": ${best}`]
    : ["There is no saved fact to open with: open from their trade and town, without claiming anything else about this business."];
}

const COMMON = new Set(["website", "their", "service", "services", "business", "company", "customers", "about", "today", "local", "offer", "offers", "calls", "plumbing", "plumber", "heating", "cooling", "roofing", "electrical", "since", "every", "which", "with", "from", "they", "that", "this", "have"]);
const words = (t: string) => t.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !COMMON.has(w));

/** A warning when a first message uses none of the saved facts (none saved: nothing to warn about). */
export function factHits(text: string, lead: Row): Hit[] {
  const sc = (lead.site_check ?? {}) as Row;
  if (!strongFacts(lead).length) return [];
  const body = text.toLowerCase();
  const used = new Set(words(body));
  const own = new Set(words(String(lead.name ?? "")));
  // Item 26 (18 Dec): the site check's own facts and the facts saved on the lead count too. Words must still match one of them.
  const saved = [...(Array.isArray(sc.facts) ? (sc.facts as Array<{ evidence?: { text?: unknown } }>).map((f) => String(f.evidence?.text ?? "")) : []), ...(Array.isArray(lead.saved_facts) ? (lead.saved_facts as unknown[]).map((f) => String(f).replace(/https?:\/\/\S+/g, "")) : [])];
  const uses = [...detailTexts(sc), ...saved].some((d) => words(d).some((w) => !own.has(w) && used.has(w)))
    || (sc.mentions_24_7 === true && /24\s*\/\s*7|24[- ]hours?|around the clock|day or night|after[- ]hours|any time|at night|weekend/.test(body))
    || (sc.advertises_emergency === true && /emergenc|urgent|burst/.test(body))
    || (sc.has_contact_form === true && /\b(?:form|booking|book online)\b/.test(body));
  return uses ? [] : [{ id: "no_saved_fact", level: "soft", label: "Uses no saved fact about them", because: "Open with something true about this business from its saved details, then why that costs them calls." }];
}

