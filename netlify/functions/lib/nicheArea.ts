// P3 run K: the trade ("niche") and the place ("area") of a campaign, for Analytics. A campaign stores a whole search sentence
// as its niche ("HVAC contractors in Fakeville, Texas, USA with at least 4 star ratings") and its area in two spellings
// ("Fakeville, TX" and "Fakeville, Texas, USA"). The trade is read from the campaign name, the place from the stored area.
// No imports, so `node --test` can load it.

const STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL",
  georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME",
  maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV",
  "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK",
  oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT",
  vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
};

const tidy = (s: unknown) => String(s ?? "").replace(/["“”]/g, "").replace(/\s+/g, " ").replace(/^[\s.,;:–—-]+|[\s.,;:–—-]+$/g, "");

/** "Fakeville, Texas, USA" and "Fakeville, Tx" both become "Fakeville, TX"; a place outside the US is left as written. */
function placeText(raw: unknown): string {
  let p = tidy(raw).replace(/,?\s*(USA|United States)$/i, "");
  const parts = p.split(",").map((x) => x.trim()).filter(Boolean);
  const last = parts[parts.length - 1]?.toLowerCase() ?? "";
  if (parts.length > 1 && STATES[last]) parts[parts.length - 1] = STATES[last];
  else if (parts.length > 1 && /^[a-z]{2}$/i.test(last) && Object.values(STATES).includes(last.toUpperCase())) parts[parts.length - 1] = last.toUpperCase();
  p = parts.join(", ");
  return p;
}

/** The part of the search sentence after " in ": "... in Fakeville, TX, 20 leads." gives "Fakeville, TX". */
function sentencePlace(sentence: string): string {
  const m = /\bin\s+(.+?)(?:,?\s+with\b|,?\s+\d+\s+leads?\b|,?\s+within\b|,?\s+with a\b|\.\s*$|$)/i.exec(tidy(sentence));
  return m ? placeText(m[1]) : "";
}

/** The part of the search sentence before " in ", without "contractors", "companies" and the like. */
function sentenceTrade(sentence: string): string {
  const s = tidy(sentence).replace(/^i want to (?:target|find)\s+/i, "");
  const at = s.search(/\s+in\s+/i);
  if (at < 1) return "";
  return tidy(s.slice(0, at).replace(/\s+(contractors|companies|businesses|services|firms|pros|professionals)$/i, ""));
}

function tradeFromName(name: string, city: string): string {
  const n = tidy(name);
  let t = "";
  const at = city ? n.toLowerCase().indexOf(city.toLowerCase()) : -1;
  if (at > 0) t = n.slice(0, at);
  else {
    const dash = n.search(/\s[–—-]\s/);
    if (dash > 0) t = n.slice(0, dash);
  }
  return tidy(t.replace(/\s+(in|near|at)\s*$/i, ""));
}

export function nicheAndArea(c: { name?: unknown; niche?: unknown; area?: unknown }): { niche: string; area: string } {
  const sentence = String(c.niche ?? "");
  const area = placeText(c.area) || sentencePlace(sentence) || "Other";
  const city = area === "Other" ? "" : area.split(",")[0].trim();
  const niche = tradeFromName(String(c.name ?? ""), city) || sentenceTrade(sentence) || "Other";
  return { niche, area };
}

type Counts = { leads: number; sent: number; replied: number; bounced: number };
type Named = Counts & { name: string; rate: number | null };

/** Adds up campaign rows by trade and by place. Names that differ only in capital letters are one group; the first spelling is kept. */
export function groupNicheArea(rows: Array<Counts & { name?: unknown; niche?: unknown; area?: unknown }>): { by_niche: Named[]; by_area: Named[] } {
  const add = (m: Map<string, Named>, label: string, r: Counts) => {
    const key = label.toLowerCase();
    const g = m.get(key) ?? { name: label, leads: 0, sent: 0, replied: 0, bounced: 0, rate: null };
    g.leads += r.leads; g.sent += r.sent; g.replied += r.replied; g.bounced += r.bounced;
    m.set(key, g);
  };
  const niches = new Map<string, Named>(), areas = new Map<string, Named>();
  for (const r of rows) {
    const x = nicheAndArea(r);
    add(niches, x.niche, r);
    add(areas, x.area, r);
  }
  const done = (m: Map<string, Named>) => [...m.values()]
    .map((g) => ({ ...g, rate: g.sent > 0 ? g.replied / g.sent : null }))
    .sort((a, b) => b.sent - a.sent || a.name.localeCompare(b.name));
  return { by_niche: done(niches), by_area: done(areas) };
}
