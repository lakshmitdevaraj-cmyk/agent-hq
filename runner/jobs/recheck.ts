// P4 part C2 (F44): the job `recheck_drafts`. After a rules change (RULES_VERSION) the unsent drafts last checked under an older
// version are re-checked HERE, in batches, never inside a list. Same verdicts as the old list-time check (lib/sql/emailchecks.ts
// recheckStaleDrafts). Payload: optional campaign_id (none = every campaign). Resumable: a stamped draft is no longer stale, and
// the walk goes by id, so a draft that cannot be checked is passed over once, not forever. Prints nothing itself.
import { recheckStaleDrafts } from "../../netlify/functions/lib/sql/emailchecks.ts";
import { emailRecord } from "../../netlify/functions/lib/sql/emails.ts";
import { RULES_VERSION } from "../../netlify/functions/lib/messagerules.ts";
import type { Handler } from "../run.ts";
import { inTx } from "../tx.ts";

export const BATCH = 25;

export function recheckDrafts(o: { batchSize?: number } = {}): Handler {
  return async (ctx) => {
    const cid = typeof ctx.payload.campaign_id === "string" ? ctx.payload.campaign_id : null;
    const size = Math.max(1, o.batchSize ?? BATCH);
    const stale = (after: string) => ctx.q`select * from emails where status = 'drafted' and not is_duplicate and rules_version is distinct from ${RULES_VERSION}
      and (${cid}::text is null or campaign_id = ${cid}) and id > ${after} order by id limit ${size}`;
    const [{ n }] = await ctx.q`select count(*)::int as n from emails where status = 'drafted' and not is_duplicate and rules_version is distinct from ${RULES_VERSION}
      and (${cid}::text is null or campaign_id = ${cid})`;
    const total = n as number;
    let done = 0, last = "";
    await ctx.progress({ done, total, note: "rechecking_drafts" });
    for (;;) {
      const rows = await stale(last);
      if (rows.length === 0) break;
      await inTx(ctx.q, (tx) => recheckStaleDrafts(tx, rows.map((r) => emailRecord(r))));
      last = String(rows[rows.length - 1].id);
      done += rows.length;
      await ctx.progress({ done, total, note: "rechecking_drafts" });
      if (done < total) ctx.checkTime();
    }
  };
}
