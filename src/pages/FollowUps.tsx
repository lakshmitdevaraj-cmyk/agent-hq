import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Loader2, RefreshCw, AlertCircle, CalendarClock } from "lucide-react";
import { Button, Input, SearchBox, StatusChip, PageHeader, type Status } from "@/components/ui";
import { call } from "@/lib/api";
import { useLive } from "@/lib/useLive";
import { sendTodayText } from "@/lib/sendToday";
import { matchesFollowUp, isCheckBack, countRows, tabLabel, dueNowLabel, comingUpLabel, lateLine } from "@/lib/followups";
import { followRowPath, isRowClick } from "@/lib/rowLinks";

// Follow-ups: what is due next for every lead, by channel. Nothing here sends by itself: emails go out only when you press Send and confirm,
// and social messages are copied and sent by hand, then marked as sent.

export type FollowRow = {
  lead_id: string; campaign_id: string; campaign_name: string; name: string; channel: "email" | "facebook" | "instagram" | "linkedin";
  step_key: string; step_label: string; position: number; due_date: string | null; bucket: "overdue" | "today" | "week" | "later" | "waiting" | "stopped"; days_late: number;
  last_sent_at: string | null; text: string; review_status?: "ready" | "check" | "blocked" | null; email_id?: string; note?: string; moved: boolean;
  by_hand?: boolean; stopped_reason?: string; waiting_text?: string; withdraw_prompt?: boolean; can_mark: boolean; page_url: string | null; check_back?: boolean; whole?: boolean; hand_only?: boolean;
};
type Listing = { today: string; rows: FollowRow[]; counts: { email: number; social: number; total: number; week: number }; postal_address_set: boolean };

