import { Ban } from "lucide-react";
import { saidNoText } from "@/lib/leadChips";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { Button, DataTable, PageHeader, SearchBox, Select, StatusChip, makeLatest, type Column } from "@/components/ui";
import LeadPanel from "@/components/tracker/LeadPanel";
import { draftFocus } from "@/lib/rowLinks";
import AddLeadModal from "@/components/tracker/AddLeadModal";
import { call } from "@/lib/api";
import { useLive } from "@/lib/useLive";
import { EmailIcon, LinkIcons, type LinkItem } from "@/lib/leadInfo";
import { downloadCsv } from "@/lib/prospects";
import { checkBackText } from "@/lib/ui";
import {
  FACEBOOK_OPTIONS, HAS_OPTIONS, LAST_CONTACT_OPTIONS, PAGE_SIZES, SOCIAL_OPTIONS, STATUS_OPTIONS, DEFAULT_FILTERS,
  csvName, loadFilters, moreCount, pageCount, pageWindow, rangeText, saveFilters, statusTone, toRequest, trackerCsv, withFilter,
  type HasValue, type SortValue, type TrackerFilters, type TrackerPage, type TrackerRow, gapText } from "@/lib/tracker";

const TONE = { ok: "ready", warn: "attention", bad: "blocked", info: "info", muted: "neutral" } as const;
const LINK_LABEL: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn", whatsapp: "WhatsApp", contact_form: "Contact form", website: "Website" };
const LINK_ORDER = ["facebook", "instagram", "linkedin", "whatsapp", "contact_form", "website"] as const;
const linkItems = (r: TrackerRow): LinkItem[] =>
  LINK_ORDER.filter((k) => r.links?.[k]).map((k) => ({ kind: k === "contact_form" ? "form" : k, label: LINK_LABEL[k], url: r.links[k] as string }));
const store = (): Storage | null => { try { return window.localStorage; } catch { return null; } };
const message = (e: unknown) => (e instanceof Error ? e.message : "Could not load the leads");
const checkbox = "accent-primary h-4 w-4";

let savedFacets: TrackerPage["facets"] | undefined;

