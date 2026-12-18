import { socialWarning } from "../lib/socialWarning";
import { useEffect, useRef, useState } from "react";
import { KIND_CLASS } from "@/lib/buttonKinds";
import { channelNext } from "@/lib/leadChips";
import JobStrip from "@/components/JobStrip";
import { jobText, queueJob, watchJob, type Job } from "@/lib/runnerJobs";
import { call, callBackground } from "@/lib/api";
import { Button, PopUp, StatusChip, type Status } from "@/components/ui";
import { FIELD, FIELD_LABEL } from "@/components/ui/field";
import { shortDate, type LeadInfo } from "@/lib/leadInfo";
import type { Touch, TouchSummary } from "@/lib/prospects";

type Part = { key: string; label: string; text: string; sent_at?: string | null; touch_id?: string | null; review_status?: "ready" | "check" | "blocked" | null; review_reasons?: string[] };
export type SocialRow = {
  id: string;
  campaign_id: string;
  lead_id: string;
  channel: "facebook" | "instagram" | "linkedin";
  url: string;
  parts: Part[];
  status: "drafted" | "sent";
  review_status: "ready" | "check" | "blocked" | null;
  review_reasons: string[];
  sent_at?: string | null;
  type?: "first" | "follow_up_email" | "follow_up_channel" | "sequence";
};
type TouchState = { touches: Touch[]; summary: TouchSummary; touch_id?: string; emails_running?: boolean; paused_until?: string };

type LeadRef = LeadInfo & { id: string; campaign_id?: string | null; email?: string | null };

