// P4 part D: what the writer may say about a lead. Only saved facts, each from the lead's own record. Never the rating, the review
// count or review words (docs/writing-rules.md: never mention their rating or reviews). A confirmed owner first name only.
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
