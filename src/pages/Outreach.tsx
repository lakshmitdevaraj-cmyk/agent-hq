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
  Sparkles,
  Archive,
  ArchiveRestore,
} from "lucide-react";
import PageHeader from "@/components/PageHeader";
import GlassCard from "@/components/GlassCard";
import OutreachWizard from "@/components/OutreachWizard";
import OnboardingWizard from "@/components/OnboardingWizard";
import WebhookSetupCard from "@/components/WebhookSetupCard";
import AnimatedNumber from "@/components/AnimatedNumber";
import { call, resumeDueJobs } from "@/lib/api";
import { Button, SearchBox, Select, StatusChip, makeLatest } from "@/components/ui";
import { OUTREACH_FILTERS, OUTREACH_SORTS, outreachParams, outreachTiles, missingKeyText, type OutreachStatsIn } from "@/lib/today";
import { timeAgo } from "@/lib/utils";
import { useLive } from "@/lib/useLive";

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

let lastResumeCheck = 0;

export default function Outreach() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [stats, setStats] = useState<OutreachStatsIn | null>(null);
  const [config, setConfig] = useState<ConfigStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState("newest");
  const [note, setNote] = useState<string | null>(null);
  const latest = useRef(makeLatest()).current;
  const view = useRef({ q, filter, sort });
  view.current = { q, filter, sort };

  // Jobs paused on Gemini's daily limit continue by themselves once the reset time has passed (checked when the dashboard opens,
  // at most once every 5 minutes, so moving between pages does not make a call each time).
  useEffect(() => {
    if (Date.now() - lastResumeCheck < 300_000) return;
    lastResumeCheck = Date.now();
    void resumeDueJobs().catch(() => undefined);
  }, []);

  // One load for the whole page (campaign list, the eight tiles, the key banner), kept in memory for the next visit.
  // A search or filter is a different key, so it loads its own list.
  type Bundle = { list: Campaign[]; stats: OutreachStatsIn | null; config: ConfigStatus | null; configErr: string | null; plain: boolean };
  const live = useLive<Bundle>(`outreach:${JSON.stringify({ q, filter, sort })}`, async () => {
    const v = view.current;
    const [list, stats, config] = await Promise.all([
      call<Campaign[]>("outreach.campaign.list", outreachParams(v)),
      call<OutreachStatsIn>("outreach.stats").catch(() => null), // a failure just leaves the tiles out
      call<ConfigStatus>("config.status").then((c) => ({ c, e: null as string | null })).catch((e) => ({ c: null, e: e instanceof Error ? e.message : "Failed to load" })),
    ]);
    return { list, stats, config: config.c, configErr: config.e, plain: !v.q.trim() && !v.filter && v.sort === "newest" };
  });
  useEffect(() => {
    const d = live.data;
    if (!d) return;
    setCampaigns(d.plain ? mergeRecent("campaign", d.list) : d.list);
    setStats(d.stats);
    setConfig(d.config);
    setErr(d.configErr);
    setLoaded(true);
  }, [live.data]);
  useEffect(() => { if (live.error) { setErr(live.error); setLoaded(true); } }, [live.error]);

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

  // After her own action the page reloads its one bundle (the list, the tiles and the key banner come together).
  const loadList = live.reload;
  const loadStats = async () => undefined;
  const loadConfig = async () => undefined;

  async function setArchived(c: Campaign, archive: boolean) {
    try {
      await call(archive ? "outreach.campaign.archive" : "outreach.campaign.unarchive", { id: c.id });
      setNote(archive ? "Archived. Find it under the Archived filter" : "Unarchived.");
      await loadList();
      void loadStats();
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
      void loadStats();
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

  const keyText = missingKeyText(missingKeys);

  return (
    <>
      <PageHeader
        title="Outreach"
        right={
          <div className="flex items-center gap-2">
            <button
              onClick={() => setWizardOpen(true)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary/20 border border-primary/40 text-primary hover:bg-primary/30 transition font-bold "
            >
              <Plus size={16} /> New campaign
            </button>
          </div>
        }
      />

      {/* Missing-keys banner: only when a key is really missing, and it says which one */}
      {config && keyText && (
        <GlassCard className="mb-5 border-amber-500/40">
          <div className="flex flex-wrap items-center gap-4">
            <AlertCircle size={18} className="shrink-0 text-amber-300" />
            <p className="min-w-0 flex-1 text-sm font-semibold text-fg">{keyText}</p>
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

      {/* Eight tiles, two rows of four. Counts come from one read-only call (outreach.stats). */}
      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
          {outreachTiles(stats).map((t) => (
            <StatCard key={t.name} label={t.name} value={t.value} small={t.small} />
          ))}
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
        onCreated={() => { void loadList(); void loadStats(); }}
      />

      <OnboardingWizard
        open={onboardingOpen}
        onClose={closeOnboarding}
        onlyMissing
        onComplete={() => { void loadConfig(); void loadList(); }}
      />
    </>
  );
}

function StatCard({ label, value, small }: { label: string; value: number; small: string | null }) {
  return (
    <div className="glass min-w-0 p-4">
      <div className="text-sm text-fg2">{label}</div>
      <div className="mt-1 text-[32px] font-bold leading-tight text-fg">
        <AnimatedNumber value={value} />
      </div>
      {small && <div className="mt-1 text-label text-muted">{small}</div>}
    </div>
  );
}
