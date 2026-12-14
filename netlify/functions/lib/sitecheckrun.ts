// P4 part C1: the website check for the runners. A COPY of the private functions in command.ts (fetchPage, siteBase, analyzeSite,
// noWebsiteFields, tlsProblem, checkLeadSite, pickBestEmail) so a runner does not have to load the whole handler; the test
// scripts/db/test/p4-sitecheck-equiv.test.mjs runs both on the same made-up sites and requires the same answers. The one change:
// the Gemini owner fallback is a dependency (`deps.ownerFallback`), not a call into command.ts; with none given the fallback is
// skipped. P5: make command.ts import this file and delete its copies.
import https from "node:https";
import { isGovEduEmail, extractEmailsFromHtml } from "./outreach";
import {
  SITE_CHECK_PATHS, detectSignals, detectFormPlugin, extractSocial, findOwner, gapScore, pageText, siteHoursWording, fitFlags, needsBrowserCheck,
  looksLikeLeadGenListing, realTrade, realBusiness, businessDetails, siteHours, websiteFacts, type SiteFact, type Page, type Owner,
} from "./sitecheck";
import { cityOf } from "./angle";
import { answeringService, locationsCount, templateBuilder } from "./sitefacts";

export type SiteDeps = { ownerFallback?: (text: string, businessName: string) => Promise<string | null> };
export type SiteCheckResult = { fields: Record<string, unknown>; emails: string[]; fetched: number; tried: string[] };

export async function fetchPage(url: string, ms = 6000): Promise<Page | null> {
  try {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(ms),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; ShiftForgeHQ/1.0)", Accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
    });
    if (!r.ok) return null;
    const type = r.headers.get("content-type") ?? "";
    if (type && !/html|xml|text/i.test(type)) return null;
    return { url: r.url || url, html: (await r.text()).slice(0, 700_000) };
  } catch {
    return null;
  }
}

export function siteBase(website: string): URL | null {
  const w = website.trim();
  for (const candidate of [w, `https://${w}`]) {
    try {
      const u = new URL(candidate);
      if (/^https?:$/.test(u.protocol) && u.hostname.includes(".")) return u;
    } catch { /* try next */ }
  }
  return null;
}

