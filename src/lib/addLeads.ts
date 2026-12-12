// P3 run I (A1): the Add lead window's plain helpers: read a CSV, guess which column is which, let the person change that,
// and turn the rows into what outreach.leads.add takes (format "rows"). The server checks every row for duplicates
// (dry_run = the preview). No imports, so `node --test` can load it.

export const LEAD_FIELDS = ["name", "website", "phone", "email", "link", "address", "category"] as const;
export type LeadField = (typeof LEAD_FIELDS)[number];
export const FIELD_LABEL: Record<LeadField, string> = { name: "Business name", website: "Website", phone: "Phone", email: "Email", link: "Link (Google Maps, Facebook, Instagram, LinkedIn)", address: "Address", category: "Category" };
export const MAX_ROWS = 500;

/** The CSV as rows of cells: quotes, "" escapes, commas and line breaks inside quotes, CRLF, a leading BOM. */
export function readCsv(text: string): string[][] {
  const s = String(text ?? "").replace(/^﻿/, "");
  const out: string[][] = [];
  let field = "", rec: string[] = [], q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; } else if (ch === '"') q = false; else field += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ",") { rec.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && s[i + 1] === "\n") i++; rec.push(field); out.push(rec); rec = []; field = ""; }
    else field += ch;
  }
  if (field !== "" || rec.length) { rec.push(field); out.push(rec); }
  return out.filter((r) => r.some((c) => c.trim() !== ""));
}

const GUESS: Record<LeadField, RegExp> = {
  name: /^(business|company|name|business name|company name|title)$/i,
  website: /^(website|web|site|url|web site|domain)$/i,
  phone: /^(phone|phone number|telephone|tel|mobile|cell)$/i,
  email: /^(email|e-?mail|email address)$/i,
  link: /^(link|maps|google maps|maps url|facebook|instagram|linkedin|profile|page)$/i,
  address: /^(address|street address|location)$/i,
  category: /^(category|niche|type|trade|industry)$/i,
};

/** Which column (0, 1, 2...) holds each field, guessed from the header row; null = not in the file. A column is used once. */
export function guessMapping(headers: string[]): Record<LeadField, number | null> {
  const map = Object.fromEntries(LEAD_FIELDS.map((f) => [f, null])) as Record<LeadField, number | null>;
  const taken = new Set<number>();
  for (const f of LEAD_FIELDS) {
    const i = headers.findIndex((h, idx) => !taken.has(idx) && GUESS[f].test(h.trim()));
    if (i >= 0) { map[f] = i; taken.add(i); }
  }
  return map;
}

/** The rows (without the header) as lead objects, by the chosen mapping. Empty cells are left out; a row with nothing mapped is dropped. */
export function applyMapping(rows: string[][], mapping: Record<LeadField, number | null>): Array<Partial<Record<LeadField, string>>> {
  const out: Array<Partial<Record<LeadField, string>>> = [];
  for (const r of rows) {
    const lead: Partial<Record<LeadField, string>> = {};
    for (const f of LEAD_FIELDS) {
      const i = mapping[f];
      const v = i === null || i === undefined ? "" : (r[i] ?? "").trim();
      if (v) lead[f] = v;
    }
    if (Object.keys(lead).length) out.push(lead);
  }
  return out;
}

/** Says what is wrong before anything is sent: no name column, or too many rows. Empty string = fine. */
export function mappingProblem(mapping: Record<LeadField, number | null>, count: number): string {
  if (mapping.name === null) return "Pick which column holds the business name.";
  if (mapping.website === null && mapping.phone === null && mapping.email === null && mapping.link === null) return "Pick at least one of website, phone, email or link.";
  if (count === 0) return "There are no rows to add.";
  if (count > MAX_ROWS) return `At most ${MAX_ROWS} leads at a time: this file has ${count}.`;
  return "";
}

/** One line for the preview: "3 will be added, 1 already exists, 1 can't be added". */
export function previewSummary(p: { added: unknown[]; duplicates: unknown[]; refused: unknown[] }): string {
  const bits = [`${p.added.length} will be added`];
  if (p.duplicates.length) bits.push(`${p.duplicates.length} already ${p.duplicates.length === 1 ? "exists" : "exist"}`);
  if (p.refused.length) bits.push(`${p.refused.length} can't be added`);
  return bits.join(", ");
}
