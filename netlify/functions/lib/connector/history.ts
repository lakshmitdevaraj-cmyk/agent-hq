// P2b (C3): History entries for the connector (activity, category 'connector'). Tool name, counts and ids only:
// never a message body, an address, a key or a token.
import { randomBytes } from "node:crypto";
import type { Q } from "../sql/leads.ts";

type Row = Record<string, unknown>;
const SAFE_ID = /^[A-Za-z0-9_.:-]{1,80}$/;

/** Keeps only numbers, booleans, short safe ids and lists of them; drops anything that could be text from outside. */
export function safeDetails(d: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(d)) {
    if (typeof v === "number" || typeof v === "boolean" || v === null) out[k] = v;
    else if (typeof v === "string" && SAFE_ID.test(v) && !v.includes("@")) out[k] = v;
    else if (Array.isArray(v)) out[k] = v.filter((x) => typeof x === "string" && SAFE_ID.test(x) && !x.includes("@")).slice(0, 50);
  }
  return out;
}

export async function logConnector(q: Q, summary: string, details: Row, at: Date = new Date()): Promise<void> {
  const id = randomBytes(9).toString("base64url");
  await q`insert into activity (id, blob_key, agent_id, category, summary, details, created_at)
          values (${id}, ${`${at.toISOString()}-${id}`}, ${"connector"}, 'connector', ${summary.slice(0, 200)}, ${q.json(safeDetails(details) as never)}, ${at})`;
}
