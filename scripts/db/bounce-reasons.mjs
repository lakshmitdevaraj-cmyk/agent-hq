// P3 run J: old bounces get their reason during the import (P5). The old app threw away what AgentMail's `message.bounced` event
// said (bounce.type, bounce.sub_type, recipients[].status); the raw events are kept only 30 days, so the reasons are copied onto the
// bounced emails (and their bounced-address entries) from those events at import time. Pure: rows in, the same rows changed.
// A bounce is matched to its event by the AgentMail message id. A bounced email with no event left stays without a reason: nothing
// is guessed.
import { bounceFromCarrier } from "../../netlify/functions/lib/bounce.ts";

/** { bounce_type, bounce_sub_type, bounce_code } from one webhook event body, or null when it is not a bounce event. */
export function bounceFromBody(body) {
  let b = body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { return null; } }
  if (!b || typeof b !== "object" || b.event_type !== "message.bounced" || !b.bounce || typeof b.bounce !== "object") return null;
  const kept = bounceFromCarrier(b.bounce);
  return kept ? { bounce_type: kept.type, bounce_sub_type: kept.sub_type, bounce_code: kept.code } : null;
}

const whenOf = (e) => { const t = Date.parse(e.body?.bounce?.timestamp ?? e.received_at ?? ""); return Number.isNaN(t) ? 0 : t; };

/**
 * Sets the three bounce_* fields on every bounced email whose event is in `events`, and on the bounced-address contact entry of the
 * same address. `events` are webhook event rows ({ body, received_at }). Returns counts for the import report.
 */
export function addBounceReasons({ emails, contacts, events }) {
  const byMessage = new Map(); // message id -> { reason, at }: the latest event of a message wins (AgentMail retries)
  for (const e of events ?? []) {
    const reason = bounceFromBody(e.body);
    const id = typeof e.body === "string" ? null : e.body?.bounce?.message_id;
    if (!reason || !id) continue;
    const at = whenOf(e), had = byMessage.get(id);
    if (!had || at >= had.at) byMessage.set(id, { reason, at });
  }
  let filled = 0, withoutReason = 0;
  const byAddress = new Map();
  for (const m of emails) {
    if (m.status !== "bounced" && !m.bounced_at) continue;
    const hit = m.agentmail_message_id ? byMessage.get(m.agentmail_message_id) : null;
    if (!hit) { withoutReason++; continue; }
    Object.assign(m, hit.reason);
    filled++;
    if (m.to_key && (!byAddress.has(m.to_key) || hit.at >= byAddress.get(m.to_key).at)) byAddress.set(m.to_key, hit);
  }
  let contactsFilled = 0;
  for (const c of contacts ?? []) {
    if (c.kind !== "bounced") continue;
    const hit = byAddress.get(String(c.email ?? "").toLowerCase());
    if (!hit) continue;
    Object.assign(c, hit.reason);
    contactsFilled++;
  }
  return { emails: filled, contacts: contactsFilled, bounced_without_reason: withoutReason };
}
