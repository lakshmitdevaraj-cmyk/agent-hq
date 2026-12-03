import { mergeRecent, noteDeleted } from "@/lib/recent";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Plus,
  Target,
  Search,
  MapPin,
  Trash2,
  AlertCircle,
  Mail,
  MousePointerClick,
  MessageSquare,
  Users,
  Sparkles,
  Archive,
  ArchiveRestore,
} from "lucide-react";
import PageHeader from "@/components/PageHeader";
import GlassCard from "@/components/GlassCard";
import OutreachWizard from "@/components/OutreachWizard";
import OnboardingWizard from "@/components/OnboardingWizard";
import WebhookSetupCard from "@/components/WebhookSetupCard";
import SkillViewerModal from "@/components/SkillViewerModal";
import AnimatedNumber from "@/components/AnimatedNumber";
import { call, resumeDueJobs } from "@/lib/api";
import { Button, SearchBox, Select, StatusChip, makeLatest } from "@/components/ui";
import { OUTREACH_FILTERS, OUTREACH_SORTS, outreachParams } from "@/lib/today";
import { timeAgo } from "@/lib/utils";
import outreachSkillMd from "../../skills/mission-control-outreach.md?raw";

type Campaign = {
  id: string;
  name: string;
  query: string;
  description?: string;
  structured_query: { location: string; searchTerms: string[]; maxResults: number } | null;
  status: "draft" | "searching" | "ready" | "sending" | "completed" | "failed";
  total_leads_found: number;
  leads_imported: number;
  emails_generated: number;
  emails_sent: number;
  emails_delivered: number;
  emails_bounced: number;
  emails_clicked: number;
  emails_replied: number;
  created_at: string;
  updated_at: string;
  archived_at?: string;
};

type ConfigStatus = Record<string, { configured: boolean }>;

const STATUS_COLORS: Record<Campaign["status"], string> = {
  draft: "bg-fg/10 border-line text-fg2",
  searching: "tag-warn",
  ready: "tag-ok",
  sending: "tag-warn",
  completed: "tag-ok",
  failed: "tag-bad",
};

