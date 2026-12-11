import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { call } from "@/lib/api";
import { useLive } from "@/lib/useLive";
import { timeAgo } from "@/lib/utils";
import { planGroups, isQuiet, approvalPath, todayTiles, type TodayTilesIn } from "@/lib/today";
import { Button, StatusChip, PageHeader } from "@/components/ui";
import { isRowClick, planRowPath, socialRowPath } from "@/lib/rowLinks";

// Today: what needs you right now. One call (outreach.today); nothing here sends, approves or changes anything.
// The Approve button only opens the existing approve page.

type PlanRow = { email_id: string; campaign_id: string; campaign_name: string; lead_id: string; business: string; step: number | string; kind?: string; reason?: string };
type SocialDraft = { record_id: string; campaign_id: string; lead_id: string; channel: string; step_key: string; label: string; body: string; url: string | null; business: string; campaign_name?: string | null };
type TodayData = {
  day: string;
  time_zone: string;
  replies: { waiting: number; items: Array<{ id: string; lead_id: string; campaign_id: string; business: string; from: string; subject: string; received_at: string }> };
  forms?: Array<{ id: string; lead_id: string; business: string | null; subject: string; received_at: string }>;
  followups: { email_due: number; social_due: number; overdue: number };
  tiles: TodayTilesIn;
  plan: {
    day: string; working_day: boolean; reason: string | null; limit: number; sent_today: number; room: number; postal_address_missing: boolean;
    ready: PlanRow[]; ready_count: number; not_ready: PlanRow[]; not_ready_count: number; blocked: PlanRow[]; blocked_count: number;
  };
  social: { by_channel: Record<string, { drafts: number; ready: number }>; ready: SocialDraft[] };
  approvals: Array<{ id: string; kind: "send_plan" | "mark_ready"; count: number; day: string; requested_by: string; expires_at: string }>;
  alerts: Array<{ kind: string; level: "warn" | "bad"; text: string; link?: string }>;
};

const CHANNELS: Array<[string, string]> = [["facebook", "Facebook"], ["instagram", "Instagram"], ["linkedin", "LinkedIn"]];
const channelName = (c: string) => CHANNELS.find(([k]) => k === c)?.[1] ?? c;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="glass flex min-w-0 flex-col gap-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[18px] font-semibold text-fg">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function Tile({ label, value, to, small }: { label: string; value: ReactNode; to?: string; small?: ReactNode }) {
  const body = (
    <>
      <div className="text-sm text-fg2">{label}</div>
      <div className="mt-1 text-[32px] font-bold leading-tight text-fg">{value}</div>
      {small && <div className="mt-1 text-label text-muted">{small}</div>}
    </>
  );
  const cls = "glass block min-w-0 p-4";
  return to ? <Link to={to} className={`${cls} glass-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60`}>{body}</Link> : <div className={cls}>{body}</div>;
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setDone(false), 2000);
    } catch { /* clipboard blocked: leave the label as Copy */ }
  }
  return <Button onClick={copy} className="shrink-0">{done ? "Copied" : "Copy"}</Button>;
}