const STOP_TEXT: Record<string, string> = { replied: "Stopped: replied", opt_out: "Stopped: asked us to stop", do_not_contact: "Stopped: do not contact" };
const CH: Record<string, string> = { email: "Email", facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn" };
const STATUS_TEXT: Record<string, string> = { ready: "Ready", check: "Check this", blocked: "Blocked" };
const STATUS_TONE: Record<string, Status> = { ready: "ready", check: "attention", blocked: "blocked" };
const card = "glass min-w-0 p-4";
const dateField = "!h-9 !w-auto";
const shortDate = (ymd: string | null) => (ymd ? new Date(`${ymd.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "");
// A first message is one whole message: it is verified and marked without a step name (the steps belong to a run).
const partOf = (r: FollowRow) => (r.whole ? undefined : r.step_key);
const rowKey = (r: FollowRow) => `${r.lead_id}/${r.channel}/${r.step_key}`;

// Kept while you move between pages (the tab, the toggle, your ticks and how far you had scrolled).
const kept: { tab: "email" | "social"; scope: "due" | "week"; ticked: Set<string>; scroll: number; search: string } = (() => {
  try { const s = JSON.parse(sessionStorage.getItem("followups-state") ?? "null"); if (s) return { tab: s.tab === "social" ? "social" : "email", scope: s.scope === "week" ? "week" : "due", ticked: new Set<string>(s.ticked ?? []), scroll: Number(s.scroll) || 0, search: typeof s.search === "string" ? s.search : "" }; } catch { /* no saved state */ }
  return { tab: "email", scope: "due", ticked: new Set<string>(), scroll: 0, search: "" };
})();
const persist = () => { try { sessionStorage.setItem("followups-state", JSON.stringify({ tab: kept.tab, scope: kept.scope, ticked: [...kept.ticked], scroll: kept.scroll, search: kept.search })); } catch { /* fine without it */ } };

export default function FollowUps() {
  const navigate = useNavigate();
  const liveList = useLive<Listing>("followups", () => call<Listing>("followups.list"));
  const data = liveList.data ?? null;
  const [shownErr, setErr] = useState<string | null>(null);
  const err = shownErr ?? liveList.error;
  const [tab, setTabS] = useState(kept.tab);
  const [scope, setScopeS] = useState(kept.scope);
  const [search, setSearchS] = useState(kept.search);
  const [ticked, setTicked] = useState<Set<string>>(new Set(kept.ticked));
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [edit, setEdit] = useState<{ key: string; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [sentOn, setSentOn] = useState<string>("");
  const [moveFor, setMoveFor] = useState<{ key: string; date: string } | null>(null);
  const [undoSent, setUndoSent] = useState<{ label: string; items: Array<{ campaign_id: string; lead_id: string; channel: string; part?: string; touch_id: string }> } | null>(null);
  const [skipFor, setSkipFor] = useState<{ key: string; note: string } | null>(null);
  const loaded = useRef(false);

  const setTab = (t: "email" | "social") => { kept.tab = t; persist(); setTabS(t); };
  const setScope = (s: "due" | "week") => { kept.scope = s; persist(); setScopeS(s); };
  const setSearch = (q: string) => { kept.search = q; persist(); setSearchS(q); };
  const setTick = (next: Set<string>) => { kept.ticked = next; persist(); setTicked(next); };

  const load = liveList.reload;
  useEffect(() => {
    if (!data) return;
    setSentOn((v) => v || data.today);
    setErr(null);
    if (!loaded.current) { loaded.current = true; setTimeout(() => window.scrollTo(0, kept.scroll), 0); }
  }, [data]);
  useEffect(() => { const onScroll = () => { kept.scroll = window.scrollY; }; window.addEventListener("scroll", onScroll); return () => { window.removeEventListener("scroll", onScroll); persist(); }; }, []);

  const rows = useMemo(() => {
    const inTab = (data?.rows ?? []).filter((r) => (tab === "email" ? r.channel === "email" : r.channel !== "email"));
    const all = inTab.filter((r) => matchesFollowUp(r, search));
    const live = all.filter((r) => r.bucket !== "stopped" && r.bucket !== "waiting");
    return {
      shown: live.filter((r) => (scope === "due" ? r.bucket === "overdue" || r.bucket === "today" : r.bucket === "week")),
      waiting: all.filter((r) => r.bucket === "waiting"),
      stopped: all.filter((r) => r.bucket === "stopped"),
      dueCount: live.filter((r) => r.bucket === "overdue" || r.bucket === "today").length,
      weekCount: live.filter((r) => r.bucket === "week").length,
      late: live.filter((r) => r.bucket === "overdue").length,
      matched: all.length,
    };
  }, [data, tab, scope, search]);
  const searching = search.trim() !== "";
  const tabDue = (t: "email" | "social") => countRows(data?.rows ?? [], t).due;

  const toggle = (k: string) => { const n = new Set(ticked); if (n.has(k)) n.delete(k); else n.add(k); setTick(n); };
  // Rows that can be ticked, on both Due now and Coming up: Ready emails, and social messages that can be marked.
  const tickable = (r: FollowRow) => !isCheckBack(r) && (r.channel === "email" ? !!r.email_id && r.review_status === "ready" : r.can_mark);
  const bulkable = rows.shown.filter(tickable);
  const pickedRows = rows.shown.filter((r) => ticked.has(rowKey(r)) && tickable(r));
  const allBulkTicked = bulkable.length > 0 && bulkable.every((r) => ticked.has(rowKey(r)));
  const selectAll = () => { const n = new Set(ticked); for (const r of bulkable) n.add(rowKey(r)); setTick(n); };
  const clearTicks = () => { const n = new Set(ticked); for (const r of rows.shown) n.delete(rowKey(r)); setTick(n); };
  const selectControls = (
    <>
      <label className="flex items-center gap-2 text-sm font-semibold text-fg2 cursor-pointer whitespace-nowrap">
        <input type="checkbox" checked={allBulkTicked} disabled={bulkable.length === 0} onChange={() => (allBulkTicked ? clearTicks() : selectAll())} aria-label="Select all that can be sent" />
        Select all ({bulkable.length})
      </label>
      <Button className="!h-9" onClick={clearTicks} disabled={pickedRows.length === 0}>Clear</Button>
    </>
  );

  async function act(label: string, fn: () => Promise<unknown>) {
    setBusy(label); setErr(null); setMsg(null);
    try { await fn(); await load(); } catch (e) { setErr(e instanceof Error ? e.message : "That did not work"); } finally { setBusy(null); }
  }
  const copy = async (r: FollowRow) => {
    try {
      const v = await call<{ blocked: boolean; reasons: string[] }>("outreach.social.verify", { campaign_id: r.campaign_id, lead_id: r.lead_id, channel: r.channel, part: partOf(r) });
      if (v.blocked) { setErr(`Not copied: ${r.step_label} for ${r.name} is Blocked by the free checks (${v.reasons.join(" | ")}). Open the campaign to edit it.`); await load(); return; }
    } catch { /* the server also checks Mark as sent */ }
    try { void navigator.clipboard.writeText(r.text); setMsg(`Copied the ${r.step_label.toLowerCase()} for ${r.name}.`); } catch { setErr("Could not copy. Select the text and copy it by hand."); }
  };

  async function sendEmails() {
    const sendable = pickedRows.filter((r) => r.channel === "email" && r.email_id && r.review_status === "ready");
    if (sendable.length === 0) return;
    const list = sendable.map((r) => `${r.name}: email ${r.position}`).join("\n");
    const warn = data && !data.postal_address_set ? "\n\nNo postal address in the footer. US law (CAN-SPAM) requires one for commercial email." : "";
    const early = sendable.filter((r) => r.due_date && data?.today && r.due_date > data.today);
    const earlyText = early.length ? `\n\n${early.map((r) => `Email ${r.position} for ${r.name} is not due until ${shortDate(r.due_date)}.`).join("\n")}\nYou can still send it now.` : "";
    if (!confirm(`Send ${sendable.length} follow-up email${sendable.length === 1 ? "" : "s"} via AgentMail? Each goes as a reply under email 1 in the same thread, and this will hit real recipients' inboxes.\n\n${list}${earlyText}${warn}${await sendTodayText(sendable.length)}`)) return;
    await act("send", async () => {
      const byCampaign = new Map<string, string[]>();
      for (const r of sendable) byCampaign.set(r.campaign_id, [...(byCampaign.get(r.campaign_id) ?? []), r.email_id!]);
      let sent = 0, problems = 0;
      const notSentWhy: string[] = [];
      for (const [cid, ids] of byCampaign) {
        const res = await call<{ sent: number; errors: unknown[]; not_sent?: Array<{ email_id: string; to_email?: string; step?: number; reason: string }> }>("outreach.emails.send", { campaign_id: cid, email_ids: ids, limit: ids.length });
        sent += res.sent; problems += res.errors?.length ?? 0;
        for (const x of res.not_sent ?? []) notSentWhy.push(`${x.to_email ?? x.email_id}${x.step ? ` (email ${x.step})` : ""}: ${x.reason}`);
      }
      setTick(new Set([...ticked].filter((k) => !sendable.some((r) => rowKey(r) === k))));
      setMsg(`Sent ${sent} email${sent === 1 ? "" : "s"}${problems ? `; ${problems} could not be sent (open the campaign to see why)` : ""}.${notSentWhy.length ? ` Not sent: ${notSentWhy.join("; ")}.` : sent === 0 ? " Nothing went out; open the campaign to see why." : ""}`);
    });
  }
  const markSent = (r: FollowRow) => act(`sent-${rowKey(r)}`, async () => {
    const res = await call<{ touch_id?: string }>("outreach.social.mark_sent", { campaign_id: r.campaign_id, lead_id: r.lead_id, channel: r.channel, part: partOf(r), sent_on: sentOn || data?.today });
    setUndoSent(res.touch_id ? { label: `Marked ${r.step_label.toLowerCase()} for ${r.name} as sent.`, items: [{ campaign_id: r.campaign_id, lead_id: r.lead_id, channel: r.channel, part: partOf(r), touch_id: res.touch_id }] } : null);
  });
  const undoMarked = () => { const u = undoSent; if (!u) return; void act("undo-sent", async () => { for (const i of u.items) await call("outreach.social.mark_sent", { ...i, sent: false }); setUndoSent(null); setMsg("Undone: it is back in the list as not sent."); }); };
  async function markMany() {
    const list = pickedRows.filter((r) => r.channel !== "email" && r.can_mark);
    if (list.length === 0) return;
    if (!confirm(`Mark ${list.length} message${list.length === 1 ? "" : "s"} as sent on ${sentOn || data?.today}? Do this only for messages you really sent by hand.`)) return;
    await act("bulk", async () => { const done: NonNullable<typeof undoSent>["items"] = []; for (const r of list) { const res = await call<{ touch_id?: string }>("outreach.social.mark_sent", { campaign_id: r.campaign_id, lead_id: r.lead_id, channel: r.channel, part: partOf(r), sent_on: sentOn || data?.today }); if (res.touch_id) done.push({ campaign_id: r.campaign_id, lead_id: r.lead_id, channel: r.channel, part: partOf(r), touch_id: res.touch_id }); } setUndoSent(done.length ? { label: `Marked ${done.length} message${done.length === 1 ? "" : "s"} as sent.`, items: done } : null); setTick(new Set([...ticked].filter((k) => !list.some((r) => rowKey(r) === k)))); });
  }
  const update = (r: FollowRow, op: string, value?: unknown) => call("followups.update", { lead_id: r.lead_id, channel: r.channel, step_key: r.step_key, op, value });
  async function saveEdit(r: FollowRow) {
    if (!edit || !r.email_id) return;
    await act("edit", async () => { await call("outreach.emails.update", { campaign_id: r.campaign_id, email_id: r.email_id, body_text: edit.text }); setEdit(null); });
  }

  const dueWord = (r: FollowRow) => (r.bucket === "overdue" ? `${r.step_label} was due ${shortDate(r.due_date)} (${r.days_late} day${r.days_late === 1 ? "" : "s"} late)` : r.bucket === "today" ? `${r.step_label} is due today` : `${r.step_label} is due ${shortDate(r.due_date)}`);

  return (
    <>
      <PageHeader title="Follow-ups" subtitle="What is due next for each lead. Nothing is sent on its own: you send or mark each one." />
      {err && <div className="glass mb-4 flex items-center gap-3 p-4 text-sm text-danger" role="alert"><AlertCircle size={16} className="shrink-0" /><span className="min-w-0">{err}</span></div>}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(["email", "social"] as const).map((t) => (
          <Button key={t} variant={tab === t ? "primary" : "secondary"} onClick={() => setTab(t)} aria-pressed={tab === t}>
            {tabLabel(t, tabDue(t))}
          </Button>
        ))}
        <div className="flex-1" />
        <Button onClick={() => void load()} aria-label="Refresh"><RefreshCw size={14} />Refresh</Button>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="min-w-[14rem] flex-1 sm:max-w-sm"><SearchBox value={search} onSearch={setSearch} placeholder="Search business, campaign or step" aria-label="Search follow-ups" /></div>
        {searching && <span className="text-sm text-fg2" role="status">{rows.matched} shown</span>}
        <div className="flex-1" />
        <div className="flex flex-wrap gap-2">
          <Button variant={scope === "due" ? "primary" : "secondary"} onClick={() => setScope("due")} aria-pressed={scope === "due"}>{dueNowLabel(rows.dueCount)}</Button>
          <Button variant={scope === "week" ? "primary" : "secondary"} onClick={() => setScope("week")} aria-pressed={scope === "week"}>{comingUpLabel(rows.weekCount)}</Button>
        </div>
      </div>
      {scope === "due" && rows.late > 0 && <p className="mb-3 text-sm text-amber" role="status">{lateLine(rows.late)}</p>}
      {msg && <p className="mb-2 text-sm text-success" role="status">{msg}</p>}
      {undoSent && <p className="mb-2 flex flex-wrap items-center gap-2 text-sm text-success" role="status"><span className="min-w-0">{undoSent.label}</span><Button className="!h-9" disabled={busy === "undo-sent"} onClick={undoMarked}>Undo</Button><Button variant="quiet" className="!h-9" onClick={() => setUndoSent(null)}>Dismiss</Button></p>}

      {tab === "email" && rows.shown.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
          {selectControls}
          {pickedRows.length > 0 && <>
            <span className="text-fg2">{pickedRows.length} selected</span>
            <Button variant="primary" className="!h-9" onClick={() => void sendEmails()} loading={busy === "send"}>{busy === "send" ? "Sending..." : `Send ${pickedRows.length} selected email${pickedRows.length === 1 ? "" : "s"}`}</Button>
          </>}
          {pickedRows.length === 0 && <span className="text-label text-amber">{bulkable.length === 0 ? "Nothing here is Ready to send. Open the campaign to fix Check this or Blocked emails." : "Tick the Ready emails you want to send."}</span>}
          <span className="min-w-0 text-label text-muted">Only emails marked Ready can be ticked. Check this and Blocked ones are opened from their campaign.</span>
        </div>
      )}
      {tab === "social" && (
        <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
          <Input label="Date sent" type="date" max={data?.today} value={sentOn} onChange={(e) => setSentOn(e.target.value)} className={dateField} />
          {rows.shown.length > 0 && selectControls}
          {pickedRows.length > 0 && <Button variant="primary" className="!h-9" onClick={() => void markMany()} loading={busy === "bulk"}>Mark {pickedRows.length} ticked as sent</Button>}
        </div>
      )}

      {!data && !err && <div className="flex items-center gap-2 text-sm text-muted"><Loader2 size={14} className="animate-spin" /> Loading...</div>}
      {data && rows.shown.length === 0 && (
        <div className="glass py-10 text-center">
          <CalendarClock size={26} className="mx-auto mb-2 text-primary" />
          <p className="text-sm text-fg2">{searching ? "No follow-ups match your search here." : scope === "due" ? "Nothing is due now." : "Nothing is due in the next 7 days."}</p>
        </div>
      )}

      <div className="flex flex-col gap-3">
        {rows.shown.map((r) => {
          const k = rowKey(r);
          const checkBack = isCheckBack(r);
          const full = open.has(k);
          const preview = full || r.text.length <= 180 ? r.text : `${r.text.slice(0, 180).trim()}...`;
          return (
            <section key={k} className={`${card} cursor-pointer`} aria-label={`${r.name}, ${r.step_label}`} onClick={(e) => { if (isRowClick(e.target, window.getSelection()?.toString() ?? "")) navigate(followRowPath(r)); }}>
              <div className="flex items-start gap-3">
                <input type="checkbox" checked={ticked.has(k)} disabled={!tickable(r)} title={checkBack ? "A check back is decided by you, not sent from here." : tickable(r) ? undefined : r.channel === "email" ? "Only Ready emails can be sent from here. Open the campaign to fix this one." : "This message cannot be marked as sent yet."} onChange={() => toggle(k)} aria-label={`Tick ${r.name}`} className="mt-1 shrink-0 disabled:opacity-30" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Link to={followRowPath(r)} className="min-w-0 break-words font-semibold text-fg hover:underline">{r.name}</Link>
                    <span className="text-label text-muted">{checkBack ? "Check back" : CH[r.channel]}</span>
                    <Link to={`/outreach/${r.campaign_id}`} className="min-w-0 break-words text-label text-primary hover:underline">{r.campaign_name}</Link>
                    {r.review_status && !checkBack && <StatusChip status={STATUS_TONE[r.review_status]}>{STATUS_TEXT[r.review_status]}</StatusChip>}
                    {r.moved && <span className="text-label text-muted">date moved</span>}
                  </div>
                  <p className={`text-sm ${r.bucket === "overdue" ? "text-amber" : "text-fg2"}`}>{dueWord(r)}{r.last_sent_at ? `. Last message sent ${shortDate(r.last_sent_at)}.` : "."}</p>
                  {r.note && <p className="break-words text-label text-muted">Note: {r.note}</p>}
                  {checkBack ? (
                    <>
                      <p className="text-sm text-fg2">They said not now. Decide whether to write again.</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={followRowPath(r)} className="text-sm font-semibold text-primary hover:underline">Open lead</Link>
                      </div>
                    </>
                  ) : (
                    <>
                      {edit?.key === k ? (
                        <div className="flex flex-col gap-2">
                          <textarea value={edit.text} onChange={(e) => setEdit({ key: k, text: e.target.value })} rows={7} aria-label="Edit the email text" className="w-full rounded-lg border border-line bg-card px-3 py-2 text-sm text-fg focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30" />
                          <div className="flex gap-2"><Button className="!h-9" onClick={() => void saveEdit(r)}>Save</Button><Button variant="quiet" className="!h-9" onClick={() => setEdit(null)}>Cancel</Button></div>
                        </div>
                      ) : (
                        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-fg2">{r.hand_only ? "You sent the first message yourself, so there is no written follow-up. When you send it, open the lead and use Record a message sent by hand." : preview}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-2">
                        {r.text.length > 180 && <Button className="!h-9" onClick={() => { const n = new Set(open); if (n.has(k)) n.delete(k); else n.add(k); setOpen(n); }}>{full ? "Show less" : "Show full"}</Button>}
                        {r.channel === "email" ? (
                          <Button className="!h-9" onClick={() => setEdit({ key: k, text: r.text })}>Edit</Button>
                        ) : (
                          <>
                            {!r.hand_only && <Button className="!h-9" onClick={() => void copy(r)}>Copy</Button>}
                            {r.page_url && <a className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-lg border border-line bg-card px-4 text-sm font-semibold text-fg hover:bg-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60" href={r.page_url} target="_blank" rel="noopener noreferrer">Open page</a>}
                            {!r.hand_only && <Button className="!h-9" loading={busy === `sent-${k}`} onClick={() => void markSent(r)}>Mark as sent</Button>}
                          </>
                        )}
                        {!r.whole && <>
                          <Button className="!h-9" onClick={() => setSkipFor({ key: k, note: "" })}>Skip</Button>
                          <Button className="!h-9" onClick={() => setMoveFor({ key: k, date: r.due_date ?? data?.today ?? "" })}>Move date</Button>
                        </>}
                        <Button className="!h-9" onClick={() => { if (confirm(`Mark ${r.name} as replied? Every later message to them, on every channel, stops.`)) void act("replied", () => call("followups.replied", { lead_id: r.lead_id })); }}>They replied</Button>
                      </div>
                      {skipFor?.key === k && (
                        <div className="flex flex-wrap items-center gap-2"><div className="min-w-[12rem] flex-1"><Input value={skipFor.note} onChange={(e) => setSkipFor({ key: k, note: e.target.value })} placeholder="Why skip it? (optional note)" aria-label="Why skip it" className="!h-9" /></div><Button className="!h-9" onClick={() => void act("skip", async () => { if (skipFor.note.trim()) await update(r, "note", skipFor.note.trim()); await update(r, "skip"); setSkipFor(null); })}>Skip this step</Button><Button variant="quiet" className="!h-9" onClick={() => setSkipFor(null)}>Cancel</Button></div>
                      )}
                      {moveFor?.key === k && (
                        <div className="flex flex-wrap items-center gap-2"><Input type="date" min={data?.today} value={moveFor.date} onChange={(e) => setMoveFor({ key: k, date: e.target.value })} aria-label="New date" className={dateField} /><Button className="!h-9" onClick={() => void act("move", async () => { const res = (await update(r, "move", moveFor.date)) as { warning?: string; next_working_day?: string } | undefined; setMoveFor(null); if (res?.warning === "not_working_day") setMsg(`That date is not a working day. ${r.name} will be treated as due on the next working day${res.next_working_day ? `, ${shortDate(res.next_working_day)}` : ""}.`); })}>Move to this date</Button><Button variant="quiet" className="!h-9" onClick={() => setMoveFor(null)}>Cancel</Button></div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {rows.waiting.length > 0 && (
        <div className="mt-6">
          <h3 className="mb-2 text-sm font-semibold text-fg">LinkedIn invitations waiting</h3>
          <div className="flex flex-col gap-2">
            {rows.waiting.map((r) => (
              <section key={rowKey(r)} className="glass min-w-0 p-3" aria-label={`${r.name}, invitation waiting`}>
                <div className="flex flex-wrap items-center gap-2">
                  <Link to={followRowPath(r)} className="min-w-0 break-words text-sm font-semibold text-fg hover:underline">{r.name}</Link>
                  <span className="min-w-[14rem] flex-1 text-label text-muted">{r.waiting_text}</span>
                  <Button className="!h-9" onClick={() => void act("acc", () => call("followups.linkedin", { lead_id: r.lead_id, op: "accepted" }))}>They accepted</Button>
                  {r.withdraw_prompt && <Button className="!h-9" onClick={() => { if (confirm("Withdraw this LinkedIn invitation yourself on LinkedIn, then press OK here to stop waiting.")) void act("wd", () => call("followups.linkedin", { lead_id: r.lead_id, op: "withdrawn" })); }}>I withdrew it</Button>}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}

      {rows.stopped.length > 0 && (
        <div className="mt-6">
          <h3 className="mb-2 text-sm font-semibold text-fg">Stopped ({rows.stopped.length})</h3>
          <div className="flex flex-col gap-2">
            {rows.stopped.map((r) => (
              <div key={rowKey(r)} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fg2">
                <Link to={followRowPath(r)} className="min-w-0 break-words font-medium text-fg hover:underline">{r.name}</Link><span className="text-label text-muted">{CH[r.channel]}</span>
                <Link to={`/outreach/${r.campaign_id}`} className="min-w-0 break-words text-label text-primary hover:underline">{r.campaign_name}</Link>
                <span className="text-amber">{STOP_TEXT[r.stopped_reason ?? "replied"]}</span>
                {r.stopped_reason === "replied" && r.by_hand && <Button className="!h-9" onClick={() => void act("undo", () => call("followups.replied", { lead_id: r.lead_id, undo: true }))}>Undo "replied"</Button>}
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
