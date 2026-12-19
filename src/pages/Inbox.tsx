import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Inbox as InboxIcon, RefreshCw, AlertCircle, Trash2 } from "lucide-react";
import { Button, Select, SearchBox, StatusChip, PageHeader, makeLatest, type Status } from "@/components/ui";
import ReplyStatus from "@/components/tracker/ReplyStatus";
import ReplyComposer from "@/components/inbox/ReplyComposer";
import LinkToLead from "@/components/inbox/LinkToLead";
import { call } from "@/lib/api";
import { useLive } from "@/lib/useLive";
import { timeAgo } from "@/lib/utils";
import { DATE_OPTIONS, DEFAULT_FILTERS, STATUS_TABS, statusLabel, toRequest, type InboxAnswer, type InboxFilters, type InboxItem } from "@/lib/inbox";

// Inbox: replies to your outreach. Sorting a reply (Interested, Not now, Do not contact) and replying are separate; nothing is sent without a confirm.

const FLAG_TEXT = { unauthenticated: "Unauthenticated", spam: "Spam", blocked: "Blocked" } as const;
const FLAG_TIP = {
  unauthenticated: "The sender's domain has no email authentication. Usually a real person; check before acting.",
  spam: "AgentMail's filter marked this as spam. Often a real reply; check before acting.",
  blocked: "AgentMail blocked this sender. Check before acting.",
} as const;
const TONE: Record<InboxItem["lead_status"], Status> = { not_sorted: "attention", interested: "ready", not_now: "info", do_not_contact: "blocked" };

// Kept while you move between pages.
const KEY = "inbox-filters";
const kept: { filters: InboxFilters; system: boolean } = (() => {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (s) return { filters: { ...DEFAULT_FILTERS, ...s.filters }, system: s.system === true };
  } catch { /* no saved state */ }
  return { filters: { ...DEFAULT_FILTERS }, system: false };
})();
const persist = () => { try { sessionStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* fine without it */ } };

function Tags({ r }: { r: InboxItem }) {
  return (
    <>
      {r.flag && <span title={FLAG_TIP[r.flag]} className="tag tag-flag shrink-0">{FLAG_TEXT[r.flag]}</span>}
      {r.matched_by && <span title={r.matched_by === "address" ? "No earlier thread: matched because exactly one lead has this address." : "You linked this reply to the lead."} className="tag tag-info shrink-0">{r.matched_by === "address" ? "Matched by address" : "Linked by you"}</span>}
      {r.is_test && <span title="Sent from one of your own addresses. Not counted as a campaign reply." className="tag tag-neutral shrink-0">Test</span>}
    </>
  );
}

