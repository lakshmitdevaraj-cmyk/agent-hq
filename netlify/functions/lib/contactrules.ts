// The pure half of contacts.ts (no store), so database-only code (the runners) can use it without Netlify Blobs.
import { emailKey } from "./outreach";

export type Contacts = {
  /** address -> campaign ids it was emailed from */
  sent: Map<string, Set<string>>;
  bounced: Set<string>;
};

export const emptyContacts = (): Contacts => ({ sent: new Map(), bounced: new Set() });

export type ContactBlock = { code: "bounced" | "already_contacted"; message: string };

/**
 * Should this address be skipped for a campaign? Bounced anywhere: always.
 * Emailed from a DIFFERENT campaign: yes. Emailed earlier in THIS campaign: no,
 * that is a sequence follow-up (a second step-1 draft is already prevented by the
 * per-(lead, step) draft check).
 */
export function contactBlock(c: Contacts, email: string | null | undefined, campaignId: string, opts: { isTest?: boolean } = {}): ContactBlock | null {
  const k = emailKey(email);
  if (!k) return null;
  if (c.bounced.has(k)) return { code: "bounced", message: "Skipped: bounced earlier" };
  const from = c.sent.get(k);
  // A test lead (your own address) may be emailed again and again; only a real bounce still blocks it.
  if (!opts.isTest && from && [...from].some((id) => id !== campaignId)) return { code: "already_contacted", message: "Skipped: already contacted in another campaign" };
  return null;
}
