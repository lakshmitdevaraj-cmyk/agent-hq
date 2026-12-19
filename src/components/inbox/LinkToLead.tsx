import { useRef, useState } from "react";
import { Button, makeLatest } from "@/components/ui";
import { call } from "@/lib/api";

type Lead = { id: string; name: string; campaign_name?: string | null; email?: string | null };

/** An unmatched reply: find the lead it came from and link it. The same rules as a matched reply then run. */
export default function LinkToLead({ replyId, onLinked }: { replyId: string; onLinked: () => unknown }) {
  const [q, setQ] = useState("");
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const latest = useRef(makeLatest());
  const fail = (e: unknown) => setErr(e instanceof Error ? e.message : "Something went wrong. Try again.");

  async function search(next: string) {
    setQ(next); setErr(null);
    const isLatest = latest.current();
    if (next.trim().length < 2) return setLeads(null);
    try { const found = await call<{ leads: Lead[] }>("outreach.search", { q: next.trim(), limit: 8 }); if (isLatest()) setLeads(found.leads); } catch (e) { if (isLatest()) fail(e); }
  }
  async function link(lead: Lead) {
    if (!confirm(`Link this reply to ${lead.name}? The usual reply rules will run: follow-ups stop, and a clear "no" marks the lead do-not-contact.`)) return;
    setBusy(true); setErr(null);
    try { await call("outreach.replies.link", { id: replyId, lead_id: lead.id }); await onLinked(); } catch (e) { fail(e); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-2">
      <p className="text-sm text-fg2">This reply is not matched to a lead, so it cannot be sorted.</p>
      <label className="block text-sm font-semibold text-fg">Link to a lead
        <input type="search" value={q} onChange={(e) => void search(e.target.value)} placeholder="Search name, email or phone"
          className="mt-1 block w-full max-w-md rounded-lg border border-line bg-card px-3 py-1.5 text-sm font-normal text-fg placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60" />
      </label>
      {err && <p role="alert" className="text-sm text-bad">{err}</p>}
      {leads && (leads.length === 0 ? <p className="text-sm text-muted">No lead found.</p> : (
        <ul className="max-w-md divide-y divide-line rounded-lg border border-line">
          {leads.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 break-words text-fg">{l.name}<span className="block text-label text-muted">{[l.campaign_name, l.email].filter(Boolean).join(" · ")}</span></span>
              <Button variant="secondary" disabled={busy} onClick={() => void link(l)}>Link</Button>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}
