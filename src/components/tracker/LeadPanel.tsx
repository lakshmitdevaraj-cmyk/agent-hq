import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button, SidePanel, StatusChip } from "@/components/ui";
import { FIELD } from "@/components/ui/field";
import { OwnerField, SiteDetails } from "@/components/SiteDetails";
import { FitFlags } from "@/components/FitFlags";
import { SocialMessages } from "@/components/SocialMessages";
import WriteEmailModal from "@/components/campaign/WriteEmailModal";
import { saidNoText } from "@/lib/leadChips";
import ReplyStatus from "./ReplyStatus";
import FocusedEmail from "./FocusedEmail";
import type { DraftFocus } from "@/lib/rowLinks";
import { call } from "@/lib/api";
import { EmailIcon, LinkIcons, leadLinks, shortDate } from "@/lib/leadInfo";
import { FB_RESULT_LABEL, NOT_FIT_REASONS, REVIEW_LABEL, autoFlagLabel, autoHidden, isNotFit, reasonLabel, touchesText, type Prospect } from "@/lib/prospects";
import { statusTone, type TrackerRow } from "@/lib/tracker";
import { bounceLine } from "@/lib/ui";

export type BounceInfo = { at: string | null; step: number | null; key: string; label: string; code: string | null; real_address: boolean };
export type TrackerLead = Prospect & { reply_status: TrackerRow["reply_status"]; check_back_on: string | null; status?: string; status_label?: string; bounce?: BounceInfo | null; note?: string | null; found_via?: string | null; city?: string | null; stop_channel?: string | null; stop_date?: string | null; stop_note?: string | null };
const TONE = { ok: "ready", warn: "attention", bad: "blocked", info: "info", muted: "neutral" } as const;
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const box = "rounded-lg border border-line bg-card p-3 space-y-2";
const small = "!h-8 !px-3 !text-label";
const errText = (e: unknown) => (e instanceof Error ? e.message : "Could not save");

