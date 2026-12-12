import { useState } from "react";
import { Button, PopUp } from "@/components/ui";
import { FIELD, FIELD_LABEL } from "@/components/ui/field";
import { ApiError, call } from "@/lib/api";

/** Write one email by hand. It is saved as a draft: nothing is sent. */
export default function WriteEmailModal({ campaignId, lead, onClose, onSaved, onEditExisting }: { campaignId: string; lead: { id: string; name: string; email: string | null }; onClose: () => void; onSaved: () => void; onEditExisting: () => void }) {
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [exists, setExists] = useState(false);

  async function save() {
    if (!subject.trim() || !body.trim()) { setErr("Write a subject and a body first."); return; }
    setBusy(true);
    setErr(null);
    setExists(false);
    try {
      await call("outreach.emails.create", { campaign_id: campaignId, lead_id: lead.id, subject: subject.trim(), body_text: body });
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save the draft");
      if (e instanceof ApiError && e.status === 409 && e.code === "draft_exists") setExists(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <PopUp open onClose={onClose} title={`Write email to ${lead.name}`} description={lead.email ? `To ${lead.email}. This saves a draft; nothing is sent.` : "This saves a draft; nothing is sent."} maxWidth="max-w-2xl">
      <form onSubmit={(ev) => { ev.preventDefault(); void save(); }} className="space-y-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="write-email-subject" className={FIELD_LABEL}>Subject</label>
          <input id="write-email-subject" className={FIELD} value={subject} onChange={(e) => setSubject(e.target.value)} autoFocus />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="write-email-body" className={FIELD_LABEL}>Body</label>
          <textarea id="write-email-body" className={`${FIELD} !h-auto py-2`} rows={10} value={body} onChange={(e) => setBody(e.target.value)} />
        </div>
        <p className="text-label text-muted">Don't type the sign-off or opt-out line. They are added automatically when it is sent.</p>
        {err && (
          <div className="text-sm text-red" role="alert">
            <p className="break-words">{err}</p>
            {exists && <button type="button" onClick={onEditExisting} className="mt-1 text-primary hover:underline">Edit the existing draft</button>}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" loading={busy}>Save</Button>
        </div>
      </form>
    </PopUp>
  );
}