export default function Today() {
  const navigate = useNavigate();
  const live = useLive<TodayData>("today", () => call<TodayData>("outreach.today"));
  const data = live.data ?? null;
  const err = live.error;
  const load = live.reload;
  const setErr = (_: string | null) => undefined; // the error clears when the next load answers

  if (!data) {
    return (
      <>
        <PageHeader title="Today" />
        {err ? (
          <div className="glass flex flex-wrap items-center gap-3 p-5 text-sm" role="alert">
            <StatusChip status="blocked">Problem</StatusChip>
            <span className="text-fg2">{err}</span>
            <Button onClick={() => { setErr(null); void load(); }}>Retry</Button>
          </div>
        ) : (
          <div className="glass p-5 text-sm text-fg2" role="status">Loading today's numbers...</div>
        )}
      </>
    );
  }

  const t = data;
  const groups = planGroups(t.plan);
  const quiet = isQuiet(t);

  return (
    <>
      <PageHeader
        title="Today"
        right={err ? (
          <div className="flex items-center gap-2 text-sm text-fg2" role="alert">
            <StatusChip status="attention">Could not refresh</StatusChip>
            <Button onClick={() => void load()}>Retry</Button>
          </div>
        ) : undefined}
      />
      <div className="flex min-w-0 flex-col gap-5">
        {t.alerts.length > 0 && (
          <section aria-label="Alerts" className="glass p-4">
            <ul className="flex flex-col gap-2">
              {t.alerts.map((a, i) => (
                <li key={`${a.kind}-${i}`} className="flex flex-wrap items-center gap-3 text-sm">
                  <StatusChip status={a.level === "bad" ? "blocked" : "attention"}>{a.level === "bad" ? "Problem" : "Check"}</StatusChip>
                  <span className="min-w-0 flex-1 text-fg">{a.text}</span>
                  {a.link && <Link to={a.link} className="font-semibold text-primary hover:underline">Open</Link>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {t.approvals.length > 0 && (
          <Section title="Waiting for your approval">
            <ul className="flex flex-col gap-2">
              {t.approvals.map((a) => {
                const path = approvalPath(a.id);
                const text = a.kind === "mark_ready"
                  ? `Mark ${plural(a.count, "draft", "drafts")} ready, asked for by ${a.requested_by}`
                  : `Send plan for ${a.day}: ${plural(a.count, "email", "emails")}, asked for by ${a.requested_by}`;
                return (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 text-fg">{text}</span>
                    {path && <Button variant="primary" onClick={() => window.location.assign(path)}>Approve</Button>}
                  </li>
                );
              })}
            </ul>
          </Section>
        )}

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {todayTiles(t.tiles).map((k) => (
            <Tile key={k.name} label={k.name} value={k.text ?? k.value} to={k.to} small={k.small ?? undefined} />
          ))}
        </div>

        {quiet && <p className="glass p-5 text-sm text-fg2">Nothing is waiting. You are all caught up.</p>}

        {t.replies.waiting > 0 && (
          <Section title="Replies waiting">
            <ul className="flex flex-col divide-y divide-line">
              {t.replies.items.map((r) => (
                <li key={r.id}>
                  <Link to="/inbox" className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm hover:bg-inset">
                    <span className="min-w-0"><span className="font-semibold text-fg">{r.business}</span> <span className="text-fg2">{r.subject}</span></span>
                    <span className="text-label text-muted">{timeAgo(r.received_at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
            {t.replies.waiting > t.replies.items.length && <p className="text-sm text-fg2">and {t.replies.waiting - t.replies.items.length} more</p>}
          </Section>
        )}

        {(t.forms?.length ?? 0) > 0 && (
          <Section title="Forms filled in" right={<span className="text-sm text-fg2">Last 7 days</span>}>
            <ul className="flex flex-col divide-y divide-line">
              {t.forms!.map((f) => (
                <li key={f.id}>
                  <Link to={`/leads?lead=${encodeURIComponent(f.lead_id)}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm hover:bg-inset">
                    <span className="min-w-0"><span className="font-semibold text-fg">{f.business}</span> <span className="text-fg2">{f.subject}</span></span>
                    <span className="text-label text-muted">{timeAgo(f.received_at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        )}

        <Section
          title="Today's send plan"
          right={<span className="text-sm text-fg2">Sent today: {t.plan.sent_today} of {t.plan.limit}</span>}
        >
          {!t.plan.working_day && t.plan.reason && (
            <p className="rounded-lg border border-line bg-inset p-3 text-sm text-amber-300">{t.plan.reason}</p>
          )}
          {t.plan.postal_address_missing && (
            <p className="rounded-lg border border-line bg-inset p-3 text-sm text-amber-300">The postal address is not set, so emails cannot go out until it is added in Settings.</p>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {groups.map((g) => {
              const showReason = g.id !== "ready";
              return (
                <div key={g.id} className="flex min-w-0 flex-col gap-2 rounded-lg border border-line bg-card p-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-fg">{g.label}</h3>
                    <StatusChip status={g.tone === "ok" ? "ready" : g.tone === "warn" ? "attention" : "blocked"}>{g.count}</StatusChip>
                  </div>
                  {g.items.length === 0 ? (
                    <p className="text-sm text-muted">None</p>
                  ) : (
                    <ul className="flex flex-col divide-y divide-line">
                      {(g.items as PlanRow[]).map((r) => (
                        <li key={r.email_id}>
                          <Link to={planRowPath(r)} className="block py-2 text-sm hover:bg-inset">
                            <div className="truncate font-semibold text-fg">{r.business}</div>
                            <div className="text-label text-fg2">{[`step ${r.step}`, r.campaign_name].filter(Boolean).join(", ")}</div>
                            {showReason && r.reason && <div className="text-label text-fg">{r.reason}</div>}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                  {g.more > 0 && <p className="text-sm text-fg2">and {g.more} more</p>}
                </div>
              );
            })}
          </div>
        </Section>

        <Section title="Social messages by channel">
          <ul className="flex flex-col divide-y divide-line">
            {CHANNELS.map(([k, label]) => {
              const c = t.social.by_channel[k] ?? { drafts: 0, ready: 0 };
              return (
                <li key={k} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="text-fg">{label}</span>
                  <span className="text-fg2">{plural(c.drafts, "draft", "drafts")}, {c.ready} ready</span>
                </li>
              );
            })}
          </ul>
          {t.social.ready.length > 0 && (
            <ul className="flex flex-col gap-3">
              {t.social.ready.map((d) => (
                <li key={d.record_id} onClick={(e) => { if (isRowClick(e.target, window.getSelection()?.toString() ?? "")) navigate(socialRowPath(d)); }} className="flex cursor-pointer flex-wrap items-start justify-between gap-3 rounded-lg border border-line bg-card p-3 hover:bg-inset">
                  <div className="min-w-0 flex-1 basis-64">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <Link to={socialRowPath(d)} className="font-semibold text-fg hover:underline">{d.business}</Link>
                      <StatusChip status="neutral">{channelName(d.channel)}</StatusChip>
                      {d.campaign_name && <span className="text-label text-fg2">{d.campaign_name}</span>}
                    </div>
                    <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-fg2">{d.body}</p>
                  </div>
                  <CopyButton text={d.body} />
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}