export default function Outreach() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [skillOpen, setSkillOpen] = useState(false);
  const [config, setConfig] = useState<ConfigStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState("newest");
  const [note, setNote] = useState<string | null>(null);
  const latest = useRef(makeLatest()).current;
  const view = useRef({ q, filter, sort });
  view.current = { q, filter, sort };

  // Jobs paused on Gemini's daily limit continue by themselves once the reset time has passed (checked when the dashboard opens).
  useEffect(() => { void resumeDueJobs().catch(() => undefined); }, []);

  // The key banner reads config.status once on load; searching and filtering reload only the list.
  useEffect(() => {
    void loadConfig();
  }, []);

  useEffect(() => {
    void loadList();
  }, [q, filter, sort]);

  // Auto-pop onboarding once per browser if any outreach-relevant key is missing.
  // Mirrors the pattern Voice page uses: the feature that needs the key
  // triggers the ask, not the whole app.
  useEffect(() => {
    if (!loaded || !config) return;
    if (localStorage.getItem("agent_hq_outreach_onboarding_dismissed") === "1") return;
    const missing = ["gemini", "apify", "agentmail"].some((k) => !config[k]?.configured);
    if (missing) setOnboardingOpen(true);
  }, [loaded, config]);

  function closeOnboarding() {
    localStorage.setItem("agent_hq_outreach_onboarding_dismissed", "1");
    setOnboardingOpen(false);
    void loadConfig();
    void loadList();
  }

  async function loadConfig() {
    try {
      setConfig(await call<ConfigStatus>("config.status"));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load");
    }
  }

  // Asks the server for the list with the current search, filter and sort. An answer that arrives late is ignored.
  async function loadList() {
    const isLatest = latest();
    const v = view.current;
    try {
      const list = await call<Campaign[]>("outreach.campaign.list", outreachParams(v));
      if (!isLatest()) return;
      const plain = !v.q.trim() && !v.filter && v.sort === "newest";
      setCampaigns(plain ? mergeRecent("campaign", list) : list);
      setErr(null);
    } catch (e) {
      if (!isLatest()) return;
      setErr(e instanceof Error ? e.message : "Failed to load");
    } finally {
      if (isLatest()) setLoaded(true);
    }
  }

  async function setArchived(c: Campaign, archive: boolean) {
    try {
      await call(archive ? "outreach.campaign.archive" : "outreach.campaign.unarchive", { id: c.id });
      setNote(archive ? "Archived. Find it under the Archived filter" : "Unarchived.");
      await loadList();
    } catch (e) {
      setNote(e instanceof Error ? e.message : archive ? "Archive failed" : "Unarchive failed");
    }
  }

  function clearView() {
    setQ("");
    setFilter("");
    setSort("newest");
  }

  async function removeCampaign(id: string, name: string) {
    if (!confirm(`Delete campaign "${name}"?\n\nThis permanently deletes all its leads and its unsent drafts. Emails that were already sent are kept as history. This cannot be undone.`)) return;
    try {
      await call("outreach.campaign.delete", { id });
      noteDeleted("campaign", id);
      setCampaigns((prev) => prev.filter((c) => c.id !== id));
    } catch (e) {
      alert(e instanceof Error ? e.message : "Delete failed");
    }
  }

  const missingKeys: string[] = [];
  if (config && !config.gemini?.configured) missingKeys.push("Gemini");
  if (config && !config.apify?.configured) missingKeys.push("Apify");
  if (config && !config.agentmail?.configured) missingKeys.push("AgentMail");

  const narrowed = q.trim() !== "" || filter !== "";
  const empty = loaded && campaigns.length === 0 && !narrowed;
  const noMatch = loaded && campaigns.length === 0 && narrowed;

  // Aggregate "flywheel" counters across all campaigns.
  const totals = campaigns.reduce(
    (acc, c) => {
      acc.leads += c.leads_imported ?? 0;
      acc.emails += c.emails_sent ?? 0;
      acc.clicks += c.emails_clicked ?? 0;
      acc.replies += c.emails_replied ?? 0;
      return acc;
    },
    { leads: 0, emails: 0, clicks: 0, replies: 0 },
  );

  return (
    <>
      <PageHeader
        title="Outreach"
        subtitle="Describe your ICP in one sentence. Your agent finds real businesses, drafts personalised emails, sends from its own inbox, and routes replies back to your kanban."
        right={
          <div className="flex items-center gap-2">
            <button
              onClick={() => setSkillOpen(true)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-accent/25 to-primary/25 border border-accent/50 text-fg hover:border-accent/80 transition font-bold "
            >
              <Sparkles size={16} strokeWidth={2.5} /> Teach Your Agent
            </button>
            <button
              onClick={() => setWizardOpen(true)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary/20 border border-primary/40 text-primary hover:bg-primary/30 transition font-bold "
            >
              <Plus size={16} /> New campaign
            </button>
          </div>
        }
      />

      {/* Missing-keys nudge */}
      {loaded && missingKeys.length > 0 && (
        <GlassCard className="mb-5 bg-gradient-to-br from-accent/[0.08] to-primary/[0.08] border-accent/30">
          <div className="flex items-center gap-4">
            <div className="w-10 h-10 rounded-xl bg-accent/20 border border-accent/40 flex items-center justify-center shrink-0">
              <AlertCircle size={18} className="text-accent" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm text-fg font-semibold mb-0.5">
                Connect {missingKeys.join(" + ")} to unlock the full flywheel
              </p>
              <p className="text-xs text-fg2">
                Gemini powers the preview. Apify scrapes leads. AgentMail sends &amp; tracks. All free tier.
              </p>
            </div>
            <Link
              to="/settings"
              className="shrink-0 px-4 py-2 rounded-lg bg-primary/25 hover:bg-primary/35 border border-primary/50 text-primary text-xs font-bold transition"
            >
              Open Settings →
            </Link>
          </div>
        </GlassCard>
      )}

      {err && (
        <GlassCard className="mb-5 border-red-500/40 bg-red-500/10">
          <div className="flex items-center gap-3 text-red-200">
            <AlertCircle size={18} />
            <span className="text-sm font-medium">{err}</span>
          </div>
        </GlassCard>
      )}

      {/* Webhook setup — shows only if keys are all set and webhook isn't live yet */}
      {loaded && missingKeys.length === 0 && <WebhookSetupCard />}

      {/* Flywheel stats */}
      {loaded && campaigns.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
          <StatCard icon={<Users size={18} />} label="Leads" value={totals.leads} tint="primary" />
          <StatCard icon={<Mail size={18} />} label="Emails sent" value={totals.emails} tint="purple" />
          <StatCard icon={<MousePointerClick size={18} />} label="Clicks" value={totals.clicks} tint="accent" />
          <StatCard icon={<MessageSquare size={18} />} label="Replies" value={totals.replies} tint="green" />
        </div>
      )}

      {/* Search, quick filters, sort */}
      {(loaded && (campaigns.length > 0 || narrowed)) && (
        <div className="mb-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_200px] gap-3">
            <SearchBox
              value={q}
              onSearch={setQ}
              placeholder="Search by name, niche or area"
              aria-label="Search campaigns"
            />
            <Select
              aria-label="Sort campaigns"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              options={OUTREACH_SORTS.map((o) => ({ value: o.id, label: o.label }))}
            />
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Quick filters">
            {OUTREACH_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                aria-pressed={filter === f.id}
                className={`h-8 px-3 rounded-full border text-label transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${
                  filter === f.id ? "border-primary/50 bg-primary/15 text-primary font-semibold" : "border-line text-fg2 hover:bg-inset"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <p className="text-label text-muted" aria-live="polite">
            Showing {campaigns.length} {campaigns.length === 1 ? "campaign" : "campaigns"}
            {note && <span className="ml-3 text-fg2">{note}</span>}
          </p>
        </div>
      )}

      {noMatch && (
        <GlassCard className="text-center py-10">
          <p className="text-sm text-fg2 mb-4">No campaigns match</p>
          <Button onClick={clearView}>Clear</Button>
        </GlassCard>
      )}

      {/* Campaigns list */}
      {empty && (
        <GlassCard className="text-center py-16 bg-gradient-to-br from-primary/[0.04] to-primary/[0.04] border-line">
          <div className="w-16 h-16 rounded-2xl bg-primary/15 border border-primary/30 flex items-center justify-center mx-auto mb-5">
            <Target size={28} className="text-primary" />
          </div>
          <h3 className="font-display text-2xl font-bold text-fg mb-2">Your first campaign in one sentence.</h3>
          <p className="text-sm text-fg2 max-w-md mx-auto mb-6">
            Type "dental clinics in Austin, 4-star+" and your agent turns it into a list of real prospects,
            personalised drafts, and a live send from its own inbox.
          </p>
          <button
            onClick={() => setWizardOpen(true)}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-primary text-on-solid font-display font-black text-sm hover:bg-primary/90 transition"
          >
            <Sparkles size={14} /> Describe your ICP
          </button>
        </GlassCard>
      )}

      {!empty && !noMatch && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {campaigns.map((c) => (
            <GlassCard key={c.id} hover className="bg-gradient-to-br from-fg/[0.02] to-fg/[0.005] !p-0">
              <div className="flex items-start gap-5 p-6">
                <Link to={`/outreach/${c.id}`} className="w-12 h-12 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center shrink-0 hover:border-primary/60 transition">
                  <Target size={20} className="text-primary" />
                </Link>

                <Link to={`/outreach/${c.id}`} className="flex-1 min-w-0 space-y-2 hover:text-fg">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-display text-base font-bold text-fg truncate">{c.name}</h3>
                    <span
                      className={`px-2 py-0.5 rounded-full border text-label font-mono font-bold ${STATUS_COLORS[c.status]}`}
                    >
                      {c.status}
                    </span>
                    {c.archived_at && <StatusChip status="neutral">Archived</StatusChip>}
                  </div>

                  {c.description && (
                    <p className="text-xs text-muted">{c.description}</p>
                  )}

                  <p className="text-sm text-fg2 italic line-clamp-2">"{c.query}"</p>

                  {c.structured_query && (
                    <div className="flex flex-wrap gap-1.5 items-center">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-primary/10 border border-primary/25 text-primary text-label font-mono">
                        <MapPin size={10} /> {c.structured_query.location}
                      </span>
                      {c.structured_query.searchTerms.slice(0, 3).map((t, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-fg/5 border border-line text-fg2 text-label font-mono"
                        >
                          <Search size={10} /> {t}
                        </span>
                      ))}
                      {c.structured_query.searchTerms.length > 3 && (
                        <span className="text-label text-muted font-mono">
                          +{c.structured_query.searchTerms.length - 3}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label text-muted font-mono pt-1">
                    <span>{c.leads_imported} leads</span>
                    <span>·</span>
                    <span>{c.emails_sent} sent</span>
                    <span>·</span>
                    <span>{c.emails_replied} replied</span>
                    <span>·</span>
                    <span>{timeAgo(c.created_at)}</span>
                  </div>
                </Link>

                <div className="flex items-center gap-2 shrink-0">
                  <Link
                    to={`/outreach/${c.id}`}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary/15 hover:bg-primary/25 border border-primary/40 text-primary text-xs font-bold transition"
                  >
                    Open →
                  </Link>
                  <Button
                    variant="quiet"
                    onClick={() => void setArchived(c, !c.archived_at)}
                    className="!h-9 !px-3 text-xs"
                  >
                    {c.archived_at ? <ArchiveRestore size={12} /> : <Archive size={12} />}
                    {c.archived_at ? "Unarchive" : "Archive"}
                  </Button>
                  <button
                    onClick={() => removeCampaign(c.id, c.name)}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 text-xs font-semibold transition"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            </GlassCard>
          ))}
        </div>
      )}

      <OutreachWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onCreated={() => void loadList()}
      />

      <OnboardingWizard
        open={onboardingOpen}
        onClose={closeOnboarding}
        onlyMissing
        onComplete={() => { void loadConfig(); void loadList(); }}
      />

      <SkillViewerModal
        open={skillOpen}
        onClose={() => setSkillOpen(false)}
        title="Outreach Skill — ICP to leads to sends to tracked replies"
        description="Paste this into your OpenClaw, Claude Code, Hermes, or any agent runtime. It teaches your agent to drive the whole machine: NL preview → Apify scrape → email enrichment → Gemini drafts → AgentMail send → reply loop. Two hard approval gates baked in."
        skillMarkdown={outreachSkillMd}
      />
    </>
  );
}

function StatCard({
  icon,
  label,
  value,
  tint,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  tint: "primary" | "purple" | "accent" | "green";
}) {
  const tints: Record<typeof tint, string> = {
    primary: "from-primary/15 to-primary/5 border-primary/25 text-primary",
    purple: "from-primary/15 to-primary/5 border-primary/25 text-primary",
    accent: "from-accent/15 to-accent/5 border-accent/25 text-accent",
    green: "from-green-500/15 to-green-500/5 border-green-500/25 text-green-300",
  };
  return (
    <div className={`rounded-xl p-4 bg-gradient-to-br ${tints[tint]} border`}>
      <div className="flex items-center gap-2 mb-2 opacity-90">{icon}</div>
      <div className="font-display text-2xl font-black text-fg ">
        <AnimatedNumber value={value} />
      </div>
      <div className="text-label text-muted font-medium mt-0.5">{label}</div>
    </div>
  );
}