export default function Inbox() {
  const [filters, setFiltersS] = useState<InboxFilters>(kept.filters);
  const [system, setSystemS] = useState(kept.system);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [shownErr, setErr] = useState<string | null>(null);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setFilters = (f: InboxFilters) => { kept.filters = f; persist(); setFiltersS(f); };
  const setSystem = (v: boolean) => { kept.system = v; persist(); setSystemS(v); };

  const live = useLive<InboxAnswer>(`inbox:${JSON.stringify([filters, system])}`, () => call<InboxAnswer>("outreach.inbox.list", toRequest(filters, { system })));
  const data = live.data ?? null;
  const load = live.reload;
  const err = shownErr ?? live.error;
  const campaigns = useLive<Array<{ id: string; name: string }>>("inbox-campaigns", async () => { const l = await call<Array<{ id: string; name: string }>>("outreach.campaign.list"); return Array.isArray(l) ? l : []; }).data ?? [];

  async function syncMissed() {
    setBusy(true); setErr(null); setSyncMsg(null);
    try {
      const r = await call<{ added: number; flagged: number; scanned: number; more: number }>("outreach.replies.sync", { days: 14 });
      setSyncMsg(`${r.added} new repl${r.added === 1 ? "y" : "ies"} added (${r.flagged} flagged). Checked ${r.scanned} messages from the last 14 days.${r.more ? ` ${r.more} more are waiting: press the button again.` : ""}`);
      await load();
    } catch (e) { setErr(e instanceof Error ? e.message : "Check failed"); } finally { setBusy(false); }
  }

  async function deleteReply(id: string) {
    if (!confirm("Delete this reply from the Inbox? If it asked us to stop, the lead stays marked do-not-contact.")) return;
    setBusy(true); setErr(null);
    try { await call("outreach.replies.delete", { id }); setSelectedId(null); await load(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Delete failed"); } finally { setBusy(false); }
  }

  const items = data?.items ?? [];
  const selected = items.find((r) => r.id === selectedId) ?? items[0] ?? null;
  const counts = data?.counts;
  const tabCount = (v: string) => (counts ? (v === "not_sorted" ? counts.waiting : counts[v as keyof typeof counts]) : null);
  const filtered = filters.status !== "all" || !!filters.campaign_id || filters.days !== 0 || filters.search.trim() !== "";
  const empty = !!data && items.length === 0 && !filtered && !system;

  return (
    <>
      <PageHeader
        title="Inbox"
        subtitle="Replies to your outreach campaigns. Sort each one, and reply when it is worth it."
        right={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="primary" loading={busy} onClick={() => void syncMissed()} title="Reads the last 14 days from AgentMail (read-only) and adds any reply Alcance does not have yet">Check AgentMail for missed replies</Button>
            <Button onClick={() => void load()}><RefreshCw size={14} aria-hidden /> Refresh</Button>
          </div>
        }
      />
      {syncMsg && <p className="mb-3 text-sm text-fg2">{syncMsg}</p>}
      {err && <div className="mb-4 flex items-center gap-3 rounded-lg border border-bad/40 bg-bad/10 p-3 text-sm text-bad" role="alert"><AlertCircle size={18} aria-hidden /><span>{err}</span></div>}

      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Reply status">
        {STATUS_TABS.map((t) => {
          const n = tabCount(t.value);
          return <Button key={t.value} variant={filters.status === t.value ? "primary" : "secondary"} className="!h-9 !px-3" aria-pressed={filters.status === t.value} onClick={() => setFilters({ ...filters, status: t.value })}>{t.label}{n !== null && <span className="font-mono text-label opacity-80">{n}</span>}</Button>;
        })}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select aria-label="Campaign" value={filters.campaign_id} onChange={(e) => setFilters({ ...filters, campaign_id: e.target.value })} className="!w-56 max-w-full"
          options={[{ value: "", label: "All campaigns" }, ...campaigns.map((c) => ({ value: c.id, label: c.name }))]} />
        <Select aria-label="Date" value={String(filters.days)} onChange={(e) => setFilters({ ...filters, days: Number(e.target.value) as InboxFilters["days"] })} className="!w-40"
          options={DATE_OPTIONS.map((d) => ({ value: String(d.value), label: d.label }))} />
        <div className="min-w-[14rem] flex-1 sm:max-w-sm"><SearchBox value={filters.search} onSearch={(q) => setFilters({ ...filters, search: q })} placeholder="Search business, sender or reply text" aria-label="Search replies" /></div>
        <label className="flex cursor-pointer items-center gap-2 whitespace-nowrap text-sm font-semibold text-fg2" title="Our own health checks and delivery failure reports">
          <input type="checkbox" checked={system} onChange={(e) => setSystem(e.target.checked)} /> System and test messages
        </label>
      </div>

      {!data && !err && <p className="py-10 text-center text-sm text-muted">Loading...</p>}

      {empty && (
        <div className="rounded-lg border border-line bg-card px-6 py-14 text-center">
          <InboxIcon size={28} className="mx-auto mb-4 text-primary" aria-hidden />
          <h3 className="mb-2 text-xl font-semibold text-fg">No replies yet.</h3>
          <p className="mx-auto max-w-md text-sm text-fg2">Once you send a campaign and a prospect replies, it will show up here within seconds. The fastest way to see it working: add a test lead with your own email, send a campaign, reply to yourself.</p>
        </div>
      )}

      {data && !empty && items.length === 0 && (
        <div className="rounded-lg border border-line bg-card px-6 py-10 text-center">
          <p className="mb-3 text-sm text-fg2">{filtered ? "No replies match these filters." : "No system or test messages."}</p>
          <Button onClick={() => { setFilters({ ...DEFAULT_FILTERS }); setSystem(false); }}>Clear filters</Button>
        </div>
      )}

      {items.length > 0 && (
        <div className="grid grid-cols-1 items-start gap-4 min-[1100px]:grid-cols-[380px_minmax(0,1fr)]">
          <div className="max-h-[70vh] min-w-0 overflow-y-auto rounded-lg border border-line bg-card" role="list" aria-label="Replies">
            {items.map((r) => (
              <button key={r.id} role="listitem" onClick={() => setSelectedId(r.id)} aria-current={selected?.id === r.id}
                className={`block w-full min-w-0 border-b border-line px-4 py-3 text-left transition hover:bg-inset ${selected?.id === r.id ? "bg-inset" : ""}`}>
                <div className="mb-0.5 flex items-center gap-2">
                  {r.waiting && <span className="h-2 w-2 shrink-0 rounded-full bg-primary" title="Waiting for you" aria-label="Waiting" />}
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">{r.business || r.from || "Unknown"}</span>
                  <span className="shrink-0 font-mono text-label text-muted">{timeAgo(r.received_at)}</span>
                </div>
                {r.business && <div className="truncate text-label text-fg2">{r.from}</div>}
                <div className="truncate text-xs text-fg2">{r.subject ?? "(no subject)"}</div>
                <div className="mb-1.5 line-clamp-2 break-words text-xs text-muted">{r.text ?? ""}</div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusChip status={TONE[r.lead_status]}>{statusLabel(r.lead_status)}</StatusChip>
                  <Tags r={r} />
                </div>
              </button>
            ))}
          </div>

          {selected && (
            <article key={selected.id} className="min-w-0 space-y-4 rounded-lg border border-line bg-card p-4 sm:p-5">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="break-words text-lg font-semibold text-fg">{selected.business || selected.from || "Unknown"}</h2>
                  {selected.business && <div className="break-all text-sm text-fg2">{selected.from}</div>}
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="font-mono text-label text-muted">{new Date(selected.received_at).toLocaleString()}</span>
                    <Tags r={selected} />
                  </div>
                  {selected.flag && <p className="mt-1 text-label text-warn">{FLAG_TIP[selected.flag]}</p>}
                  {selected.opt_out && <p className="mt-1 text-label text-bad">This reply asked us to stop. The lead is marked do-not-contact and will not be emailed again.</p>}
                </div>
                {selected.kind === "form"
                  ? <Link to={`/leads?lead=${encodeURIComponent(selected.lead_id ?? "")}`} className="text-sm font-semibold text-primary hover:underline">Open lead</Link>
                  : <Button variant="danger" className="!h-9 !px-3" disabled={busy} onClick={() => void deleteReply(selected.id)}><Trash2 size={14} aria-hidden /> Delete</Button>}
              </div>
              <h3 className="break-words text-base font-semibold text-fg">{selected.subject ?? "(no subject)"}</h3>
              {/* Plain text only: an inbound email's own HTML is never rendered. */}
              <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-fg2">{selected.text || "(no text)"}</pre>
              {selected.campaign_id && <p className="text-label text-muted">From campaign <Link to={`/outreach/${selected.campaign_id}`} className="text-primary hover:underline">{selected.campaign_name ?? "view campaign"}</Link></p>}
              {selected.lead_id
                ? <ReplyStatus leadId={selected.lead_id} status={selected.lead_status === "not_sorted" ? null : selected.lead_status} checkBackOn={selected.check_back_on} onChanged={() => void load()} />
                : <LinkToLead key={selected.id} replyId={selected.id} onLinked={load} />}
              {selected.kind !== "form" && <ReplyComposer item={selected} onSent={load} />}
            </article>
          )}
        </div>
      )}
    </>
  );
}
