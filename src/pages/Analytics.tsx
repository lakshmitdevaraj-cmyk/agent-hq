import { useState } from "react";
import { Link } from "react-router-dom";
import { call } from "@/lib/api";
import { usePolling } from "@/lib/usePolling";
import { timeAgo } from "@/lib/utils";
import { pct, weekLabel, splitRows, type Overview } from "@/lib/analytics";
import { Button, DataTable, PageHeader, StatusChip, type Column } from "@/components/ui";
import { Bar, Section, Tile } from "@/components/analytics/parts";

// Analytics: one read (outreach.analytics.overview). Nothing here changes anything.

type NameRow = Overview["by_niche"][number];
type CampaignRow = Overview["campaigns"][number];

const CHANNEL_NAME: Record<string, string> = { email: "Email", facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn" };
const rateText = (r: number | null) => (r === null || r === undefined ? "—" : pct(r, 1));
const num = (n: number | null | undefined) => (n ?? 0).toLocaleString();

const nameCols = (first: string): Column<NameRow>[] => [
  { key: "name", header: first, render: (r) => <span className="font-semibold">{r.name || "—"}</span> },
  { key: "leads", header: "Leads", align: "right", render: (r) => num(r.leads) },
  { key: "sent", header: "Sent", align: "right", render: (r) => num(r.sent) },
  { key: "replied", header: "Replied", align: "right", render: (r) => num(r.replied) },
  { key: "bounced", header: "Bounced", align: "right", render: (r) => num(r.bounced) },
  { key: "rate", header: "Reply rate", align: "right", render: (r) => rateText(r.rate) },
];

export default function Analytics() {
  const [data, setData] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    try {
      setData(await call<Overview>("outreach.analytics.overview"));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load Analytics");
    }
  }
  usePolling(load, 60000, []);

  if (!data) {
    return (
      <>
        <PageHeader title="Analytics" />
        {err ? (
          <div className="glass flex flex-wrap items-center gap-3 p-5 text-sm" role="alert">
            <StatusChip status="blocked">Problem</StatusChip>
            <span className="text-fg2">{err}</span>
            <Button onClick={() => { setErr(null); void load(); }}>Retry</Button>
          </div>
        ) : (
          <div className="glass p-5 text-sm text-fg2" role="status">Loading the numbers...</div>
        )}
      </>
    );
  }

  const t = data.totals;
  const bounceHigh = data.rates.bounce !== null && data.rates.bounce > 0.05;
  const split = splitRows(data.replies_split);
  const splitMax = Math.max(1, ...split.map((r) => r.count));
  const splitTone = { interested: "ok", not_now: "warn", do_not_contact: "bad", replied: "primary" } as const;
  const bounceMax = Math.max(1, ...data.bounce_split.map((r) => r.count));
  const bounceTotal = data.bounce_split.reduce((n, r) => n + r.count, 0);
  const weeks = [...data.by_week].reverse();

  const campaignCols: Column<CampaignRow>[] = [
    { key: "name", header: "Campaign", render: (c) => <Link to={`/outreach/${c.id}`} className="font-semibold text-primary hover:underline">{c.name}</Link> },
    { key: "leads", header: "Leads", align: "right", render: (c) => num(c.leads_imported) },
    { key: "sent", header: "Sent", align: "right", render: (c) => num(c.emails_sent) },
    { key: "del", header: "Delivered", align: "right", render: (c) => num(c.emails_delivered) },
    { key: "bounce", header: "Bounced", align: "right", render: (c) => num(c.emails_bounced) },
    { key: "clicks", header: "Clicks", align: "right", render: (c) => num(c.emails_clicked) },
    { key: "replies", header: "Replies", align: "right", render: (c) => num(c.emails_replied) },
    { key: "created", header: "Created", align: "right", render: (c) => <span className="text-muted">{c.created_at ? timeAgo(c.created_at) : "—"}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Analytics"
        right={err ? (
          <div className="flex items-center gap-2 text-sm text-fg2" role="alert">
            <StatusChip status="attention">Could not refresh</StatusChip>
            <Button onClick={() => void load()}>Retry</Button>
          </div>
        ) : undefined}
      />
      <div className="flex min-w-0 flex-col gap-5">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Tile label="Campaigns" value={num(t.campaigns)} />
          <Tile label="Leads" value={num(t.leads)} />
          <Tile label="Sent" value={num(t.sent)} />
          <Tile label="Delivered" value={num(t.delivered)} />
          <Tile label="Bounced" value={num(t.bounced)} />
          <Tile label="Replies" value={num(t.replies)} />
          <Tile label="Clicks on links in replies" value={num(data.clicks_in_replies)} />
          <Tile label="Calls booked / sent to CRM" value="after P6" muted />
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <Tile label="Delivery rate" value={pct(t.delivered, t.sent)} small={`${num(t.delivered)} of ${num(t.sent)}`} />
          <Tile label="Reply rate" value={pct(t.replies, t.sent)} small={`${num(t.replies)} of ${num(t.sent)}`} />
          <Tile
            label="Bounce rate"
            value={pct(t.bounced, t.sent)}
            small={bounceHigh ? `${num(t.bounced)} of ${num(t.sent)}. Bounce rate is high. Check the lead list before sending more.` : `${num(t.bounced)} of ${num(t.sent)}`}
            tone={bounceHigh ? "warn" : undefined}
          />
        </div>

        <Section title="Reply rate by email step">
          <DataTable
            maxHeight={360}
            rows={data.by_step}
            rowKey={(r) => r.step}
            empty="No emails sent yet."
            columns={[
              { key: "step", header: "Step", render: (r) => `Email ${r.step}` },
              { key: "sent", header: "Sent", align: "right", render: (r) => num(r.sent) },
              { key: "replied", header: "Replied", align: "right", render: (r) => num(r.replied) },
              { key: "rate", header: "Reply rate", align: "right", render: (r) => rateText(r.rate) },
            ]}
          />
        </Section>

        <Section title="By channel" note="Social replies are the ones you marked as replied by hand.">
          <DataTable
            maxHeight={360}
            rows={data.by_channel}
            rowKey={(r) => r.channel}
            empty="Nothing sent yet."
            columns={[
              { key: "channel", header: "Channel", render: (r) => CHANNEL_NAME[r.channel] ?? r.channel },
              { key: "sent", header: "Sent", align: "right", render: (r) => num(r.sent) },
              { key: "replied", header: "Replied", align: "right", render: (r) => num(r.replied) },
            ]}
          />
        </Section>

        <Section title="Replies split" note="These add up to the Replies number above.">
          <ul className="flex flex-col gap-3">
            {split.map((r) => (
              <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 text-sm sm:grid-cols-[200px_minmax(0,1fr)_110px]">
                <span className="text-fg">{r.label}</span>
                <span className="text-right text-fg2 sm:order-3">{num(r.count)} ({r.share})</span>
                <div className="col-span-2 sm:order-2 sm:col-span-1"><Bar percent={(r.count / splitMax) * 100} tone={splitTone[r.key]} /></div>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Bounces split" note="Reason not recorded means bounces from before reasons were saved.">
          {data.bounce_split.length === 0 ? (
            <p className="text-sm text-muted">No bounces.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {data.bounce_split.map((r) => (
                <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 text-sm sm:grid-cols-[200px_minmax(0,1fr)_110px]">
                  <span className="text-fg">
                    {r.label}
                    {/mailbox full/i.test(r.label) || r.key === "mailbox_full" ? <span className="block text-label text-muted">A real address: try phone or Facebook.</span> : null}
                  </span>
                  <span className="text-right text-fg2 sm:order-3">{num(r.count)} ({pct(r.count, bounceTotal)})</span>
                  <div className="col-span-2 sm:order-2 sm:col-span-1"><Bar percent={(r.count / bounceMax) * 100} tone="bad" /></div>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="By niche">
          <DataTable maxHeight={360} rows={data.by_niche} rowKey={(r) => r.name} empty="No niches yet." columns={nameCols("Niche")} />
        </Section>

        <Section title="By area">
          <DataTable maxHeight={360} rows={data.by_area} rowKey={(r) => r.name} empty="No areas yet." columns={nameCols("Area")} />
        </Section>

        <Section title="Week by week">
          <DataTable
            maxHeight={360}
            rows={weeks}
            rowKey={(r) => r.week_start}
            empty="No weeks yet."
            columns={[
              { key: "week", header: "Week", render: (r) => `Week of ${weekLabel(r.week_start)}` },
              { key: "sent", header: "Sent", align: "right", render: (r) => num(r.sent) },
              { key: "replies", header: "Replies", align: "right", render: (r) => num(r.replies) },
              { key: "bounced", header: "Bounced", align: "right", render: (r) => num(r.bounced) },
            ]}
          />
        </Section>

        <Section title="Per campaign">
          <DataTable
            maxHeight={360}
            rows={data.campaigns}
            rowKey={(c) => c.id}
            empty={<>No campaigns yet. <Link to="/outreach" className="text-primary hover:underline">Create one</Link></>}
            columns={campaignCols}
          />
        </Section>
      </div>
    </>
  );
}
