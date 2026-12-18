// 18 Dec (item 15): does the domain of an email address receive mail? "dead" only when the domain does not exist, refuses all
// mail (null MX) or has neither a mail nor an address record. A timeout or a DNS fault is "unknown" and blocks nothing.
// Never compares the email's domain with the website's (her rule, 13 Dec).
import { Resolver } from "node:dns/promises";

export type MailDomain = { domain: string; result: "ok" | "dead" | "unknown" };
export type Dns = { resolveMx(d: string): Promise<Array<{ exchange: string }>>; resolve4(d: string): Promise<string[]>; resolve6(d: string): Promise<string[]> };
const GONE = new Set(["ENOTFOUND", "ENODATA"]);
const codeOf = (e: unknown) => String((e as { code?: unknown })?.code ?? "");

export async function mailDomain(address: string, dns: Dns = new Resolver({ timeout: 4000, tries: 2 })): Promise<MailDomain | null> {
  const domain = /@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(address.trim())?.[1]?.toLowerCase();
  if (!domain) return null;
  const as = (result: MailDomain["result"]): MailDomain => ({ domain, result });
  try {
    const mx = await dns.resolveMx(domain);
    if (mx.length) return as(mx.every((r) => r.exchange === "" || r.exchange === ".") ? "dead" : "ok");
  } catch (e) { if (!GONE.has(codeOf(e))) return as("unknown"); }
  const answers = await Promise.all([dns.resolve4(domain), dns.resolve6(domain)].map((p) => p.then((r) => (r.length ? "ok" : "gone"), (e) => (GONE.has(codeOf(e)) ? "gone" : "fault"))));
  return as(answers.includes("ok") ? "ok" : answers.includes("fault") ? "unknown" : "dead");
}
