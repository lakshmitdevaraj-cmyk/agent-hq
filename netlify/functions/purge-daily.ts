// P3 run K: the daily cleanup (a Netlify scheduled function: once a day, declared here, so netlify.toml is untouched).
// SQL backend only: on Blobs it does nothing. It only starts running once the site is deployed (P5). What goes and how long things
// are kept is in migration 0010 and lib/sql/cleanup.ts; the result is recorded for Settings > History.
import { schedule } from "@netlify/functions";

export async function purgeDaily(env: Record<string, string | undefined> = process.env, now: Date = new Date()): Promise<{ statusCode: number; body: string }> {
  if (env.DATA_BACKEND !== "sql") return { statusCode: 200, body: JSON.stringify({ skipped: "DATA_BACKEND is not sql" }) };
  const [{ withTx }, { runCleanup }] = await Promise.all([import("./lib/db/client.ts"), import("./lib/sql/cleanup.ts")]);
  const result = await withTx((tx) => runCleanup(tx, now));
  return { statusCode: 200, body: JSON.stringify(result) };
}

// 03:30 UTC: night in the US, before the working day starts.
export const handler = schedule("30 3 * * *", async () => purgeDaily());