const LABEL: Record<string, string> = { email: "Email", facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn" };
const STATUS_TEXT: Record<string, string> = { ready: "Ready", check: "Check this", blocked: "Blocked" };
const STATUS_CLASS: Record<string, string> = { ready: "tag tag-ok", check: "tag tag-warn", blocked: "tag tag-bad" };
const STATUS_TONE: Record<string, Status> = { ready: "ready", check: "attention", blocked: "blocked" };
const COMPOSE_KEY: Record<SocialRow["channel"], string> = { facebook: "message", instagram: "message", linkedin: "note" };
const TYPE_TEXT: Record<string, string> = { first: "First message", follow_up_email: "Follow-up (mentions your email)", follow_up_channel: "Follow-up", sequence: "All messages written together" };

const wordCount = (s: string) => (s.trim().match(/\S+/g) ?? []).length;
const today = () => new Date().toISOString().slice(0, 10);
const btn = "px-2 py-1 rounded-md bg-fg/5 hover:bg-fg/10 border border-line text-label text-fg2 disabled:opacity-50";

function pagesFor(lead: LeadRef): Array<{ channel: SocialRow["channel"]; url: string }> {
  const so = lead.social ?? {};
  const out: Array<{ channel: SocialRow["channel"]; url: string }> = [];
  if (so.facebook) out.push({ channel: "facebook", url: so.facebook });
  if (so.instagram) out.push({ channel: "instagram", url: so.instagram });
  const li = so.linkedin_person || so.linkedin_company;
  if (li) out.push({ channel: "linkedin", url: li });
  return out;
}

const CHANNELS: Array<SocialRow["channel"]> = ["facebook", "instagram", "linkedin"];

/** Every touch on the lead: date, channel, first or follow-up, source, and the text (long text opens on click). */
export function TouchTimeline({ touches, order, onDelete }: { touches: Touch[]; order: "newest" | "oldest"; onDelete?: (t: Touch) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const list = [...touches].sort((a, b) => (order === "newest" ? b.sent_at.localeCompare(a.sent_at) : a.sent_at.localeCompare(b.sent_at)));
  if (list.length === 0) return <p className="text-label text-muted">Nothing sent to this lead yet.</p>;
  return (
    <ol className="space-y-1.5" aria-label="Contact history">
      {list.map((t) => (
        <li key={t.id} className="rounded-md border border-line bg-inset px-2.5 py-1.5 text-label min-w-0">
          <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap">
            <span className="font-mono text-fg2">{shortDate(t.sent_at)}</span>
            <span className="font-bold text-fg">{LABEL[t.channel]}</span>
            <span className="text-muted">{t.kind === "first" ? "first message" : "follow-up"}</span>
            <span className="text-muted">{t.source === "manual" ? "recorded by hand" : "written in Alcance"}</span>
            <div className="flex-1" />
            {t.text && <button onClick={() => setOpen(open === t.id ? null : t.id)} className="text-primary hover:underline">{open === t.id ? "Hide text" : "Show text"}</button>}
            {onDelete && t.source === "manual" && <button onClick={() => onDelete(t)} className="text-red-300 hover:underline">Remove</button>}
          </div>
          {t.subject && <div className="text-muted truncate" title={t.subject}>Subject: {t.subject}</div>}
          {t.text && open !== t.id && <div className="text-muted truncate" title={t.text}>{t.text.replace(/\s+/g, " ")}</div>}
          {t.text && open === t.id && <p className="whitespace-pre-wrap text-fg2 leading-relaxed mt-1 break-words">{t.text}</p>}
        </li>
      ))}
    </ol>
  );
}

/**
 * Social messages and contact history for one lead. The next message to send comes first, the history under it.
 * Copy, open their page, mark as sent on a date (earlier dates allowed) and undo; or record a message sent by hand.
 * The app never posts or opens a conversation itself. Used in the Prospects panel and the campaign lead pop-up.
 */
export function SocialMessages({ focusChannel, lead, emailedOn, busy, jobSeq, onWrite, onChanged, order = "newest" }: { focusChannel?: string; lead: LeadRef; emailedOn?: string | null; busy?: boolean; jobSeq?: string; onWrite?: (regenerate: boolean) => void; onChanged?: (state: { summary: TouchSummary; social_drafts: Array<{ channel: string; review_status: string | null; type: string }> }) => void; order?: "newest" | "oldest" }) {
  const [rows, setRows] = useState<SocialRow[]>([]);
  const [state, setState] = useState<TouchState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [sentOn, setSentOn] = useState<Record<string, string>>({});
  const [last, setLast] = useState<{ channel: string; touch_id: string } | null>(null);
  const [writing, setWriting] = useState(false);
  const [live, setLive] = useState<{ job: Job; what: string; step: [number, number] } | null>(null);
  const [type, setType] = useState<"first" | "follow_up_email">("first");
  const [hand, setHand] = useState<{ channel: string; text: string; date: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [compose, setCompose] = useState<{ channel: SocialRow["channel"]; text: string } | null>(null);
  const [composeErr, setComposeErr] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [added, setAdded] = useState<Partial<Record<SocialRow["channel"], string>>>({});
  const [linkText, setLinkText] = useState<Partial<Record<SocialRow["channel"], string>>>({});
  // Saved pages, plus any link typed here since the lead was loaded.
  const saved = pagesFor(lead);
  const pages = CHANNELS.flatMap((channel) => { const url = added[channel] ?? saved.find((p) => p.channel === channel)?.url; return url ? [{ channel, url }] : []; });
  const campaignId = lead.campaign_id;

  async function load() {
    if (!campaignId) return;
    try {
      const [r, t] = await Promise.all([
        call<SocialRow[]>("outreach.social.list", { campaign_id: campaignId, lead_id: lead.id }),
        call<TouchState>("outreach.lead.touches", { campaign_id: campaignId, lead_id: lead.id }),
      ]);
      setRows(r);
      setState(t);
      return { rows: r, state: t };
    } catch { /* leave what we have */ }
  }
  function tell(r: SocialRow[], s: TouchState) { onChanged?.({ summary: s.summary, social_drafts: r.filter((x) => x.status === "drafted").map((x) => ({ channel: x.channel, review_status: x.review_status, type: x.type ?? "first" })) }); }
  useEffect(() => { setRows([]); setState(null); setErr(null); setLive(null); setEditing(null); setHand(null); setLast(null); setCompose(null); setAdded({}); setLinkText({}); void load(); return () => { if (timer.current) clearTimeout(timer.current); }; }, [lead.id, campaignId, jobSeq]); // eslint-disable-line react-hooks/exhaustive-deps

  const byChannel = new Map(rows.map((r) => [r.channel, r]));
  // A row on Today or Follow-ups opened the panel on this channel: bring its card into view once the messages are there.
  const focused = useRef<HTMLDivElement>(null);
  useEffect(() => { if (state) focused.current?.scrollIntoView({ block: "start" }); }, [!!state, focusChannel]); // eslint-disable-line react-hooks/exhaustive-deps
  const cardProps = (channel: string, base: string) => (channel === focusChannel ? { ref: focused, className: `${base} ring-2 ring-primary/60`, "data-focused": true } : { className: base });
  const sentChannels = new Set((state?.touches ?? []).map((t) => t.channel));
  const checked = !!lead.site_check?.checked_at && !lead.site_check?.error;
  const hasFb = !!lead.social?.facebook;
  const canMentionEmail = (state?.summary.counts.email ?? 0) > 0 || !!emailedOn;

  async function refreshAfter() { const x = await load(); if (x) tell(x.rows, x.state); }

  async function write(regenerate: boolean, o: { channel?: string; manual?: boolean } = {}) {
    if (!campaignId) return;
    if (onWrite && !o.channel && !o.manual && type === "first") { onWrite(regenerate); return; }
    setErr(null);
    setWriting(true);
    try {
      // A runner job per channel page (Gemini, the backup writer). It leaves a message that already exists alone, and is watched only while it runs.
      const channels = o.channel ? [o.channel] : pages.map((p) => p.channel);
      if (!channels.length) { setWriting(false); setErr("This lead has no Facebook, Instagram or LinkedIn page to write to."); return; }
      let last: Job | null = null;
      const what = `Writing ${channels.map((c) => LABEL[c] ?? c).join(" and ")} messages`;
      for (const [i, channel] of channels.entries()) {
        const first = await queueJob((a, p) => call(a, p), "write_social", { campaign_id: campaignId, lead_id: lead.id, channel, type });
        last = await watchJob({ call: (a, p) => call(a, p), wait: (ms) => new Promise<void>((r) => { timer.current = setTimeout(r, ms); }), onJob: (job) => setLive({ job, what, step: [i + 1, channels.length] }) }, first);
        if (last.status !== "done") break;
      }
      setWriting(false);
      if (last?.status !== "done" && last) setErr(jobText(last));
      if (last?.status === "done" && last.taken_by !== "netlify") setLive(null); // the Netlify notice stays up
      await refreshAfter();
    } catch (e) {
      setWriting(false);
      setErr(e instanceof Error ? e.message : "Could not start writing");
    }
  }

  async function copy(r: SocialRow, p: Part) {
    // The free checks run again right before copying: a message that now fails is shown as Blocked instead of being copied.
    try {
      const v = await call<{ blocked: boolean; reasons: string[] }>("outreach.social.verify", { campaign_id: r.campaign_id, lead_id: r.lead_id, channel: r.channel, part: p.key });
      if (v.blocked) { setErr(`Not copied: ${p.label} is Blocked by the free checks (${v.reasons.join(" | ")}). Edit it first.`); await refreshAfter(); return; }
    } catch { /* if the check cannot run, copying is still allowed; Mark as sent is checked on the server */ }
    try { await navigator.clipboard.writeText(p.text); setCopied(`${r.channel}-${p.key}`); setTimeout(() => setCopied(null), 2000); } catch { setErr("Could not copy. Select the text and copy it by hand."); }
  }
  async function markSent(r: SocialRow, part?: string) {
    setBusyKey(`sent-${r.channel}${part ? `-${part}` : ""}`);
    try {
      const res = await call<TouchState>("outreach.social.mark_sent", { campaign_id: r.campaign_id, lead_id: r.lead_id, channel: r.channel, sent_on: sentOn[r.channel] || today(), ...(part ? { part } : {}) });
      setLast(res.touch_id ? { channel: r.channel, touch_id: res.touch_id } : null);
      setState(res);
      const rr = await call<SocialRow[]>("outreach.social.list", { campaign_id: r.campaign_id, lead_id: r.lead_id });
      setRows(rr);
      tell(rr, res);
      setErr(null);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not save"); } finally { setBusyKey(null); }
  }
  async function undo(channel: string, touchId?: string, part?: string) {
    if (!campaignId) return;
    setBusyKey(`undo-${channel}`);
    try {
      await call("outreach.social.mark_sent", { campaign_id: campaignId, lead_id: lead.id, channel, sent: false, ...(touchId ? { touch_id: touchId } : {}), ...(part ? { part } : {}) });
      setLast(null);
      await refreshAfter();
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not undo"); } finally { setBusyKey(null); }
  }
  async function markReady(r: SocialRow) {
    try {
      await call("outreach.social.mark_ready", { campaign_id: r.campaign_id, lead_id: r.lead_id, channel: r.channel });
      setErr(null);
      await refreshAfter();
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not mark it ready"); }
  }
  async function saveEdit(r: SocialRow) {
    try {
      const parts = Object.fromEntries(r.parts.map((p) => [p.key, draft[`${r.channel}-${p.key}`] ?? p.text]));
      await call("outreach.social.update", { campaign_id: r.campaign_id, lead_id: r.lead_id, channel: r.channel, parts });
      setEditing(null);
      setDraft({});
      await refreshAfter();
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not save"); }
  }
  async function saveHand() {
    if (!hand || !campaignId) return;
    setBusyKey("hand");
    try {
      const res = await call<TouchState>("outreach.social.record_hand", { campaign_id: campaignId, lead_id: lead.id, channel: hand.channel, text: hand.text, sent_on: hand.date });
      setState(res);
      setHand(null);
      setErr(null);
      onChanged?.({ summary: res.summary, social_drafts: rows.filter((x) => x.status === "drafted").map((x) => ({ channel: x.channel, review_status: x.review_status, type: x.type ?? "first" })) });
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not save"); } finally { setBusyKey(null); }
  }
  async function saveCompose() {
    if (!compose || !campaignId) return;
    if (!compose.text.trim()) { setComposeErr("Write the message first."); return; }
    setBusyKey("compose");
    setComposeErr(null);
    try {
      await call("outreach.social.create", { campaign_id: campaignId, lead_id: lead.id, channel: compose.channel, parts: { [COMPOSE_KEY[compose.channel]]: compose.text } });
      setCompose(null);
      await refreshAfter();
    } catch (e) { setComposeErr(e instanceof Error ? e.message : "Could not save the message"); } finally { setBusyKey(null); }
  }
  async function saveLink(channel: SocialRow["channel"]) {
    if (!campaignId) return;
    setBusyKey(`link-${channel}`);
    try {
      const r = await call<{ social?: Record<string, string> }>("outreach.leads.update", { campaign_id: campaignId, lead_id: lead.id, [channel]: linkText[channel] });
      const url = channel === "linkedin" ? r.social?.linkedin_person || r.social?.linkedin_company : r.social?.[channel];
      setAdded((a) => ({ ...a, [channel]: url ?? linkText[channel] }));
      setErr(null);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not save the link"); } finally { setBusyKey(null); }
  }
  const linkField = (channel: SocialRow["channel"]) => (
    <form className="flex items-center gap-2 w-full" onSubmit={(ev) => { ev.preventDefault(); void saveLink(channel); }}>
      <input value={linkText[channel] ?? ""} onChange={(e) => setLinkText((t) => ({ ...t, [channel]: e.target.value }))} aria-label={`${LABEL[channel]} page link`} placeholder={`${LABEL[channel]} page link`} className="flex-1 min-w-0 bg-inset border border-line rounded-md px-2 py-1 text-label text-fg" />
      <button type="submit" disabled={!(linkText[channel] ?? "").trim() || busyKey === `link-${channel}`} className={btn}>Save link</button>
    </form>
  );
  async function removeTouch(t: Touch) {
    if (!confirm("Remove this recorded message from the history?")) return;
    try {
      const res = await call<TouchState>("outreach.touch.delete", { lead_id: lead.id, touch_id: t.id });
      if (res.touches) setState(res);
      await refreshAfter();
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not remove"); }
  }

  const drafts = rows.filter((r) => r.status === "drafted" || r.status === "sent");
  const paused = state?.paused_until; // "Not now": nothing new is written until then (item 33a)
  const writingNow = writing || !!busy;
  return (
    <div className="rounded-lg bg-fg/[0.03] border border-line p-3 space-y-3" data-testid="social-section">
      <div className="flex items-center gap-2 flex-wrap">
        <p className="text-label text-muted font-medium">Social messages</p>
        {(emailedOn || (state?.summary.counts.email ?? 0) > 0) && <span className="text-label text-green-300">Emailed{emailedOn ? ` on ${shortDate(emailedOn)}` : ""}</span>}
        <div className="flex-1" />
        {pages.length > 0 && (
          <>
            {canMentionEmail && (
              <select value={type} onChange={(e) => setType(e.target.value as "first" | "follow_up_email")} aria-label="Message type" className="bg-inset border border-line rounded-md px-2 py-1 text-label text-fg">
                <option value="first">All messages (one run)</option>
                <option value="follow_up_email">Follow-up (mention my email)</option>
              </select>
            )}
            <button onClick={() => void write(rows.some((r) => r.status === "drafted"))} disabled={writingNow || !!paused} data-kind="ai" className={`px-2.5 py-1 rounded-md border text-label font-bold disabled:opacity-50 ${KIND_CLASS.ai}`}>
              {writingNow ? "Writing…" : rows.some((r) => r.status === "drafted") ? "Rewrite" : sentChannels.size > 0 && pages.some((p) => sentChannels.has(p.channel)) ? "Write a follow-up" : "Write social messages"}
            </button>
          </>
        )}
      </div>
      {paused && <p role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-label text-amber-300">Paused until {shortDate(paused)}: they said not now. A message you sent yourself can still be recorded.</p>}
      {live && live.job.status !== "failed" && <JobStrip job={live.job} what={live.what} step={live.step} />}
      {pages.length > 0 && !checked && hasFb && (
        <p className="text-label text-amber-200">
          The website check is not finished, so Alcance will not write for this lead on its own.{" "}
          <button className="underline" disabled={writingNow || !!paused} onClick={() => void write(false, { channel: "facebook", manual: true })}>Write a Facebook first message anyway</button>
          {" "}(you start it by hand; it is checked like any other message).
        </p>
      )}
      {/* F24: a warning, never a block: Copy and Mark as sent still work. */}
      {socialWarning(state, drafts.length) && (
        <p role="status" data-testid="emails-running-warning" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-label text-amber-300">{socialWarning(state, drafts.length)}</p>
      )}
      {drafts.length === 0 && pages.length > 0 && <p className="text-label text-muted">No message is waiting to be sent. If this lead is skipped you will see why when you write.</p>}
      {CHANNELS.map((channel) => {
        const url = pages.find((p) => p.channel === channel)?.url;
        const r = byChannel.get(channel);
        if (!r) {
          const next = channelNext(state?.touches ?? [], channel);
          return (
            <div key={channel} {...cardProps(channel, "rounded-md border border-line bg-inset p-2.5 min-w-0 flex items-center gap-2 flex-wrap")}>
              <span className="text-sm font-semibold text-fg">{LABEL[channel]}</span>
              <span className="text-label text-muted">{paused ? `Paused until ${shortDate(paused)}.` : next.text}</span>
              <div className="flex-1" />
              <Button variant="secondary" className="!h-8 !px-3" disabled={!!paused} onClick={() => { setComposeErr(null); setCompose({ channel, text: "" }); }}>{next.button}</Button>
              {url ? <a href={url} target="_blank" rel="noopener noreferrer" className={btn}>Open their page</a> : linkField(channel)}
            </div>
          );
        }
        return (
          <div key={channel} {...cardProps(channel, "rounded-md border border-line bg-inset p-2.5 space-y-2 min-w-0")}>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-semibold text-fg">{LABEL[channel]}</span>
              <span className="px-1.5 py-0.5 rounded-md border border-line text-label text-fg2">{TYPE_TEXT[r.type ?? "first"]}</span>
              {r.review_status ? <StatusChip status={STATUS_TONE[r.review_status]}>{STATUS_TEXT[r.review_status]}</StatusChip> : <span className="px-1.5 py-0.5 rounded-md border border-line text-label text-muted">Not reviewed yet</span>}
              {r.status === "sent" && r.sent_at && <span className="tag tag-ok">Sent on {shortDate(r.sent_at)}</span>}
            </div>
            {r.parts.map((p) => {
              const k = `${channel}-${p.key}`;
              const text = draft[k] ?? p.text;
              return (
                <div key={k}>
                  <div className="flex items-center gap-2 text-label text-muted mb-0.5">
                    <span>{p.label}</span>
                    <span>{p.key === "note" ? `${text.length}/200 characters` : `${wordCount(text)} words`}</span>
                    {r.type === "sequence" && p.review_status && <span className={STATUS_CLASS[p.review_status]}>{STATUS_TEXT[p.review_status]}</span>}
                    {r.type === "sequence" && p.sent_at && <span className="tag tag-ok">Sent on {shortDate(p.sent_at)}</span>}
                  </div>
                  {editing === channel ? (
                    <textarea value={text} onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))} rows={p.key === "note" ? 3 : 6} className="w-full bg-inset border border-line rounded-md px-2 py-1.5 text-xs text-fg" />
                  ) : (
                    <div className="rounded-md border border-line bg-card px-2.5 py-2 flex items-start gap-2">
                      <p className="flex-1 min-w-0 whitespace-pre-wrap text-sm text-fg leading-relaxed break-words">{p.text}</p>
                      <button onClick={() => void copy(r, p)} aria-label={`Copy ${p.label.toLowerCase()}`} className={`shrink-0 ${btn}`}>{copied === k ? "Copied" : "Copy"}</button>
                    </div>
                  )}
                  {editing !== channel && r.type === "sequence" && (p.sent_at ? (
                    <button onClick={() => void undo(channel, p.touch_id ?? undefined, p.key)} disabled={busyKey === `undo-${channel}`} className="mt-1 ml-1 px-2 py-0.5 rounded bg-fg/5 hover:bg-fg/10 border border-line text-label text-fg2">Undo "sent"</button>
                  ) : (
                    <button onClick={() => void markSent(r, p.key)} disabled={busyKey === `sent-${channel}-${p.key}`} className="mt-1 ml-1 px-2 py-0.5 rounded-md bg-green-500/15 hover:bg-green-500/25 border border-green-500/40 text-label text-green-200 disabled:opacity-50">Mark {p.label.toLowerCase()} as sent</button>
                  ))}
                  {r.type === "sequence" && p.review_status && p.review_status !== "ready" && !p.sent_at && p.review_reasons && p.review_reasons.length > 0 && <ul className="text-label text-amber-200 list-disc pl-4 mt-1">{p.review_reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>}
                </div>
              );
            })}
            {r.type !== "sequence" && r.review_reasons.length > 0 && r.review_status !== "ready" && <ul className="text-label text-amber-200 list-disc pl-4">{r.review_reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>}
            <div className="flex items-center gap-2 flex-wrap">
              {url && <a href={url} target="_blank" rel="noopener noreferrer" className={btn}>Open their page</a>}
              {r.type === "sequence" ? (
                <input type="date" max={today()} value={sentOn[channel] ?? today()} onChange={(e) => setSentOn((x) => ({ ...x, [channel]: e.target.value }))} aria-label={`Date sent on ${LABEL[channel]}`} className="bg-inset border border-line rounded-md px-1.5 py-1 text-label text-fg" />
              ) : r.status === "sent" ? (
                <button onClick={() => void undo(channel)} disabled={busyKey === `undo-${channel}`} className={btn}>Undo "sent"</button>
              ) : (
                <>
                  <input type="date" max={today()} value={sentOn[channel] ?? today()} onChange={(e) => setSentOn((s) => ({ ...s, [channel]: e.target.value }))} aria-label={`Date sent on ${LABEL[channel]}`} className="bg-inset border border-line rounded-md px-1.5 py-1 text-label text-fg" />
                  <button onClick={() => void markSent(r)} disabled={busyKey === `sent-${channel}`} className="px-2 py-1 rounded-md bg-green-500/15 hover:bg-green-500/25 border border-green-500/40 text-label text-green-200 disabled:opacity-50">Mark as sent on {LABEL[channel]}</button>
                </>
              )}
              {editing === channel ? (
                <>
                  <button onClick={() => void saveEdit(r)} className="px-2 py-1 rounded-md bg-primary/20 border border-primary/40 text-primary text-label font-bold">Save</button>
                  <button onClick={() => { setEditing(null); setDraft({}); }} className={btn}>Cancel</button>
                </>
              ) : (
                <>
                  {r.status !== "sent" && r.parts.some((p) => !p.sent_at && (r.type === "sequence" ? p.review_status : r.review_status) !== "ready") && <button onClick={() => void markReady(r)} className="px-2 py-1 rounded-md bg-green-500/10 hover:bg-green-500/20 border border-green-500/30 text-label text-green-300 font-semibold">Mark ready</button>}
                  <button onClick={() => setEditing(channel)} className={btn}>Edit</button>
                </>
              )}
            </div>
            {!url && linkField(channel)}
          </div>
        );
      })}
      {last && (
        <p className="text-label text-green-300">
          Marked as sent on {LABEL[last.channel]}. <button className="underline" disabled={busyKey === `undo-${last.channel}`} onClick={() => void undo(last.channel, last.touch_id)}>Undo</button>
        </p>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-label text-muted font-medium">Contact history{order === "newest" ? " (newest first)" : " (oldest first)"}</p>
          <div className="flex-1" />
          {!hand && <button className={btn} onClick={() => setHand({ channel: pages.some((p) => p.channel === "facebook") ? "facebook" : "email", text: "", date: today() })}>Record a message sent by hand</button>}
        </div>
        {hand && (
          <div className="rounded-md border border-line bg-inset p-2.5 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <select value={hand.channel} onChange={(e) => setHand({ ...hand, channel: e.target.value })} aria-label="Channel" className="bg-inset border border-line rounded-md px-2 py-1 text-label text-fg">
                {["email", "facebook", "instagram", "linkedin"].map((c) => <option key={c} value={c}>{LABEL[c]}</option>)}
              </select>
              <input type="date" max={today()} value={hand.date} onChange={(e) => setHand({ ...hand, date: e.target.value })} aria-label="Date sent" className="bg-inset border border-line rounded-md px-1.5 py-1 text-label text-fg" />
            </div>
            <textarea value={hand.text} onChange={(e) => setHand({ ...hand, text: e.target.value })} rows={4} placeholder="Paste or type what you sent" className="w-full bg-inset border border-line rounded-md px-2 py-1.5 text-xs text-fg" />
            <div className="flex items-center gap-2">
              <button onClick={() => void saveHand()} disabled={busyKey === "hand" || !hand.text.trim()} className="px-2 py-1 rounded-md bg-primary/20 border border-primary/40 text-primary text-label font-bold disabled:opacity-50">Save to history</button>
              <button onClick={() => setHand(null)} className={btn}>Cancel</button>
            </div>
          </div>
        )}
        <TouchTimeline touches={state?.touches ?? []} order={order} onDelete={(t) => void removeTouch(t)} />
      </div>
      {err && <p className="text-label text-red break-words">{err}</p>}
      {compose && (
        <PopUp open onClose={() => setCompose(null)} title={`Write message to ${LABEL[compose.channel]}`} description="Saved as Check this, because it has not been reviewed by the AI. Nothing is sent." maxWidth="max-w-lg">
          <form onSubmit={(ev) => { ev.preventDefault(); void saveCompose(); }} className="space-y-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="write-message-text" className={FIELD_LABEL}>Message to {LABEL[compose.channel]}</label>
              <textarea id="write-message-text" className={`${FIELD} !h-auto py-2`} rows={compose.channel === "linkedin" ? 4 : 7} value={compose.text} onChange={(e) => setCompose({ ...compose, text: e.target.value })} autoFocus />
              {compose.channel === "linkedin" && <p className="text-label text-muted">{compose.text.length}/200 characters (the connection note)</p>}
            </div>
            {composeErr && <p className="text-sm text-red break-words" role="alert">{composeErr}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setCompose(null)}>Cancel</Button>
              <Button variant="primary" type="submit" loading={busyKey === "compose"}>Save</Button>
            </div>
          </form>
        </PopUp>
      )}
    </div>
  );
}
