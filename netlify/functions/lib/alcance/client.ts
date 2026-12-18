// P2 chunk 11 (C1): the Alcance client. One documented module for agents (and the P4 runners) to work the outreach on
// the database. Every function is a thin call into the lib/sql module that already holds its rules (chunks 2–10), so
// there is one copy of each rule. Nothing here reads a key or calls the network itself: AgentMail comes in as a dep.
//
//   const c = alcance((fn) => withTx(fn), { agentmail, baseUrl, ownAddresses, newId, agentId });
//   const plan = await c.planSend("2026-12-01");     // what would go today
//   await c.send(plan, approvalId);                  // only with Lakshmi's send_plan approval for these emails
//
// Say-so: send() and markReady() need an approval made by Lakshmi's master key (approval.create, kind send_plan or
// mark_ready) that is unused, not expired and covers every email. See lib/alcance/approvals.ts.
import { create as createCampaign } from "../sql/campaigns.ts";
import { run as runLeadSearch } from "../sql/leadgen.ts";
import { runRunnerAction } from "../sql/runneractions.ts";
import { readServiceKey } from "../sql/settings.ts";
import { startApifyGoogleMapsRun } from "../apifymaps.ts";
import { addFact, setEmail, update as updateLead } from "../sql/leads.ts";
import { leadFlags } from "../sql/fitflags.ts";
import { draftRows, draftShape, readyPlan } from "../sql/today.ts";
import { CampaignError } from "../sql/campaigns.ts";
import type { Q } from "../sql/leads.ts";
import { useApproval } from "./approvals.ts";
import { runSendAction, type AgentMail, type Runner } from "../sql/send.ts";
import { create as createEmail, update as updateEmail } from "../sql/emails.ts";
import { replyRecord } from "../sql/replies.ts";
import { runFollowupAction, refreshForLeads } from "../sql/followups.ts";
import { runSocialAction } from "../sql/social.ts";
import { addLeads } from "../sql/addlead.ts";
import { searchAll } from "../sql/search.ts";
import { leadRecord } from "../sql/leads.ts";
import { addTest } from "../sql/leadgen.ts";
import { draftVersion } from "./version.ts";
import { sendGate, type Shown } from "./sendgate.ts";

type Row = Record<string, unknown>;
export type ClientDeps = { agentmail: AgentMail | null; baseUrl: string; ownAddresses: string[]; newId: () => string; agentId?: string | null; now?: () => Date };
export type Plan = { day?: string; items: Array<{ email_id: string; campaign_id: string } & Row> } & Row;

const fail = (status: number, message: string, code?: string): never => { throw new CampaignError(status, message, code ? { code } : {}); };
const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

const fit = (l: Row) => ({ fit_flags: leadFlags(l), not_a_fit: { yes: l.excluded === true, reason: (l.excluded_reason as string | null) ?? null, note: (l.excluded_note as string | null) ?? null, kept_by_me: l.not_fit_kept === true } });

export type LeadSearch = { name: string; search_terms: string[]; location: string; max_results: number };
/** Apify's published Maps scraper prices: about $0.007 a place plus $0.00005 to start (same place count as apifymaps.ts). */
function estimateLeadSearch(p: LeadSearch) {
  const name = p.name.trim(), location = p.location.trim(), search_terms = [...new Set(p.search_terms.map((t) => t.trim()).filter(Boolean))];
  if (!name || !location || !search_terms.length || search_terms.length > 10) throw new CampaignError(400, "Give a name, a place and 1 to 10 search words.");
  const places = Math.max(5, Math.min(200, Math.ceil(p.max_results / search_terms.length))) * search_terms.length;
  return { name, location, search_terms, query: `${search_terms.join(", ")} in ${location}`, max_results: p.max_results, places, estimated_cost_usd: (places * 0.007 + 0.00005).toFixed(2) };
}

async function campaignIdOf(q: Q, leadId: string): Promise<string> {
  const [l] = await q`select campaign_id from leads where id = ${leadId} and merged_into is null`;
  if (!l) throw new CampaignError(404, "Lead not found");
  return String(l.campaign_id);
}