export async function analyzeSite(lead: Record<string, unknown>, pages: Page[], viaIn: "raw" | "browser", started = Date.now(), deps: SiteDeps = {}): Promise<SiteCheckResult> {
  let via = viaIn;
  const checkedAt = new Date().toISOString();
  const { signals, sources, evidence } = detectSignals(pages);
  // A plain re-check never throws away what a real browser already saw on this lead.
  if (via === "raw" && (lead.site_check as { via?: string } | null | undefined)?.via === "browser") via = "browser";
  if (via === "browser") {
    // The browser only looks at a few pages: anything the earlier plain check found on other pages is kept.
    const prior = (lead.site_check ?? {}) as Record<string, unknown>;
    const priorEv = (prior.evidence ?? {}) as Record<string, string>;
    for (const k of ["chat_widget", "booking_tool", "whatsapp_url", "contact_form_url"] as const) {
      if (!signals[k] && typeof prior[k] === "string") { (signals as Record<string, unknown>)[k] = prior[k]; if (priorEv[k]) evidence[k] = priorEv[k]; }
    }
    if (!signals.has_contact_form && prior.has_contact_form === true) signals.has_contact_form = true;
    if (signals.booking_tool) signals.request_form = false;
  }
  const { social, sources: socialSources } = extractSocial(pages);
  const emails: string[] = [];
  for (const p of pages) for (const e of extractEmailsFromHtml(p.html)) if (!emails.includes(e) && !isGovEduEmail(e)) emails.push(e);

  const name = typeof lead.name === "string" ? lead.name : null;
  let owner: Owner | null = findOwner(pages, name);
  if (!owner && deps.ownerFallback && Date.now() - started < 14_000) {
    const about = pages.find((p) => /about|story|team|owner/i.test(p.url));
    if (about) {
      const n = await deps.ownerFallback(pageText(about.html), name ?? "this business");
      // The model's answer is never trusted as much as a pattern match: low confidence, shown for review only.
      if (n) owner = { name: n, source_url: about.url, confidence: "low", how: "AI reading of the About page", evidence: "Found by an AI reading of the About page; not confirmed by a clear sentence." };
    }
  }

  // P4 C4 (F32): three plain-code facts that only raise a flag (lib/sql/fitflags.ts). A plain re-check keeps what an earlier check saw on other pages.
  const loc = locationsCount(pages), ans = answeringService(pages), tpl = templateBuilder(pages);
  const pr = (lead.site_check ?? {}) as { locations_count?: number | null; answering_service?: string | null; template_builder?: string | null; real_business?: unknown };
  // The browser check opens only a few pages: a fact the plain check read on another page stays.
  const keep = via === "browser";
  const wording = siteHoursWording(pages);
  const homeTitle = (pages[0]?.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim();
  const fit = fitFlags(pages, typeof lead.website === "string" ? lead.website : null, { name, category: typeof lead.category === "string" ? lead.category : null, city: cityOf(typeof lead.address === "string" ? lead.address : ""), reviews_count: typeof lead.reviews_count === "number" ? lead.reviews_count : null, phone: typeof lead.phone === "string" ? lead.phone : null, tls_problem: (lead.site_check as { tls_problem?: boolean } | undefined)?.tls_problem === true });
  const tradeNow = realTrade(typeof lead.category === "string" ? lead.category : null, name, homeTitle);
  const nb: { needs: boolean; reason: string | null } = via === "browser" ? { needs: false, reason: null } : needsBrowserCheck(pages, signals);
  // Plain-code website facts. A plain re-check keeps the facts an earlier browser check produced.
  const priorChecked = (lead.site_check ?? {}) as { via?: string; facts?: SiteFact[] };
  const priorChecked2 = (lead.site_check ?? {}) as { screenshot?: { saved_at: string; bytes: number } | null };
  const facts: SiteFact[] = viaIn === "raw" && priorChecked.via === "browser" && Array.isArray(priorChecked.facts) && priorChecked.facts.length > 0
    ? priorChecked.facts
    : websiteFacts(pages, { via: viaIn, jsBuilt: needsBrowserCheck(pages, { chat_widget: null, booking_tool: null }).needs });
  const gap = gapScore(lead as { rating?: number | null; reviews_count?: number | null; raw?: unknown }, signals, { hoursUsable: wording.hours_usable });
  const fields: Record<string, unknown> = {
    site_check: {
      checked_at: checkedAt,
      via,
      ...signals,
      // null = looked and found no form plugin; a name = a JavaScript form plugin is on the site (a plain download cannot see its form).
      form_plugin: detectFormPlugin(pages),
      pages_checked: pages.length,
      sources: { ...sources, ...socialSources },
      evidence: { ...evidence, ...(loc ? { locations_count: loc.evidence } : {}), ...(ans ? { answering_service: ans.evidence } : {}), ...(tpl ? { template_builder: tpl.evidence } : {}) },
      locations_count: loc?.count ?? (keep ? pr.locations_count ?? null : null),
      answering_service: ans?.name ?? (keep ? pr.answering_service ?? null : null),
      template_builder: tpl?.name ?? (keep ? pr.template_builder ?? null : null),
      hours_usable: wording.hours_usable,
      advertises_emergency: wording.advertises_emergency,
      mentions_24_7: wording.mentions_24_7,
      real_trade: tradeNow,
      details: businessDetails(pages),
      real_business: realBusiness(pages, cityOf(typeof lead.address === "string" ? lead.address : "")) ?? (keep ? pr.real_business ?? null : null),
      // false = the chat on the page says it is not there (item 6); null = nothing says so.
      chat_live: pages.some((p) => /live chat is (?:currently )?(?:unavailable|offline)/i.test(pageText(p.html))) ? false : null,
      site_hours: siteHours(pages),
      hours_evidence: wording.evidence,
      needs_browser: nb.needs,
      needs_browser_reason: nb.reason,
      not_home_service: fit.not_home_service,
      lead_gen_listing: fit.lead_gen_listing,
      facts,
      screenshot: priorChecked2.screenshot ?? null,
    },
    social,
    gap_score: gap.score,
    gap_reasons: gap.reasons,
  };
  // An owner the user typed in is never overwritten by a re-check.
  if (lead.owner_source !== "manual") {
    if (owner) {
      // The site may give only the first name; the surname saved earlier (from Google or elsewhere) is the same person's.
      const saved = typeof lead.owner_name === "string" ? lead.owner_name.trim() : "";
      if (!owner.name.includes(" ") && saved.split(/\s+/)[0]?.toLowerCase() === owner.name.toLowerCase()) owner.name = saved;
      Object.assign(fields, { owner_name: owner.name, owner_source_url: owner.source_url, owner_confidence: owner.confidence, owner_source: owner.how, owner_evidence: owner.evidence });
      // Only a high-confidence owner is used to greet the lead ("Hi Dana").
      fields.contact_name = owner.confidence === "high" ? owner.name : null;
    } else if (via === "raw" && lead.owner_name && lead.owner_confidence !== "high") {
      // An older guess that this check can no longer confirm (could be a retired founder): drop it.
      Object.assign(fields, { owner_name: null, owner_confidence: null, owner_source: null, owner_source_url: null, owner_evidence: null, contact_name: null });
    }
  }
  return { fields, emails, fetched: pages.length, tried: [] };
}

export function noWebsiteFields(lead: Record<string, unknown>, checkedAt: string): Record<string, unknown> {
  const g = gapScore(lead as { rating?: number | null; reviews_count?: number | null; raw?: unknown }, null);
  return {
    site_check: { checked_at: checkedAt, error: "no website", real_trade: realTrade(typeof lead.category === "string" ? lead.category : null, typeof lead.name === "string" ? lead.name : null), lead_gen_listing: looksLikeLeadGenListing(lead as { name?: string; website?: string; reviews_count?: number }) },
    gap_score: g.score,
    gap_reasons: g.reasons,
  };
}

function tlsProblem(base: URL): Promise<boolean> {
  return new Promise((resolve) => {
    if (base.protocol !== "https:") return resolve(false);
    const req = https.request({ host: base.hostname, port: base.port || 443, path: "/", method: "HEAD", rejectUnauthorized: false, timeout: 5000 }, (res) => { res.resume(); resolve(true); });
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.on("error", () => resolve(false));
    req.end();
  });
}

export async function checkLeadSite(lead: Record<string, unknown>, deps: SiteDeps = {}): Promise<SiteCheckResult> {
  const started = Date.now();
  const checkedAt = new Date().toISOString();
  const base = typeof lead.website === "string" ? siteBase(lead.website) : null;
  const tried: string[] = [];
  if (!base) return { fields: noWebsiteFields(lead, checkedAt), emails: [], fetched: 0, tried };
  const urls = SITE_CHECK_PATHS.map((p) => new URL(p, base).toString());
  tried.push(...urls);
  const got = await Promise.all(urls.map((u) => fetchPage(u)));
  // A homepage that did not load gets one more, slower try (many sites are just slow).
  if (!got[0]) got[0] = await fetchPage(urls[0], 12000);
  // Several paths can redirect to the same page: keep each page once.
  const seen = new Set<string>();
  const pages = got.filter((p): p is Page => !!p).filter((p) => { const k = p.url.replace(/\/$/, ""); if (seen.has(k)) return false; seen.add(k); return true; });
  if (pages.length === 0) {
    // Nothing loaded. The address itself can still tell us something (an unrelated throwaway domain), and a bad certificate is worth knowing.
    const tls = await tlsProblem(base);
    const name = typeof lead.name === "string" ? lead.name : null;
    const fit = fitFlags([], typeof lead.website === "string" ? lead.website : null, { name, category: typeof lead.category === "string" ? lead.category : null, city: cityOf(typeof lead.address === "string" ? lead.address : ""), reviews_count: typeof lead.reviews_count === "number" ? lead.reviews_count : null, phone: typeof lead.phone === "string" ? lead.phone : null, tls_problem: tls });
    return { fields: { site_check: { facts: tls ? [{ key: "no_https", value: true, evidence: { url: base.toString(), text: "The site's security certificate is not valid." } }] : [], checked_at: checkedAt, error: tls ? "website has an invalid security certificate, so it did not load" : "website did not load (it may block automated visits)", needs_browser: !tls, needs_browser_reason: tls ? null : "The site did not load for a plain download; a browser may open it", tls_problem: tls || undefined, lead_gen_listing: fit.lead_gen_listing, real_trade: realTrade(typeof lead.category === "string" ? lead.category : null, name) } }, emails: [], fetched: 0, tried };
  }
  const res = await analyzeSite(lead, pages, "raw", started, deps);
  return { ...res, tried };
}

export function pickBestEmail(emails: string[]): string | null {
  const preferred = emails.find((e) => /^(info|contact|hello|hi|admin|sales|office|reception|enquiries|inquiries|support)@/i.test(e));
  return preferred ?? emails[0] ?? null;
}
