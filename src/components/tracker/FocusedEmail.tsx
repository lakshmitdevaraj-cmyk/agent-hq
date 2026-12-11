import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { StatusChip } from "@/components/ui";
import { call } from "@/lib/api";
import { useLive } from "@/lib/useLive";
import { REVIEW_LABEL } from "@/lib/prospects";

type Email = { id: string; lead_id: string; sequence_position?: number; status: string; review_status?: "ready" | "check" | "blocked" | null; review_reasons?: string[]; subject?: string; body_text?: string; to_email?: string };

/** The email step a row on Today or Follow-ups pointed at, shown at the top of the lead panel. Read only: editing stays on the campaign page. */
export default function FocusedEmail({ campaignId, leadId, step }: { campaignId: string; leadId: string; step: number }) {
  const box = useRef<HTMLElement>(null);
  const live = useLive<Email[]>(`lead-email:${campaignId}:${leadId}`, () => call<Email[]>("outreach.emails.list", { campaign_id: campaignId, lead_id: leadId }));
  const e = live.data?.find((x) => x.lead_id === leadId && x.sequence_position === step);
  useEffect(() => { if (live.data) box.current?.scrollIntoView({ block: "nearest" }); }, [!!live.data, step]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section ref={box} className="space-y-2 rounded-lg border-2 border-primary/60 bg-card p-3" aria-label={`Email ${step}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-fg">Email {step}</h3>
        {e && (e.status === "drafted"
          ? e.review_status && <StatusChip status={e.review_status === "ready" ? "ready" : e.review_status === "blocked" ? "blocked" : "attention"}>{REVIEW_LABEL[e.review_status]}</StatusChip>
          : <StatusChip status="neutral">{e.status}</StatusChip>)}
        <div className="flex-1" />
        <Link to={`/outreach/${campaignId}`} className="text-sm text-primary hover:underline">Edit or mark ready in the campaign</Link>
      </div>
      {!live.data && !live.error && <p className="text-sm text-fg2">Loading…</p>}
      {live.error && <p className="text-sm text-red" role="alert">{live.error}</p>}
      {live.data && !e && <p className="text-sm text-fg2">There is no email {step} for this lead.</p>}
      {e && (
        <>
          {e.to_email && <p className="break-all font-mono text-label text-fg2">To {e.to_email}</p>}
          <p className="break-words text-sm font-semibold text-fg">{e.subject ?? "(no subject)"}</p>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-fg">{e.body_text}</p>
          {e.status === "drafted" && e.review_status !== "ready" && !!e.review_reasons?.length && <ul className="list-disc pl-4 text-label text-amber">{e.review_reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>}
        </>
      )}
    </section>
  );
}