export function alcance(run: Runner, deps: ClientDeps) {
  const sendDeps = { agentmail: deps.agentmail, baseUrl: deps.baseUrl, ownAddresses: deps.ownAddresses, newId: deps.newId, createdBy: deps.agentId ?? null };
  const tx = <T>(fn: (q: Q) => Promise<T>) => run(fn);

  return {
    /** Sends counted today (Settings time zone), the daily limit and any send still unknown. */
    today: () => runSendAction(run, "outreach.send.today", {}, sendDeps) as Promise<Row>,

    /** The send plan for `day` (default today): new email 1s first, then due follow-ups, up to the room left. Stopped, not ready, weekends, holidays and blackout dates are left out. */
    planSend: (day?: string, campaignId?: string) => runSendAction(run, "outreach.send.plan", { ...(day ? { day } : {}), ...(campaignId ? { campaign_id: campaignId } : {}) }, sendDeps) as Promise<Plan>,

    /** Sends exactly the plan's emails, only with Lakshmi's send_plan approval covering all of them (used once). */
    async send(plan: Plan, approvalId: unknown): Promise<Row> {
      const items = Array.isArray(plan?.items) ? plan.items : [];
      const ids = items.map((i) => i.email_id);
      if (!ids.length) return fail(400, "The plan has nothing to send", "nothing");
      // Checked against what is stored, not what the plan says: the campaign of each email comes from the database.
      const rows = await tx((q) => q`select id, campaign_id from emails where id = any(${ids})`);
      if (rows.length !== new Set(ids).size) return fail(404, "Some emails in the plan do not exist", "unknown_email");
      await tx((q) => useApproval(q, "send_plan", ids, approvalId, deps.agentId ?? null));
      const byCampaign = new Map<string, string[]>();
      for (const r of rows) byCampaign.set(String(r.campaign_id), [...(byCampaign.get(String(r.campaign_id)) ?? []), String(r.id)]);
      let sent = 0, total = 0;
      const errors: unknown[] = [], not_sent: unknown[] = [];
      for (const [campaign_id, email_ids] of byCampaign) {
        const r = (await runSendAction(run, "outreach.emails.send", { campaign_id, email_ids, limit: email_ids.length }, sendDeps)) as Row;
        sent += Number(r.sent ?? 0); total += Number(r.total ?? 0);
        errors.push(...((r.errors as unknown[]) ?? [])); not_sent.push(...((r.not_sent as unknown[]) ?? []));
      }
      return { sent, total, errors, not_sent, campaigns: byCampaign.size };
    },

    /**
     * Sends these drafts now (the connector's send_emails: the "Allow" box is the approval). The normal send, with the gate
     * (lib/alcance/sendgate.ts) on top. In batches while time allows; what was not tried comes back in `remaining`.
     */
    async sendEmails(asked: Array<{ email_id: string } & Shown>, o: { budgetMs?: number; batch?: number } = {}): Promise<{ sent: string[]; not_sent: Array<{ email_id: string; code: string; reason: string }>; remaining: string[] }> {
      const shown = new Map<string, Shown>();
      for (const a of asked) if (!shown.has(a.email_id)) shown.set(a.email_id, a);
      const order = [...shown.keys()];
      const budget = o.budgetMs ?? 7000, size = Math.max(1, o.batch ?? 5), t0 = Date.now();
      const rows = await tx((q) => q`select id, campaign_id from emails where id = any(${order})`);
      const campaignOf = new Map(rows.map((r) => [String(r.id), String(r.campaign_id)]));
      const sent: string[] = [], not_sent: Array<{ email_id: string; code: string; reason: string }> = [];
      for (const id of order) if (!campaignOf.has(id)) not_sent.push({ email_id: id, code: "not_found", reason: "There is no such draft" });
      const todo = order.filter((id) => campaignOf.has(id));
      const gated = { ...sendDeps, gate: sendGate(shown, { now: deps.now?.() ?? new Date(), ownAddresses: deps.ownAddresses }) };
      let i = 0, stopped = false;
      while (i < todo.length && !stopped) {
        if (i > 0 && Date.now() - t0 >= budget) break;
        const part = todo.slice(i, i + size);
        i += part.length;
        for (const campaign_id of new Set(part.map((id) => campaignOf.get(id)!))) {
          const ids = part.filter((id) => campaignOf.get(id) === campaign_id);
          const why = new Map<string, { code: string; reason: string }>();
          try {
            const r = (await runSendAction(run, "outreach.emails.send", { campaign_id, email_ids: ids, limit: ids.length }, gated)) as Row;
            for (const x of (r.not_sent as Array<{ email_id: string; code: string; reason: string }>) ?? []) why.set(x.email_id, { code: x.code, reason: x.reason });
            for (const x of (r.errors as Array<{ email_id: string; error: string }>) ?? []) why.set(x.email_id, { code: "send_failed", reason: x.error });
          } catch (e) {
            // A refusal of the whole group (archived, no postal address, no inbox) or a failure part-way: say so, and stop after this batch.
            const err = e as Error & { code?: string };
            for (const id of ids) why.set(id, { code: err.code ?? "send_failed", reason: err.message.slice(0, 300) });
            stopped = !(e instanceof CampaignError);
          }
          // What went out is what the database says, whatever happened above.
          const went = new Set((await tx((q) => q`select id from emails where id = any(${ids}) and status not in ('drafted', 'failed', 'sending') and sent_at is not null`)).map((r) => String(r.id)));
          for (const id of ids) {
            const w = why.get(id);
            if (w && !(went.has(id) && w.code === "send_failed")) not_sent.push({ email_id: id, ...w });
            else if (went.has(id)) sent.push(id);
            else not_sent.push({ email_id: id, code: "send_failed", reason: "It did not go out" });
          }
        }
      }
      const at = (id: string) => order.indexOf(id);
      return { sent: sent.sort((a, b) => at(a) - at(b)), not_sent: not_sent.sort((a, b) => at(a.email_id) - at(b.email_id)), remaining: todo.slice(i) };
    },

    /** Makes drafts Ready one at a time (the connector's mark_ready), so one that can't be does not hold the others back. Warnings count as seen; Blocked stays Blocked. */
    async markReadyEach(asked: Array<{ email_id: string; version: string }>): Promise<{ ready: string[]; not_ready: Array<{ email_id: string; code: string; reason: string }> }> {
      const ready: string[] = [], not_ready: Array<{ email_id: string; code: string; reason: string }> = [];
      for (const a of asked) {
        const no = await tx(async (q): Promise<{ code: string; reason: string } | null> => {
          const [e] = await q`select * from emails where id = ${a.email_id} and not is_duplicate for update`;
          if (!e) return { code: "not_found", reason: "There is no such draft" };
          if (e.status !== "drafted") return { code: "not_draft", reason: `Not an unsent draft any more (${String(e.status)})` };
          if (draftVersion(e) !== a.version) return { code: "changed", reason: "The draft was edited after it was shown: read it again" };
          try { await updateEmail(q, { campaign_id: e.campaign_id, email_id: e.id, review_status: "ready", acknowledge: true }); }
          catch (x) {
            if (!(x instanceof CampaignError)) throw x;
            return { code: "blocked", reason: x.message.slice(0, 300) }; // returned, not thrown: the "Blocked" mark it saved is kept
          }
          return null;
        });
        if (no) not_ready.push({ email_id: a.email_id, ...no }); else ready.push(a.email_id);
      }
      return { ready, not_ready };
    },

    /** Replies from people received after `since` (ISO time), newest first. */
    repliesSince: (since: string, limit = 100) => tx(async (q) => {
      if (Number.isNaN(Date.parse(since))) fail(400, "since must be a date and time");
      const rows = await q`select * from replies where received_at > ${since}::timestamptz and kind = 'person' order by received_at desc, id limit ${Math.min(Math.max(limit, 1), 500)}`;
      return rows.map((r) => replyRecord(r));
    }),

    /** Emails that went out (newest first), by campaign and time. */
    sentList: (f: { campaign_id?: string; since?: string; until?: string; limit?: number } = {}) => tx(async (q) => {
      const rows = await q`select id, campaign_id, lead_id, to_email, subject, step, status, sent_at from emails
                           where sent_at is not null and status not in ('drafted', 'sending')
                             and (${f.campaign_id ?? null}::text is null or campaign_id = ${f.campaign_id ?? null}::text)
                             and (${f.since ?? null}::timestamptz is null or sent_at >= ${f.since ?? null}::timestamptz)
                             and (${f.until ?? null}::timestamptz is null or sent_at < ${f.until ?? null}::timestamptz)
                           order by sent_at desc, id limit ${Math.min(Math.max(f.limit ?? 200, 1), 1000)}`;
      return rows.map((r) => ({ ...r, sent_at: iso(r.sent_at) }));
    }),

    /** Follow-ups due or late on one channel (email, facebook, instagram, linkedin). */
    dueFollowUps: (channel: string) => tx(async (q) => {
      const r = (await runFollowupAction(q, "followups.list", {}, { now: deps.now })) as { rows: Row[] };
      return r.rows.filter((x) => x.channel === channel && x.bucket !== "stopped" && x.bucket !== "waiting");
    }),

    /** Records a social message she sent by hand (date and text), as Settings → hand-sent does. */
    recordSocialSent: (p: { campaign_id: string; lead_id: string; channel: string; text?: string; sent_at?: string; part?: string }) =>
      tx((q) => runSocialAction(q, "outreach.social.record_hand", { campaign_id: p.campaign_id, lead_id: p.lead_id, channel: p.channel, text: p.text, sent_on: p.sent_at, ...(p.part ? { part: p.part } : {}) }, { newId: deps.newId, now: deps.now })),

    /** Marks a lead as having replied by hand (stops it); `undo` puts the old stop back. */
    recordReply: (leadId: string, o: { undo?: boolean } = {}) => tx((q) => runFollowupAction(q, "followups.replied", { lead_id: leadId, ...(o.undo ? { undo: true } : {}) }, { now: deps.now })),

    /** A hand-written draft (one per lead and step) of the four-email sequence. Never calls an AI. Follow-ups are planned from
     *  email 1 only for the four-step sequence, so every connector draft belongs to it (batch 13 Dec, item 10). */
    createDraft: (p: Row) => tx(async (q) => {
      if (typeof p.sequence_position === "number" && p.sequence_position > 4) fail(400, "The sequence has four emails: step must be 1, 2, 3 or 4.", "bad_step");
      return createEmail(q, { ...p, framework: "four-step", sequence_total: 4 }, { newId: deps.newId, isAgent: true, createdBy: deps.agentId ?? null, keepCampaignDefaults: true });
    }),

    /** Marks drafts ready, only with Lakshmi's mark_ready approval covering all of them (used once). A Blocked draft stays Blocked. */
    markReady: (ids: string[], approvalId: unknown) => tx(async (q) => {
      const rows = await q`select id, campaign_id from emails where id = any(${ids})`;
      if (!ids.length || rows.length !== new Set(ids).size) fail(404, "Some of these emails do not exist", "unknown_email");
      await useApproval(q, "mark_ready", ids, approvalId, deps.agentId ?? null);
      for (const r of rows) await updateEmail(q, { campaign_id: r.campaign_id, email_id: r.id, review_status: "ready" });
      return { ready: rows.map((r) => String(r.id)) };
    }),

    /** Adds one lead (duplicate check across campaigns). */
    addLead: (campaignId: string, lead: Row) => tx((q) => addLeads(q, { campaign_id: campaignId, format: "single", lead }, { newId: deps.newId })),

    /** A test lead (your own address): may be emailed again and stays out of reports. */
    addTestLead: (campaignId: string, lead: Row) => tx((q) => addTest(q, { campaign_id: campaignId, name: lead.name, email: lead.email, notes: lead.notes }, { newId: deps.newId, createdBy: deps.agentId ?? null })),

    /** The text of unsent email drafts (and social messages not yet sent) of one lead or one campaign, a page at a time. */
    getDrafts: (p: { lead_id?: string; campaign_id?: string; limit: number; offset: number }) => tx(async (q) => {
      const lead = p.lead_id ?? null, camp = p.campaign_id ?? null;
      const rows = await q`select e.id, e.campaign_id, e.lead_id, e.step, e.to_email, e.subject, e.body_text, e.sender_name, e.review_status, e.review_reasons, l.name
        from emails e join leads l on l.id = e.lead_id
        where (${lead}::text is null or e.lead_id = ${lead}) and (${camp}::text is null or e.campaign_id = ${camp}) and e.status = 'drafted' and not e.is_duplicate and l.merged_into is null
        order by e.campaign_id, e.lead_id, e.step, e.id limit ${p.limit + 1} offset ${p.offset}`;
      const social = await q`select s.record_id, s.campaign_id, s.lead_id, s.channel, s.step_key, s.body, s.status, s.review_status, s.review_reasons
        from social_messages s join leads l on l.id = s.lead_id
        where (${lead}::text is null or s.lead_id = ${lead}) and (${camp}::text is null or s.campaign_id = ${camp}) and s.status = 'drafted' and not s.is_duplicate and l.merged_into is null
        order by s.campaign_id, s.lead_id, s.channel, s.step limit ${p.limit + 1} offset ${p.offset}`;
      return {
        drafts: rows.slice(0, p.limit).map((r) => ({ email_id: String(r.id), campaign_id: r.campaign_id, lead_id: r.lead_id, step: r.step, to_email: r.to_email, subject: r.subject, body_text: r.body_text,
          review_status: r.review_status, review_reasons: r.review_reasons ?? [], version: draftVersion(r), untrusted_text: { business: r.name ?? null } })),
        social: social.slice(0, p.limit).map((r) => ({ message_id: r.record_id, campaign_id: r.campaign_id, lead_id: r.lead_id, channel: r.channel, part: r.step_key, text: r.body, state: r.status,
          review_status: r.review_status, review_reasons: r.review_reasons ?? [] })),
        more: rows.length > p.limit || social.length > p.limit,
      };
    }),

    /** A social message written by Claude for Lakshmi to send by hand: code-checked, always "Check this". */
    saveSocialDraft: (p: { campaign_id: string; lead_id: string; channel: string; parts: Row }) =>
      tx((q) => runSocialAction(q, "outreach.social.create", p, { newId: deps.newId, now: deps.now, agent: true })),

    /** Today's "Ready to send" or "Due, not marked ready", the same rows in the same order, with the full text and a version. */
    duePage: (kind: "ready" | "not_ready", limit: number, offset: number) => tx(async (q) => {
      const [z] = await q`select (now() at time zone settings_time_zone())::date::text as d`;
      let list: Row[], total: number;
      if (kind === "ready") {
        const { ready } = await readyPlan(q, z.d as string, deps.ownAddresses);
        list = ready.slice(offset, offset + limit); total = ready.length;
      } else {
        const rows = (await draftRows(q, z.d as string, limit, offset)).filter((r) => r.grp === "not_ready");
        // A page past the end has no row to carry the total.
        total = Number(rows[0]?.total ?? (await draftRows(q, z.d as string, 1, 0)).find((r) => r.grp === "not_ready")?.total ?? 0);
        list = rows.map(draftShape);
      }
      const full = list.length ? await q`select id, step, to_email, subject, body_text, sender_name, review_status, review_reasons from emails where id = any(${list.map((r) => String(r.email_id))})` : [];
      const by = new Map(full.map((e) => [String(e.id), e]));
      return {
        emails: list.map((r) => {
          const e = by.get(String(r.email_id)) as Row;
          return { email_id: String(r.email_id), campaign_id: r.campaign_id, lead_id: r.lead_id, step: r.step, to_email: e.to_email, subject: e.subject, body_text: e.body_text,
            warnings: e.review_reasons ?? [], version: draftVersion(e), ...(r.reason ? { reason: r.reason } : {}), untrusted_text: { business: r.business ?? null, campaign_name: r.campaign_name ?? null } };
        }),
        total, more: offset + list.length < total,
      };
    }),

    /** What was sent to one lead and what came back, newest first. Never a draft. */
    leadHistory: (leadId: string) => tx(async (q) => {
      const [l] = await q`select id from leads where id = ${leadId} and merged_into is null`;
      if (!l) fail(404, "Lead not found");
      const emails = await q`select step, subject, body_text, sent_at from emails where lead_id = ${leadId} and not is_duplicate and sent_at is not null and status not in ('drafted', 'sending')`;
      const social = await q`select channel, body as text, sent_at from social_messages where lead_id = ${leadId} and not is_duplicate and status = 'sent'
        union all select t.channel, t.body as text, t.sent_at from touches t where t.lead_id = ${leadId} and t.channel in ('facebook', 'instagram', 'linkedin')
          and not exists (select 1 from social_messages m where m.touch_id = t.id)`;
      const replies = await q`select subject, body_text, received_at from replies where lead_id = ${leadId} and kind = 'person'`;
      const all = [
        ...emails.map((e) => ({ kind: "email", at: iso(e.sent_at), step: e.step, subject: e.subject, body_text: e.body_text })),
        ...social.map((s) => ({ kind: "social", at: iso(s.sent_at), channel: s.channel, text: s.text })),
        ...replies.map((r) => ({ kind: "reply", at: iso(r.received_at), untrusted_text: { subject: r.subject ?? null, body: typeof r.body_text === "string" ? r.body_text.slice(0, 4000) : null } })),
      ];
      return { history: all.sort((a, b) => String(b.at).localeCompare(String(a.at))) };
    }),

    /** Fit flags and "Not a fit" for some leads (the connector's lists). */
    fitOf: (leadIds: string[]) => tx(async (q) => {
      const rows = leadIds.length ? await q`select * from leads where id = any(${leadIds})` : [];
      return Object.fromEntries(rows.map((r) => [String(r.id), fit(leadRecord(r))]));
    }),

    /** The app's own "set email" for one lead: unsent drafts move to the new address. */
    setLeadEmail: (leadId: string, email: string) => tx(async (q) => setEmail(q, { campaign_id: await campaignIdOf(q, leadId), lead_id: leadId, email })),

    /** The app's "Save link" (facebook, instagram or linkedin): only that one field is passed on. */
    saveLeadLink: (leadId: string, channel: string, url: string) => tx(async (q) => { await updateLead(q, { campaign_id: await campaignIdOf(q, leadId), lead_id: leadId, [channel]: url }); return { lead_id: leadId, channel }; }),

    /** A fact about the lead with the page it came from (typed-by-hand kind, so it can be removed in the app). */
    addLeadFact: (leadId: string, fact: string, sourceUrl: string) => tx(async (q) => {
      if (!/^https?:\/\/[^\s/]+\.[^\s/]+\S*$/i.test(sourceUrl)) fail(400, "source_url must be the web page the fact came from (http or https)");
      return addFact(q, { lead_id: leadId, fact: `${fact.trim()} (from ${sourceUrl})`, source: "manual" });
    }),

    /** Edits an unsent social message or step through the app's own action. */
    editSocialDraft: (leadId: string, channel: string, parts: Row) => tx(async (q) => {
      const rows = await q`select step_key, status, sent_at from social_messages where lead_id = ${leadId} and channel = ${channel} and not is_duplicate`;
      if (!rows.length) fail(404, "There is no message to edit on this channel", "not_found");
      if (rows.every((r) => r.status === "sent" || r.sent_at)) fail(409, "This message was already sent: it can't be changed.", "already_sent");
      return runSocialAction(q, "outreach.social.update", { campaign_id: await campaignIdOf(q, leadId), lead_id: leadId, channel, parts }, { newId: deps.newId, now: deps.now, agent: true });
    }),

    /** Removes the unsent social message(s) of one lead and channel; says how many. */
    deleteSocialDraft: (leadId: string, channel: string) => tx(async (q) => {
      const count = async () => (await q`select count(*)::int as n from social_messages where lead_id = ${leadId} and channel = ${channel}`)[0].n as number;
      const unsent = (await q`select count(*)::int as n from social_messages where lead_id = ${leadId} and channel = ${channel} and sent_at is null and status <> 'sent'`)[0].n as number;
      if (!unsent) (await count()) ? fail(409, "That message was already sent: it stays in the history.", "already_sent") : fail(404, "Nothing to delete on this channel", "nothing_to_delete");
      const before = await count();
      await runSocialAction(q, "outreach.social.delete", { campaign_id: await campaignIdOf(q, leadId), lead_id: leadId, channel }, { newId: deps.newId, now: deps.now });
      return { removed: before - (await count()) };
    }),

    /** What a lead search would cost. Reads nothing and spends nothing. */
    estimateLeadSearch,

    /** The app's own three steps (create, start the Apify search, queue the import), only with the estimate that was shown. */
    startCampaign: (p: LeadSearch & { estimated_cost_usd: string }) => tx(async (q) => {
      const e = estimateLeadSearch(p);
      if (p.estimated_cost_usd !== e.estimated_cost_usd) fail(400, `The estimate for this search is $${e.estimated_cost_usd}, not $${p.estimated_cost_usd}. Nothing was started.`, "wrong_estimate");
      if (!(await readServiceKey(q, "apify"))) fail(400, "Apify is not set up (Settings). Nothing was started.", "apify_not_set_up");
      const [same] = await q`select id from campaigns where lower(name) = lower(${e.name}) and niche = ${e.query} limit 1`;
      if (same) fail(409, "A campaign with this name and search already exists. Nothing was started.", "duplicate_campaign");
      const ctx = { newId: deps.newId, createdBy: deps.agentId ?? null };
      const made = await createCampaign(q, { name: e.name, query: e.query, structured_query: { searchTerms: e.search_terms, location: e.location, maxResults: e.max_results } }, ctx);
      // A search that cannot start throws, so the transaction is rolled back: no campaign is left behind.
      await runLeadSearch(q, { id: made.id }, { apifyKey: () => readServiceKey(q, "apify"), startRun: startApifyGoogleMapsRun }, ctx);
      await runRunnerAction(q, "outreach.runner.enqueue", { kind: "lead_import", payload: { campaign_id: String(made.id) } });
      return { campaign_id: String(made.id), places: e.places, estimated_cost_usd: e.estimated_cost_usd };
    }),

    /** A campaign's leads, a page at a time, each with its stop state, fit flags and where each email step stands. */
    listCampaignLeads: (campaignId: string, limit: number, offset: number) => tx(async (q) => {
      const [c] = await q`select id from campaigns where id = ${campaignId}`;
      if (!c) fail(404, "campaign not found");
      const rows = await q`select * from leads where campaign_id = ${campaignId} and merged_into is null order by created_at, id limit ${limit + 1} offset ${offset}`;
      const page = rows.slice(0, limit);
      const emails = page.length ? await q`select lead_id, step, status, review_status from emails where lead_id = any(${page.map((l) => String(l.id))}) and not is_duplicate order by step, created_at` : [];
      return {
        leads: page.map((r) => {
          const l = leadRecord(r);
          return { lead_id: String(l.id), email: l.email ?? null, stop_state: l.stop_state ?? null, do_not_contact: l.do_not_contact === true, is_test: l.is_test === true, ...fit(l),
            drafts: Object.fromEntries(emails.filter((e) => e.lead_id === l.id).map((e) => [String(e.step), e.status === "drafted" ? e.review_status : e.status])), untrusted_text: { name: l.name ?? null } };
        }),
        more: rows.length > limit,
      };
    }),

    /** Adds leads from CSV text or pasted lines (duplicate check across campaigns). */
    importLeads: (campaignId: string, src: { csv?: string; text?: string }) =>
      tx((q) => addLeads(q, src.csv !== undefined ? { campaign_id: campaignId, format: "csv", text: src.csv } : { campaign_id: campaignId, format: "paste", text: src.text ?? "" }, { newId: deps.newId })),

    /** One lead (not merged away) and its emails (P2b: the connector's get_lead). */
    getLead: (leadId: string) => tx(async (q) => {
      const [l] = await q`select * from leads where id = ${leadId} and merged_into is null`;
      if (!l) fail(404, "Lead not found");
      const emails = await q`select id, step, status, review_status, review_reasons, subject, sent_at, written_by from emails where lead_id = ${leadId} and not is_duplicate order by step, created_at`;
      return { lead: leadRecord(l), emails: emails.map((e) => ({ ...e, sent_at: iso(e.sent_at) })) };
    }),

    /** Searches campaigns and leads (name, owner, email, phone, website, town). */
    searchLeads: (text: string, limit = 10) => tx((q) => searchAll(q, { q: text, limit })),

    /** Stops a lead for good: do-not-contact with the reason. Its open social steps are skipped (F30) and its follow-ups stop. */
    stopLead: (leadId: string, reason: string, channel?: string) => tx(async (q) => {
      const why = String(reason ?? "").trim();
      if (!why) fail(400, "A reason is needed to stop a lead");
      const [l] = await q`update leads set do_not_contact = true, status = 'do_not_contact', do_not_contact_at = coalesce(do_not_contact_at, now()), do_not_contact_reason = ${why.slice(0, 300)},
                                 stop_state = 'do_not_contact', stop_reason = ${why.slice(0, 300)}, stopped_at = coalesce(stopped_at, now()), updated_at = now()
                          where id = ${leadId} and merged_into is null returning id`;
      if (!l) fail(404, "Lead not found");
      if (channel) await q`update leads set data = data || ${q.json({ stop_channel: channel } as never)} where id = ${leadId}`;
      await refreshForLeads(q, { leadIds: [leadId] });
      return { stopped: true, lead_id: leadId, reason: why };
    }),

    /** Moves a lead to social messages: its unsent email drafts become Blocked (never sent), social steps stay open. */
    switchToSocial: (leadId: string) => tx(async (q) => {
      const [l] = await q`update leads set data = data || '{"channel": "social"}'::jsonb, updated_at = now() where id = ${leadId} and merged_into is null returning id`;
      if (!l) fail(404, "Lead not found");
      const blocked = await q`update emails set review_status = 'blocked', review_reasons = ${q.json(["Switched to social messages: no more emails to this lead"] as never)},
                                                reviewed_by = 'alcance client', reviewed_at = now(), updated_at = now()
                              where lead_id = ${leadId} and status = 'drafted' returning id`;
      await refreshForLeads(q, { leadIds: [leadId] });
      return { lead_id: leadId, blocked: blocked.map((r) => String(r.id)).sort() };
    }),

    /** The last 7 days (to now): sends, deliveries, bounces, replies from people, opt-outs, clicks, form posts, follow-ups due. */
    weeklyReport: () => tx(async (q) => {
      const to = deps.now?.() ?? new Date();
      const from = new Date(to.getTime() - 7 * 86_400_000);
      const [r] = await q`select
          (select count(*)::int from emails where sent_at >= ${from} and sent_at < ${to}) as sent,
          (select count(*)::int from emails where delivered_at >= ${from} and delivered_at < ${to}) as delivered,
          (select count(*)::int from emails where bounced_at >= ${from} and bounced_at < ${to}) as bounced,
          (select count(*)::int from replies where received_at >= ${from} and received_at < ${to} and kind = 'person') as replies,
          (select count(*)::int from replies where received_at >= ${from} and received_at < ${to} and opt_out) as opt_outs,
          (select count(*)::int from clicks where clicked_at >= ${from} and clicked_at < ${to}) as clicks,
          (select count(*)::int from form_submissions where received_at >= ${from} and received_at < ${to} and not spam) as form_posts,
          (select count(*)::int from follow_ups where stopped_reason is null and due_date <= (${to}::timestamptz at time zone settings_time_zone())::date) as follow_ups_due`;
      return { from: from.toISOString(), to: to.toISOString(), ...r };
    }),

    /** Is everything working: the database answers, the last migration, unsent outbox rows, emails stuck in "sending", the last webhook event and the last send. */
    health: () => tx(async (q) => {
      const [r] = await q`select
          (select name from schema_migrations order by name desc limit 1) as last_migration,
          (select count(*)::int from outbox where sent_at is null) as outbox_unsent,
          (select count(*)::int from emails where status = 'sending' and updated_at < now() - interval '10 minutes') as stuck_sending,
          (select max(received_at) from webhook_events) as last_webhook_event_at,
          (select max(sent_at) from emails) as last_send_at`;
      return { database: "ok", last_migration: r.last_migration, outbox_unsent: r.outbox_unsent, stuck_sending: r.stuck_sending, last_webhook_event_at: iso(r.last_webhook_event_at), last_send_at: iso(r.last_send_at) };
    }),

    /** P4: website checks move to the runners. */
    checkWebsite: async (_leadId: string): Promise<never> => fail(501, "Website checks move to the P4 runners.", "moves_to_p4"),
    /** P6: the CRM handoff. Until then, CRM events wait in the outbox. */
    sendToCrm: async (_leadId: string): Promise<never> => fail(501, "The CRM handoff comes in P6; events wait in the outbox until then.", "moves_to_p6"),
  };
}
export type AlcanceClient = ReturnType<typeof alcance>;
