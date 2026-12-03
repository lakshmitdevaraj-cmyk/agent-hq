import { useEffect, useMemo, useRef, useState } from "react";
import { DataTable, SearchBox, Select, StatusChip, type Column, type Status } from "@/components/ui";
import { call } from "@/lib/api";
import { searchRows } from "@/lib/today";
import type { SocialRow } from "@/components/SocialMessages";
import FilterNote from "./FilterNote";

const CHANNEL: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn" };
const REVIEW: Record<string, { text: string; tone: Status }> = {
  ready: { text: "Ready", tone: "ready" },
  check: { text: "Check this", tone: "attention" },
  blocked: { text: "Blocked", tone: "blocked" },
};

/** Every social message of the campaign, in one table. Loaded when the tab is first opened. A click opens the lead. */
export default function SocialTab({ campaignId, leads, reloadKey, onOpenLead, onCount }: { campaignId: string; leads: Array<{ id: string; name: string }>; reloadKey?: number; onOpenLead: (leadId: string) => void; onCount?: (n: number) => void }) {
  const [rows, setRows] = useState<SocialRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [channel, setChannel] = useState("");
  const [status, setStatus] = useState("");
  const [review, setReview] = useState("");
  const countRef = useRef(onCount);
  countRef.current = onCount;

  useEffect(() => {
    let live = true;
    setErr(null);
    call<SocialRow[]>("outreach.social.list", { campaign_id: campaignId })
      .then((r) => { if (live) { setRows(r); countRef.current?.(r.length); } })
      .catch((e) => { if (live) setErr(e instanceof Error ? e.message : "Could not load the social messages"); });
    return () => { live = false; };
  }, [campaignId, reloadKey]);

  const nameOf = useMemo(() => new Map(leads.map((l) => [l.id, l.name])), [leads]);
  const all = rows ?? [];
  const byFilter = all.filter((r) => (!channel || r.channel === channel) && (!status || r.status === status) && (!review || r.review_status === review));
  const shown = searchRows(byFilter, q, (r) => [nameOf.get(r.lead_id), CHANNEL[r.channel], r.channel, ...r.parts.map((p) => p.text)]);
  const active = !!(q || channel || status || review);
  const clear = () => { setQ(""); setChannel(""); setStatus(""); setReview(""); };

  const columns: Column<SocialRow>[] = [
    { key: "business", header: "Business", width: 180, render: (r) => <span className="font-medium">{nameOf.get(r.lead_id) ?? "Unknown business"}</span> },
    { key: "channel", header: "Channel", width: 100, render: (r) => CHANNEL[r.channel] ?? r.channel },
    { key: "status", header: "Status", width: 90, render: (r) => (r.status === "sent" ? "Sent" : "Drafted") },
    { key: "review", header: "Review", width: 110, render: (r) => (r.review_status ? <StatusChip status={REVIEW[r.review_status].tone}>{REVIEW[r.review_status].text}</StatusChip> : <span className="text-muted">Not reviewed</span>) },
    { key: "text", header: "Message", width: 260, render: (r) => <span className="line-clamp-2 whitespace-pre-wrap text-fg2">{r.parts[0]?.text ?? ""}</span> },
  ];

  if (rows === null) return <p className="py-6 text-sm text-muted">{err ?? "Loading…"}</p>;
  if (rows.length === 0) return <p className="py-8 text-center text-sm text-muted">No social messages yet.</p>;
  return (
    <div>
      <div className="mb-2 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
        <SearchBox value={q} onSearch={setQ} placeholder="Search business, channel or message" aria-label="Search social messages" />
        <Select aria-label="Channel" value={channel} onChange={(e) => setChannel(e.target.value)} options={[{ value: "", label: "All channels" }, { value: "facebook", label: "Facebook" }, { value: "instagram", label: "Instagram" }, { value: "linkedin", label: "LinkedIn" }]} />
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: "", label: "All statuses" }, { value: "drafted", label: "Drafted" }, { value: "sent", label: "Sent" }]} />
        <Select aria-label="Review" value={review} onChange={(e) => setReview(e.target.value)} options={[{ value: "", label: "All reviews" }, { value: "ready", label: "Ready" }, { value: "check", label: "Check this" }, { value: "blocked", label: "Blocked" }]} />
      </div>
      <FilterNote shown={shown.length} total={all.length} active={active} noun="social messages" onClear={clear} />
      {shown.length > 0 && (
        <div className="mt-2">
          <DataTable columns={columns} rows={shown} rowKey={(r) => r.id} onRowClick={(r) => onOpenLead(r.lead_id)} />
        </div>
      )}
    </div>
  );
}
