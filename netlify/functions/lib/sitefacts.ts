// P4 part C4 (F32, site-facts half): three facts read from the website by plain code (no AI), each with the text it was read from.
// They only raise a flag (lib/sql/fitflags.ts); nothing is ever drafted or skipped because of them without Lakshmi's say-so.
// Conservative on purpose: "24/7 emergency service" is NOT an answering service, one address is NOT several locations.
import type { Page } from "./sitecheck";
import { pageText } from "./sitecheck";

const WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const snippet = (text: string, at: number, len: number) => text.slice(Math.max(0, at - 60), at + len + 60).replace(/\s+/g, " ").trim().slice(0, 200);

const COUNT_RX = /\b(\d{1,3}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:convenient\s+|local\s+)?(?:locations|offices|branches|shops|service centers)\b/i;
// "123 Made Up Rd, Katy, TX 77449": a street line, a town, a state and a ZIP.
const ADDR_RX = /\b\d{2,5}\s+[A-Za-z0-9.' -]{3,40},?\s+[A-Za-z.' -]{2,25},?\s+[A-Z]{2}\s+\d{5}\b/g;

/** How many locations the site shows (null when it shows one or none). */
export function locationsCount(pages: Page[]): { count: number; evidence: string } | null {
  let best: { count: number; evidence: string } | null = null;
  const addrs = new Set<string>();
  for (const p of pages) {
    const text = pageText(p.html);
    const m = COUNT_RX.exec(text);
    if (m) {
      const n = /^\d+$/.test(m[1]) ? Number(m[1]) : WORDS[m[1].toLowerCase()] ?? 0;
      if (n >= 2 && (!best || n > best.count)) best = { count: n, evidence: snippet(text, m.index, m[0].length) };
    }
    for (const a of text.match(ADDR_RX) ?? []) addrs.add(a.toLowerCase().replace(/[^a-z0-9]/g, ""));
  }
  if (!best && addrs.size >= 3) best = { count: addrs.size, evidence: `${addrs.size} different street addresses on the site` };
  return best;
}

const ANSWERING_RX = [
  /\b(?:live\s+)?answering\s+(?:service|team|center|centre)\b/i,
  /\b(?:ai|virtual)\s+receptionist\b/i,
  /\b24\s*\/\s*7\s+live\s+(?:agents?|operators?|answering|support)\b/i,
  /\bcall\s+(?:center|centre)\b/i,
];
/** A real answering service or AI/virtual receptionist (not "24/7 emergency service", not "open 24 hours"). */
export function answeringService(pages: Page[]): { name: string; evidence: string } | null {
  for (const p of pages) {
    const text = pageText(p.html);
    for (const rx of ANSWERING_RX) {
      const m = rx.exec(text);
      if (m) return { name: m[0].trim().toLowerCase().slice(0, 40), evidence: snippet(text, m.index, m[0].length) };
    }
  }
  return null;
}

/** Agency and template website vendors named in the footer or the generator tag. Easy to extend. */
const BUILDERS = ["Scorpion", "Thryv", "Hibu", "Yodle", "Netsertive", "Mighty Local", "Blue Corona", "Rize Marketing", "Slingshot Web", "Contractor Websites"];
const BUILDER_RX = new RegExp(`(?:powered by|designed by|built by|website by|site by|created by|generator["']?\\s+content=["'])\\s*(?:<[^>]*>\\s*)*(${BUILDERS.map((b) => b.replace(/ /g, "\\s+")).join("|")})\\b`, "i");
/** A known template/agency builder (the name), or null. */
export function templateBuilder(pages: Page[]): { name: string; evidence: string } | null {
  for (const p of pages) {
    const m = BUILDER_RX.exec(p.html);
    if (m) return { name: m[1].replace(/\s+/g, " "), evidence: `The page says it is by ${m[1].replace(/\s+/g, " ")}.` };
  }
  return null;
}
