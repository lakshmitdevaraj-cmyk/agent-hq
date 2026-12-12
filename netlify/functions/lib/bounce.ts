// P3 run J: the plain reason for a bounce. Pure. AgentMail's message.bounced event gives bounce.type (Permanent / Transient),
// bounce.sub_type (General, Suppressed, MailboxFull ...) and, per recipient, the receiving server's code (recipients[].status,
// e.g. 5.1.1). The code says most; the event's own type does not (a "Transient" event can carry 5.1.1). Order: the code, then
// sub_type MailboxFull, then sub_type Suppressed, then Other. Nothing recorded (an old bounce) is "Reason not recorded".

export type BounceInfo = { type?: string | null; sub_type?: string | null; code?: string | null };
export type ReasonKey = "no_such_address" | "mailbox_off" | "mailbox_full" | "blocked" | "no_answer" | "suppressed" | "other" | "unknown";
export type Reason = { key: ReasonKey; label: string; code: string | null; /** A full mailbox is a real address: only that one. */ real_address: boolean };

export const REASON_LABEL: Record<ReasonKey, string> = {
  no_such_address: "Address doesn't exist",
  mailbox_off: "Mailbox switched off",
  mailbox_full: "Mailbox full",
  blocked: "Blocked by their server",
  no_answer: "Their server didn't answer",
  suppressed: "AgentMail would not send: this address bounced before",
  other: "Other",
  unknown: "Reason not recorded",
};
/** The order the screens list the reasons in. */
export const REASON_ORDER: ReasonKey[] = ["no_such_address", "mailbox_off", "mailbox_full", "blocked", "no_answer", "suppressed", "other", "unknown"];

/** The first X.Y.Z status code (X is 4 or 5) in a server line such as "550 5.1.1 no such user", or null. */
export function bounceCode(text: string | null | undefined): string | null {
  const m = /(?<![\d.])([45])\.(\d{1,3})\.(\d{1,3})(?![\d.])/.exec(String(text ?? ""));
  return m ? `${m[1]}.${m[2]}.${m[3]}` : null;
}

export function bounceReason(b: BounceInfo | null | undefined): Reason {
  const code = bounceCode(b?.code);
  const sub = String(b?.sub_type ?? "").trim().toLowerCase();
  const done = (key: ReasonKey, label = REASON_LABEL[key]): Reason => ({ key, label, code, real_address: key === "mailbox_full" });
  if (code) {
    const [cls, subject] = code.split(".").map(Number);
    if (cls === 5) {
      if (subject === 1 || code === "5.4.1" || code === "5.5.0") return done("no_such_address");
      if (code === "5.2.1") return done("mailbox_off");
      if (code === "5.2.2" || code === "5.3.0") return done("mailbox_full");
      if (subject === 7) return done("blocked");
    }
    if (cls === 4 && sub !== "mailboxfull") return done("no_answer");
  }
  if (sub === "mailboxfull") return done("mailbox_full");
  if (sub === "suppressed") return done("suppressed");
  if (code) return done("other", `Other (${code})`);
  if (!b || (!b.type && !b.sub_type && !b.code)) return done("unknown");
  return done("other");
}

const clip = (v: unknown, n: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
/**
 * What to keep from AgentMail's `bounce` block (webhook `message.bounced`): the event's type and sub_type, and the first status code
 * found in its recipients (`recipients[].status`, e.g. "5.1.1" or "550 5.1.1 ..."). Values are cut to a sane length. Null when there
 * is nothing to keep, so a bounce without the fields leaves the columns empty.
 */
export function bounceFromCarrier(b: unknown): { type: string | null; sub_type: string | null; code: string | null } | null {
  if (!b || typeof b !== "object") return null;
  const o = b as { type?: unknown; sub_type?: unknown; reason?: unknown; recipients?: unknown };
  const recipients = Array.isArray(o.recipients) ? (o.recipients as Array<{ status?: unknown }>) : [];
  const code = recipients.map((r) => bounceCode(typeof r?.status === "string" ? r.status : null)).find(Boolean) ?? bounceCode(typeof o.reason === "string" ? o.reason : null);
  const type = clip(o.type, 30), sub_type = clip(o.sub_type, 60);
  return type || sub_type || code ? { type, sub_type, code } : null;
}