/** Edit the email on the lead. A different address also clears a Bounced status on the server, so the caller re-reads the lead. */
export function EmailField({ lead, onSaved }: { lead: Pick<TrackerLead, "id" | "email" | "email_source" | "email_manual_at" | "email_typo" | "phone"> & { campaign_id?: string | null }; onSaved: (email: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  async function save(clear = false) {
    const v = clear ? "" : value.trim();
    if (!clear && !EMAIL_SHAPE.test(v)) { setErr("That does not look like an email address."); return; }
    if (!lead.campaign_id) return;
    setBusy(true); setErr(null); setNote(null);
    try {
      const r = await call<{ drafts_updated: number; warning: string | null }>("outreach.lead.set_email", { campaign_id: lead.campaign_id, lead_id: lead.id, email: v });
      setNote([r.drafts_updated > 0 ? `${r.drafts_updated} unsent draft${r.drafts_updated === 1 ? "" : "s"} now go to this address.` : null, r.warning].filter(Boolean).join(" "));
      setEditing(false);
      onSaved(v);
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  return (
    <section className={box} aria-label="Email">
      <h3 className="text-sm font-semibold text-fg">Email</h3>
      {editing ? (
        <div className="flex flex-wrap items-center gap-2">
          <input autoFocus type="email" aria-label="Email address" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void save(); }} placeholder="name@company.com" className={`${FIELD} !w-auto min-w-[200px] flex-1 font-mono`} />
          <Button variant="primary" className={small} loading={busy} onClick={() => void save()}>Save</Button>
          {lead.email && <Button variant="danger" className={small} disabled={busy} onClick={() => { if (confirm("Remove this email address from the lead? Unsent drafts for it are removed too.")) void save(true); }}>Clear email</Button>}
          <Button variant="quiet" className={small} onClick={() => { setEditing(false); setErr(null); }}>Cancel</Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm text-fg2">
          {lead.email ? <span className="font-mono">{lead.email}</span> : <span className="text-muted">No email address</span>}
          {lead.email_source === "manual" && <span className="text-label text-muted">added by you{lead.email_manual_at ? `, ${shortDate(lead.email_manual_at)}` : ""}</span>}
          <Button variant="secondary" className={small} disabled={!lead.campaign_id} onClick={() => { setValue(lead.email ?? ""); setEditing(true); setNote(null); }}>Edit email</Button>
        </div>
      )}
      {lead.phone && <p className="text-sm text-fg2">Phone: <a className="font-mono text-primary hover:underline" href={`tel:${lead.phone}`}>{lead.phone}</a></p>}
      {lead.email_typo && lead.email && <p className="text-label text-amber">Possible typo: <span className="font-mono">{lead.email_typo.domain}</span> looks like <span className="font-mono">{lead.email_typo.suggestion}</span>. Check it; nothing was changed.</p>}
      {err && <p className="text-sm text-red" role="alert">{err}</p>}
      {note && <p className="text-label text-amber">{note}</p>}
    </section>
  );
}

/** Category, city and your own note. City and category are used in the writing and in the fit flags. */
function EditDetails({ lead, onSaved }: { lead: TrackerLead; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState({ category: "", city: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!lead.campaign_id) return null;
  async function save() {
    setBusy(true); setErr(null);
    try { await call("outreach.leads.update", { campaign_id: lead.campaign_id, lead_id: lead.id, ...v }); setEditing(false); onSaved(); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  return (
    <section className={box} aria-label="Details">
      <h3 className="text-sm font-semibold text-fg">Details</h3>
      {editing ? (
        <div className="flex flex-col gap-2">
          {(["category", "city", "note"] as const).map((k) => (
            <label key={k} className="flex flex-col gap-1 text-label text-fg2">{k === "category" ? "Category" : k === "city" ? "City" : "Note"}
              <input className={FIELD} value={v[k]} maxLength={k === "note" ? 500 : 80} onChange={(e) => setV((x) => ({ ...x, [k]: e.target.value }))} />
            </label>
          ))}
          <div className="flex gap-2">
            <Button variant="primary" className={small} loading={busy} onClick={() => void save()}>Save</Button>
            <Button variant="quiet" className={small} onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm text-fg2">
          <span>{[lead.category, lead.city].filter(Boolean).join(" · ") || "No category or city"}</span>
          <Button variant="secondary" className={small} onClick={() => { setV({ category: lead.category ?? "", city: lead.city ?? "", note: lead.note ?? "" }); setEditing(true); }}>Edit details</Button>
        </div>
      )}
      {lead.note && !editing && <p className="text-sm text-fg2 whitespace-pre-wrap break-words">Note: {lead.note}</p>}
      {err && <p className="text-sm text-red" role="alert">{err}</p>}
    </section>
  );
}

/** "I looked at their Facebook page" (Facebook only). */
function FacebookChecked({ lead, onSaved }: { lead: TrackerLead; onSaved: (patch: Record<string, unknown>) => void }) {
  const [result, setResult] = useState<string>(lead.fb_checked?.result ?? "real");
  const [note, setNote] = useState(lead.fb_checked?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!lead.social?.facebook || !lead.campaign_id) return null;
  async function save(clear = false) {
    setBusy(true); setErr(null);
    try {
      const r = await call<{ fb_checked: Prospect["fb_checked"] }>("outreach.lead.fb_checked", { campaign_id: lead.campaign_id, lead_id: lead.id, result: clear ? null : result, note });
      onSaved({ fb_checked: r.fb_checked });
      if (clear) setNote("");
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  return (
    <section className={box} aria-label="Facebook checked">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-fg">Facebook checked</h3>
        {lead.fb_checked ? <span className="text-label text-success">{FB_RESULT_LABEL[lead.fb_checked.result]} on {shortDate(lead.fb_checked.at)}</span> : <span className="text-label text-muted">Not checked yet</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select value={result} onChange={(e) => setResult(e.target.value)} aria-label="What I found" className={`${FIELD} !w-auto`}>
          <option value="real">Real page</option>
          <option value="gone">Page gone</option>
          <option value="not_fit">Not a fit</option>
        </select>
        <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Optional note" aria-label="Note" className={`${FIELD} !w-auto min-w-[140px] flex-1`} />
        <Button variant="primary" className={small} loading={busy} onClick={() => void save()}>{lead.fb_checked ? "Update" : "Mark as checked"}</Button>
        {lead.fb_checked && <Button variant="quiet" className={small} disabled={busy} onClick={() => void save(true)}>Clear</Button>}
      </div>
      {err && <p className="text-sm text-red" role="alert">{err}</p>}
    </section>
  );
}

/** Not a fit: no emails or social messages; nothing is deleted. */
function NotAFit({ lead, patch, onSaved }: { lead: TrackerLead; patch: (p: Record<string, unknown>) => void; onSaved: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  async function set(excluded: boolean, change: { reason?: string; note?: string } = {}) {
    if (!lead.campaign_id) return;
    setErr(null);
    // Unticking a flag the system set itself saves "kept by me", so the next website check does not flag the lead again.
    if (!excluded && autoHidden(lead)) {
      patch({ not_fit_kept: true });
      try { await call("outreach.leads.update", { campaign_id: lead.campaign_id, lead_id: lead.id, not_fit_kept: true }); onSaved(); } catch (e) { patch({ not_fit_kept: false }); setErr(errText(e)); }
      return;
    }
    const reason = excluded ? (change.reason ?? lead.excluded_reason ?? lead.auto_not_fit?.code ?? "other") : undefined;
    const before = { excluded: lead.excluded, excluded_reason: lead.excluded_reason, excluded_note: lead.excluded_note };
    patch({ excluded, ...(reason !== undefined ? { excluded_reason: reason } : {}), ...(change.note !== undefined ? { excluded_note: change.note } : {}) });
    try {
      await call("outreach.leads.update", {
        campaign_id: lead.campaign_id, lead_id: lead.id,
        ...(!!lead.excluded !== excluded ? { excluded } : {}),
        ...(reason !== undefined && (change.reason !== undefined || !lead.excluded) ? { excluded_reason: reason } : {}),
        ...(change.note !== undefined ? { excluded_note: change.note } : {}),
      });
      onSaved();
    } catch (e) { patch(before); setErr(errText(e)); }
  }
  return (
    <section className={box} aria-label="Not a fit">
      <h3 className="text-sm font-semibold text-fg">Not a fit</h3>
      <label className="flex cursor-pointer items-center gap-2 text-sm text-fg2">
        <input type="checkbox" className="accent-primary" checked={isNotFit(lead)} disabled={!lead.campaign_id} onChange={(e) => void set(e.target.checked)} />
        Not a fit (no emails or social messages; nothing is deleted)
      </label>
      {lead.excluded ? (
        <div className="flex flex-wrap gap-2">
          <select aria-label="Reason" className={`${FIELD} !w-auto`} value={lead.excluded_reason ?? "other"} onChange={(e) => void set(true, { reason: e.target.value })}>
            {NOT_FIT_REASONS.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
          </select>
          <input key={lead.id} aria-label="Note" defaultValue={lead.excluded_note ?? ""} maxLength={200} placeholder="Optional note" onBlur={(e) => { if (e.target.value !== (lead.excluded_note ?? "")) void set(true, { note: e.target.value }); }} className={`${FIELD} !w-auto min-w-[160px] flex-1`} />
        </div>
      ) : lead.auto_flag && !lead.not_fit_kept ? (
        <p className="text-label text-amber"><span className="font-semibold">{autoFlagLabel(lead.auto_flag)}.</span> {lead.auto_flag.detail}.</p>
      ) : lead.auto_not_fit ? (
        <p className="text-label text-muted">Flagged by the system: {reasonLabel(lead.auto_not_fit.code) || "Other"}. {lead.auto_not_fit.detail}{autoHidden(lead) ? " Untick to keep this lead; the next website check will not flag it again." : ""}</p>
      ) : lead.not_fit_kept ? <p className="text-label text-muted">Kept by you: the system's own flags no longer hide or skip this lead.</p> : null}
      {err && <p className="text-sm text-red" role="alert">{err}</p>}
    </section>
  );
}

/** One lead in a side panel. Every change re-reads the lead and tells the page to refresh its rows. */
export default function LeadPanel({ leadId, focus, onClose, onChanged }: { leadId: string; focus?: DraftFocus; onClose: () => void; onChanged: () => void }) {
  const [lead, setLead] = useState<TrackerLead | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const dialog = useRef(false);
  const onDialog = useCallback((open: boolean) => { dialog.current = open; }, []);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const l = await call<TrackerLead>("outreach.tracker.lead", { lead_id: leadId });
      if (mine === seq.current) { setLead(l); setErr(null); }
    } catch (e) { if (mine === seq.current) setErr(errText(e)); }
  }, [leadId]);
  useEffect(() => { setLead(null); setNotice(null); void load(); }, [load]);

  const patch = (p: Record<string, unknown>) => setLead((l) => (l ? ({ ...l, ...p } as TrackerLead) : l));
  const changed = () => { void load(); onChanged(); };
  const close = () => { if (!dialog.current && !writing) onClose(); };

  const status = lead?.status_label;
  return (
    <SidePanel open onClose={close} title={lead?.name ?? "Lead"} subtitle={lead ? [lead.category, lead.address].filter(Boolean).join(" · ") : undefined}>
      {!lead && !err && <p className="text-sm text-fg2">Loading…</p>}
      {err && <p className="text-sm text-red" role="alert">{err}</p>}
      {lead && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {status && <StatusChip status={TONE[statusTone(lead.status ?? "")]}>{status}</StatusChip>}
            {lead.is_test && <StatusChip status="neutral">Test</StatusChip>}
            {lead.campaign_id && <Link to={`/outreach/${lead.campaign_id}`} className="text-sm text-primary hover:underline">{lead.campaign_name}</Link>}
            <span className="flex gap-1.5"><EmailIcon email={lead.email} bounced={lead.status === "bounced" || !!lead.bounce} size={13} /><LinkIcons items={leadLinks(lead)} size={13} /></span>
          </div>
          {focus?.email && lead.campaign_id && <FocusedEmail key={`fe-${lead.id}-${focus.email}`} campaignId={lead.campaign_id} leadId={lead.id} step={focus.email} />}
          <ReplyStatus leadId={lead.id} status={lead.reply_status} checkBackOn={lead.check_back_on} said={lead.reply_status === "do_not_contact" ? saidNoText(lead) : null} onChanged={changed} onDialog={onDialog} />
          <EmailField key={`e-${lead.id}`} lead={lead} onSaved={changed} />
          {lead.bounce && (
            <section className={box} aria-label="Bounce">
              <p className="text-sm text-fg">{bounceLine(lead.bounce)}</p>
              {lead.bounce.real_address && <p className="text-sm text-fg2">Address is real. Try phone or Facebook. Email to it stays stopped.</p>}
              {lead.bounce.key === "unknown" && <p className="text-label text-muted">This bounce was recorded before reasons were saved.</p>}
            </section>
          )}
          <section className={box} aria-label="History">
            <h3 className="text-sm font-semibold text-fg">History</h3>
            <p className="text-sm text-fg2">{touchesText(lead) || "Not contacted yet"}{lead.touches?.replied ? " · Replied" : ""}</p>
            <SocialMessages key={`s-${lead.id}`} focusChannel={focus?.channel} lead={lead} emailedOn={lead.emailed_at} order="newest" onChanged={(st) => { patch({ touches: st.summary, social_drafts: st.social_drafts }); onChanged(); }} />
          </section>
          <section className={box} aria-label="Next email draft">
            <h3 className="text-sm font-semibold text-fg">Next email draft</h3>
            <div className="flex flex-wrap items-center gap-2 text-sm text-fg2">
              {lead.review_status ? <StatusChip status={lead.review_status === "ready" ? "ready" : lead.review_status === "blocked" ? "blocked" : "attention"}>{REVIEW_LABEL[lead.review_status]}</StatusChip> : <span className="text-muted">No draft waiting</span>}
              <Button variant="secondary" className={small} disabled={!lead.campaign_id} onClick={() => setWriting(true)}>Write email</Button>
            </div>
            {notice && <p className="text-label text-success">{notice}</p>}
          </section>
          <EditDetails key={`d-${lead.id}`} lead={lead} onSaved={changed} />
          <FacebookChecked key={`fb-${lead.id}`} lead={lead} onSaved={(p) => { patch(p); onChanged(); }} />
          <NotAFit lead={lead} patch={patch} onSaved={onChanged} />
          <FitFlags lead={lead} onSaved={(p) => { patch(p); changed(); }} />
          <OwnerField lead={lead} onSaved={(p) => { patch(p); onChanged(); }} />
          {lead.found_via && (
            <section className={box} aria-label="Added by hand">
              <p className="text-sm text-fg2">Source: {lead.found_via}</p>
            </section>
          )}
          <section className={box} aria-label="Website check">
            <h3 className="text-sm font-semibold text-fg">Website check</h3>
            <SiteDetails lead={lead} />
          </section>
          {writing && lead.campaign_id && (
            <WriteEmailModal
              campaignId={lead.campaign_id}
              lead={{ id: lead.id, name: lead.name, email: lead.email }}
              onClose={() => setWriting(false)}
              onSaved={() => { setWriting(false); setNotice("Draft saved."); changed(); }}
              onEditExisting={() => { setWriting(false); setNotice("This lead already has a draft. Open its campaign to edit it."); }}
            />
          )}
        </>
      )}
    </SidePanel>
  );
}