export default function Prospects() {
  const [filters, setFilters] = useState<TrackerFilters>(() => loadFilters(store()));
  const [campaigns, setCampaigns] = useState<Array<{ id: string; name: string }>>([]);
  const [niches, setNiches] = useState<string[]>([]);
  const [shownErr, setErr] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const openId = params.get("lead");
  const tableBox = useRef<HTMLDivElement>(null);

  const request = useMemo(() => JSON.stringify(toRequest(filters)), [filters]);
  const live = useLive<TrackerPage>(`tracker:${request}`, async () => {
    const r = await call<TrackerPage>("outreach.tracker.list", { ...JSON.parse(request), ...(savedFacets ? {} : { facets: true }) });
    if (r.facets) savedFacets = r.facets; // the campaign and niche lists are read once, not on every load
    return r;
  });
  useEffect(() => { if (savedFacets) { setCampaigns(savedFacets.campaigns); setNiches(savedFacets.niches); } }, [live.data]);
  const page = live.data ?? null;
  const loading = live.loading;
  const err = shownErr ?? live.error;
  const load = live.reload;
  useEffect(() => { saveFilters(store(), filters); }, [filters]);
  useEffect(() => { const t = document.title; document.title = "Lead tracker · Alcance"; return () => { document.title = t; }; }, []);

  const change = (c: Partial<TrackerFilters>) => setFilters((f) => withFilter(f, c));
  const rows = page?.rows ?? [];
  const total = page?.total ?? 0;
  const pages = pageCount(total, filters.limit);
  // A saved page can be past the end after leads were removed: go back to the last one.
  useEffect(() => { if (page && filters.page > pages) setFilters((f) => ({ ...f, page: pages })); }, [page, pages, filters.page]);
  const goPage = (n: number) => { setFilters((f) => withFilter(f, { page: n })); tableBox.current?.querySelector(".overflow-auto")?.scrollTo({ top: 0 }); };

  const sortBy = (s: SortValue) => change(filters.sort === s ? { dir: filters.dir === "desc" ? "asc" : "desc" } : { sort: s, dir: s === "gap" ? "desc" : "asc" });
  const sortHead = (s: SortValue, label: string) => (
    <button type="button" onClick={() => sortBy(s)} className="inline-flex items-center gap-1 font-semibold hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60" aria-label={`Sort by ${label}`}>
      {label}{filters.sort === s && (filters.dir === "desc" ? <ArrowDown size={13} aria-label="high to low" /> : <ArrowUp size={13} aria-label="low to high" />)}
    </button>
  );

  const pageIds = rows.map((r) => r.id);
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => picked.has(id));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const togglePage = () => setPicked((p) => { const n = new Set(p); for (const id of pageIds) { if (allOnPage) n.delete(id); else n.add(id); } return n; });
  async function selectAllMatching() {
    try { const r = await call<{ ids: string[]; total: number }>("outreach.tracker.list", { ...JSON.parse(request), ids: true }); setPicked(new Set(r.ids)); setErr(null); } catch (e) { setErr(message(e)); }
  }

  async function exportCsv() {
    setExporting(true);
    try {
      const r = await call<{ rows: TrackerRow[]; total: number }>("outreach.tracker.list", { ...toRequest(filters), all: true });
      const list = picked.size ? r.rows.filter((x) => picked.has(x.id)) : r.rows;
      downloadCsv(csvName(), trackerCsv(list));
      setErr(null);
    } catch (e) { setErr(message(e)); } finally { setExporting(false); }
  }

  const openLead = (id: string) => setParams({ lead: id }, { replace: true });
  const closeLead = useCallback(() => setParams({}, { replace: true }), [setParams]);

  const columns: Column<TrackerRow>[] = [
    { key: "pick", width: 40, header: <input type="checkbox" className={checkbox} aria-label="Select this page" checked={allOnPage} onChange={togglePage} />, render: (r) => <input type="checkbox" className={checkbox} aria-label={`Select ${r.name ?? "lead"}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} /> },
    { key: "name", width: 220, header: sortHead("name", "Business"), render: (r) => (
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-fg">{r.name ?? "(no name)"}</span>{r.is_test && <StatusChip status="neutral">Test</StatusChip>}</div>
        {r.owner_name && <div className="text-label text-muted">{r.owner_name}</div>}
      </div>
    ) },
    { key: "campaign", width: 150, header: sortHead("campaign", "Campaign"), render: (r) => <span className="text-fg2">{r.campaign_name ?? ""}</span> },
    { key: "status", width: 150, header: "Status", render: (r) => (
      <div>
        {r.status === "do_not_contact"
          ? <span title={saidNoText(r)} className="inline-flex items-center gap-1"><Ban size={12} className="text-red" aria-hidden /><StatusChip status="blocked">{r.status_label}</StatusChip></span>
          : <StatusChip status={TONE[statusTone(r.status)]}>{r.status_label}</StatusChip>}
        {r.stop_line && <div className="mt-1 text-label text-muted">{r.stop_line}</div>}
        {r.status === "not_now" && checkBackText(r.check_back_on) && <div className="mt-1 text-label text-muted">{checkBackText(r.check_back_on)}</div>}
      </div>
    ) },
    { key: "social", width: 150, header: "Social", render: (r) => (r.social_state === "sent" ? <StatusChip status="info">{r.social_label}</StatusChip> : <span className="text-fg2">{r.social_label}</span>) },
    { key: "links", width: 110, header: "Links", render: (r) => <div className="flex flex-wrap gap-1.5"><EmailIcon email={r.email} bounced={r.status === "bounced" || !!r.bounce} size={13} /><LinkIcons items={linkItems(r)} size={13} /></div> },
    { key: "gap", width: 64, align: "right", header: sortHead("gap", "Gap"), render: (r) => <span className={r.site_unchecked ? "text-label font-mono text-muted" : "tabular-nums text-fg"}>{gapText(r)}</span> },
  ];

  const filtered = moreCount(filters);
  const clearFilters = () => setFilters({ ...DEFAULT_FILTERS, limit: filters.limit });
  const exportCount = picked.size || total;

  return (
    <div>
      <PageHeader title="Lead tracker" subtitle="Every lead from every campaign, and where each one stands." />

      <div className="sticky top-0 z-20 mb-3 flex min-w-0 flex-col gap-1.5 bg-bg py-2">
        <span className="text-label font-medium text-fg2">Search</span>
        <SearchBox value={filters.q} onSearch={(q) => change({ q })} placeholder="Business, owner, email, phone" aria-label="Search leads" />
      </div>

      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]">
        <Select label="Status" value={filters.status} onChange={(e) => change({ status: e.target.value as TrackerFilters["status"] })} options={STATUS_OPTIONS} />
        <Select label="Social" value={filters.social} onChange={(e) => change({ social: e.target.value as TrackerFilters["social"] })} options={SOCIAL_OPTIONS} />
        <Select label="Campaign" value={filters.campaign_id} onChange={(e) => change({ campaign_id: e.target.value })} options={[{ value: "", label: "All campaigns" }, ...campaigns.map((c) => ({ value: c.id, label: c.name }))]} />
        <Button variant="secondary" aria-expanded={more} onClick={() => setMore((m) => !m)}>{filtered ? `More filters (${filtered})` : "More filters"}</Button>
      </div>

      {more && (
        <div className="mt-3 space-y-3 rounded-lg border border-line bg-card p-3" role="group" aria-label="More filters">
          <fieldset>
            <legend className="mb-1 text-label font-medium text-fg2">Has any of</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {HAS_OPTIONS.map((o) => (
                <label key={o.value} className="flex cursor-pointer items-center gap-2 text-sm text-fg2">
                  <input type="checkbox" className={checkbox} checked={filters.has.includes(o.value)} onChange={(e) => change({ has: e.target.checked ? [...filters.has, o.value as HasValue] : filters.has.filter((h) => h !== o.value) })} />{o.label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select label="Niche" value={filters.niche} onChange={(e) => change({ niche: e.target.value })} options={[{ value: "", label: "Any niche" }, ...niches.map((n) => ({ value: n, label: n }))]} />
            <Select label="Facebook" value={filters.facebook} onChange={(e) => change({ facebook: e.target.value as TrackerFilters["facebook"] })} options={FACEBOOK_OPTIONS} />
            <Select label="Last contact" value={filters.last_contact_days ? String(filters.last_contact_days) : ""} onChange={(e) => change({ last_contact_days: e.target.value ? Number(e.target.value) : null })} options={[{ value: "", label: "Any" }, ...LAST_CONTACT_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))]} />
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {([["high_gap", "High gap (60+)"], ["lead_gen", "Possible lead-gen (check)"], ["site_unchecked", "Website not checked"], ["show_test", "Include test leads"]] as const).map(([k, label]) => (
              <label key={k} className="flex cursor-pointer items-center gap-2 text-sm text-fg2"><input type="checkbox" className={checkbox} checked={filters[k]} onChange={(e) => change({ [k]: e.target.checked })} />{label}</label>
            ))}
            <Button variant="quiet" className="ml-auto" onClick={clearFilters}>Clear filters</Button>
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-sm text-fg2" aria-live="polite">{page ? rangeText(page.offset, rows.length, total) : "Loading…"}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Select aria-label="Leads per page" value={String(filters.limit)} onChange={(e) => change({ limit: Number(e.target.value) })} options={PAGE_SIZES.map((n) => ({ value: String(n), label: `${n} per page` }))} className="!w-36" />
          <Button variant="secondary" loading={exporting} disabled={total === 0} onClick={() => void exportCsv()}>Export ({exportCount})</Button>
          <Button variant="primary" onClick={() => setAdding(true)} disabled={campaigns.length === 0}><Plus size={16} aria-hidden /> Add lead</Button>
        </div>
      </div>
      {picked.size > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-inset px-3 py-2 text-sm text-fg">
          <span>{picked.size} selected</span>
          {picked.size < total && <button type="button" className="text-primary hover:underline" onClick={() => void selectAllMatching()}>Select all {total} matching</button>}
          <button type="button" className="text-primary hover:underline" onClick={() => setPicked(new Set())}>Clear</button>
        </div>
      )}
      {notice && <p className="mt-3 text-sm text-success" role="status">{notice}</p>}
      {err && <p className="mt-3 rounded-lg border border-line bg-inset p-3 text-sm text-red" role="alert">{err} <button type="button" className="ml-2 text-primary hover:underline" onClick={() => void load()}>Try again</button></p>}

      <div ref={tableBox} className={`mt-3 transition-opacity ${loading && page ? "opacity-50" : ""}`} aria-busy={loading}>
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(r) => r.id}
          onRowClick={(r) => openLead(r.id)}
          maxHeight="calc(100vh - 22rem)"
          empty={loading && !page ? "Loading…" : "No leads match these filters."}
        />
      </div>

      {total > 0 && (
        <nav className="mt-3 flex flex-wrap items-center justify-center gap-1.5" aria-label="Pages">
          <Button variant="secondary" className="!h-9 !px-3" disabled={filters.page <= 1} onClick={() => goPage(filters.page - 1)}>Previous</Button>
          {pageWindow(filters.page, pages).map((p, i) => p === "…"
            ? <span key={`gap${i}`} className="px-1 text-muted">…</span>
            : <Button key={p} variant={p === filters.page ? "primary" : "secondary"} className="!h-9 !min-w-9 !px-2" aria-current={p === filters.page ? "page" : undefined} onClick={() => goPage(p)}>{p}</Button>)}
          <Button variant="secondary" className="!h-9 !px-3" disabled={filters.page >= pages} onClick={() => goPage(filters.page + 1)}>Next</Button>
        </nav>
      )}

      {openId && <LeadPanel key={openId} leadId={openId} focus={draftFocus(params)} onClose={closeLead} onChanged={() => void load()} />}
      {adding && <AddLeadModal campaigns={campaigns} onClose={() => setAdding(false)} onAdded={(m) => { setAdding(false); setNotice(m); void load(); }} />}
    </div>
  );
}
