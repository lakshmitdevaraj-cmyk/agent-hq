import { useEffect, useState } from "react";
import { Button, Input, PopUp, Select } from "@/components/ui";
import { ApiError, call } from "@/lib/api";
import { checkBackDefault, type TrackerRow } from "@/lib/tracker";
import { plainDate } from "@/lib/ui";

type Status = NonNullable<TrackerRow["reply_status"]>;
const CHOICES: Array<{ value: Status; label: string }> = [
  { value: "interested", label: "Interested" },
  { value: "not_now", label: "Not now" },
  { value: "do_not_contact", label: "Do not contact" },
  { value: "replied", label: "Replied" },
];
const SAYS = "Interested = wants to talk, stopped for cold outreach · Not now = stopped, shows in Follow-ups on the check-back date · Do not contact = never contacted again · Replied = not sorted yet.";

const message = (e: unknown): string => (e instanceof ApiError || e instanceof Error ? e.message : "Could not save");

/** Where this lead stands after they answered. Always changeable, also to undo a Do not contact. Nothing here sends anything. */
export default function ReplyStatus({ leadId, status, checkBackOn, said, onChanged, onDialog }: { said?: string | null; leadId: string; status: TrackerRow["reply_status"]; checkBackOn: string | null; onChanged: () => void; onDialog?: (open: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [asking, setAsking] = useState(false); // the date field for "Not now"
  const [date, setDate] = useState(checkBackOn ?? checkBackDefault());
  const [confirm, setConfirm] = useState(false);
  const [where, setWhere] = useState("");
  const [whereNote, setWhereNote] = useState("");
  useEffect(() => onDialog?.(confirm), [confirm, onDialog]);
  useEffect(() => { setDate(checkBackOn ?? checkBackDefault()); setAsking(false); }, [leadId, checkBackOn]);

  async function set(next: Status, check_back_on?: string) {
    setBusy(true); setErr(null); setNote(null);
    try {
      const r = await call<{ drafts_removed?: number }>("outreach.lead.reply_status", { lead_id: leadId, status: next, ...(check_back_on ? { check_back_on } : {}), ...(next === "do_not_contact" ? { stop_channel: where, stop_note: whereNote } : {}) });
      if (next === "do_not_contact") setNote(`${r?.drafts_removed ?? 0} unsent draft${r?.drafts_removed === 1 ? "" : "s"} removed.`);
      setAsking(false); setConfirm(false);
      onChanged();
    } catch (e) { setErr(message(e)); setConfirm(false); } finally { setBusy(false); }
  }
  function choose(s: Status) {
    if (s === "not_now") { setAsking(true); setDate(checkBackOn ?? checkBackDefault()); return; }
    if (s === "do_not_contact") { setConfirm(true); return; }
    void set(s);
  }

  return (
    <section className="space-y-2 rounded-lg border border-line bg-card p-3" aria-label="Reply status">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-fg">Reply status</h3>
        <span className="text-label text-muted">{status ? CHOICES.find((c) => c.value === status)?.label : "Not sorted"}</span>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Set reply status">
        {CHOICES.map((c) => (
          <Button key={c.value} variant={status === c.value ? "primary" : "secondary"} className="!h-9 !px-3" aria-pressed={status === c.value} disabled={busy} onClick={() => choose(c.value)}>{c.label}</Button>
        ))}
      </div>
      {asking && (
        <div className="flex flex-wrap items-end gap-2">
          <Input type="date" label="Check back on" value={date} onChange={(e) => setDate(e.target.value)} className="!w-44" />
          <Button variant="primary" loading={busy} disabled={!date} onClick={() => void set("not_now", date)}>Save</Button>
          <Button variant="quiet" onClick={() => setAsking(false)}>Cancel</Button>
        </div>
      )}
      {status === "not_now" && !asking && (
        <p className="text-sm text-fg2">Check back on {plainDate(checkBackOn) || "the date the system chose"}. <button type="button" className="text-primary hover:underline" onClick={() => choose("not_now")}>Change the date</button></p>
      )}
      {said && <p className="text-sm text-fg2">{said}</p>}
      <p className="text-label text-muted">{SAYS}</p>
      {note && <p className="text-label text-fg2">{note}</p>}
      {err && <p className="text-sm text-red" role="alert">{err}</p>}
      <PopUp open={confirm} onClose={() => setConfirm(false)} title="Do not contact this lead?" maxWidth="max-w-md">
        <p className="text-sm text-fg2">This stops all email and social messages to this lead and removes its unsent drafts. You can undo it later.</p>
        <div className="mt-3 flex flex-col gap-2">
          <Select label="Where did they say no?" value={where} onChange={(e) => setWhere(e.target.value)} options={[{ value: "", label: "Not sure" }, { value: "email", label: "Email" }, { value: "facebook", label: "Facebook" }, { value: "instagram", label: "Instagram" }, { value: "linkedin", label: "LinkedIn" }, { value: "phone", label: "Phone" }]} />
          <Input label="Note (optional)" value={whereNote} maxLength={300} onChange={(e) => setWhereNote(e.target.value)} />
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setConfirm(false)}>Cancel</Button>
          <Button variant="danger" loading={busy} onClick={() => void set("do_not_contact")}>Do not contact</Button>
        </div>
      </PopUp>
    </section>
  );
}
