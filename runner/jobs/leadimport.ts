// The job `lead_import` (payload: campaign_id): waits for the Google Maps search the app started and imports its leads, with no
// page open (batch 13 Dec, item 13). It calls the same sync() as the page's poll, so an open page and the job never import
// twice (the claim in leadgen.ts). It only reads the run: it can never start a second Apify search.
import { randomUUID } from "node:crypto";
import { sync, type LeadgenDeps } from "../../netlify/functions/lib/sql/leadgen.ts";
import { CampaignError } from "../../netlify/functions/lib/sql/campaigns.ts";
import { getApifyRunStatus, getApifyDatasetItems, extractLeadFromApify } from "../../netlify/functions/lib/apifymaps";
import type { Handler } from "../run.ts";
import { inTx } from "../tx.ts";

export type LeadImportOpts = LeadgenDeps & { wait?: (ms: number) => Promise<void>; pollMs?: number; maxMs?: number; now?: () => number };

const code = (c: string) => Object.assign(new Error(c), { code: c });
const POLL_MS = 8_000;
const MAX_MS = 30 * 60_000;

export function leadImportJob(o: LeadImportOpts = {}): Handler {
  return async (ctx) => {
    const id = ctx.payload.campaign_id;
    if (typeof id !== "string" || !id) throw code("bad_payload");
    const { wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), pollMs = POLL_MS, maxMs = MAX_MS, now = Date.now, ...given } = o;
    const deps: LeadgenDeps = {
      apifyKey: async () => process.env.APIFY_TOKEN || null, runStatus: getApifyRunStatus, datasetItems: getApifyDatasetItems,
      extractLead: extractLeadFromApify as LeadgenDeps["extractLead"], ...given,
    };
    const t0 = now();
    let errors = 0;
    await ctx.progress({ done: 0, total: 1, note: "finding_leads" });
    for (;;) {
      let out: { status?: unknown; changed?: unknown } | null = null;
      try {
        // A state sync() wrote before refusing (a failed run) is kept, as the app keeps it.
        const r = await inTx(ctx.q, async (tx) => {
          try { return { out: await sync(tx, { id }, deps, { newId: () => randomUUID().slice(0, 10) }) }; }
          catch (e) { if (e instanceof CampaignError && e.keep) return { kept: e }; throw e; }
        });
        if ("kept" in r) throw code("lead_search_failed");
        out = r.out as { status?: unknown; changed?: unknown };
        errors = 0;
      } catch (e) {
        const status = (e as { status?: unknown }).status;
        if (status === 404) throw code("campaign_not_found");
        if (status === 400) throw code("apify_key_missing");
        if ((e as { code?: unknown }).code === "lead_search_failed" || ++errors >= 3) throw code("lead_search_failed");
      }
      if (out && out.status === "failed" && out.changed) throw code("lead_search_failed");
      if (out && out.status !== "searching") break;
      if (now() - t0 > maxMs) throw code("lead_search_timeout");
      ctx.checkTime();
      await wait(pollMs);
    }
    await ctx.progress({ done: 1, total: 1, note: "finding_leads" });
  };
}
