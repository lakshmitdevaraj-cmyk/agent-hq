import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import SearchBox from "@/components/ui/SearchBox";
import { call } from "@/lib/api";
import { leadLine, searchable, searchPath } from "@/lib/nav";
import { makeLatest } from "@/lib/ui";
import { cn } from "@/lib/utils";

type Found = {
  campaigns: Array<{ id: string; name: string; niche?: string | null; area?: string | null }>;
  leads: Array<{ id: string; name: string; campaign_id: string | null; campaign_name?: string | null; email?: string | null; phone?: string | null }>;
};
type Hit = { path: string; title: string; line: string; group: "Leads" | "Campaigns" };

function toHits(f: Found): Hit[] {
  return [
    ...f.leads.map((l): Hit => ({ group: "Leads", path: searchPath({ kind: "lead", id: l.id, campaign_id: l.campaign_id }), title: l.name, line: leadLine(l) })),
    ...f.campaigns.map((c): Hit => ({ group: "Campaigns", path: searchPath({ kind: "campaign", id: c.id }), title: c.name, line: [c.niche, c.area].filter(Boolean).join(" · ") })),
  ];
}

/** The search at the top of every screen: one `outreach.search` call per search, 300 ms after typing stops. */
export default function GlobalSearch() {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const latest = useRef(makeLatest());
  const listId = useId();
  const go = useNavigate();
  const { pathname, search } = useLocation();

  useEffect(() => setOpen(false), [pathname, search]);

  async function run(next: string) {
    setQ(next);
    const isLatest = latest.current();
    setErr(null);
    setHits(null);
    setAt(0);
    setOpen(searchable(next));
    if (!searchable(next)) return;
    try {
      const found = await call<Found>("outreach.search", { q: next.trim(), limit: 8 });
      if (isLatest()) setHits(toHits(found));
    } catch (e) {
      if (isLatest()) setErr(e instanceof Error ? e.message : "Search failed");
    }
  }

  function choose(hit: Hit) {
    setOpen(false);
    go(hit.path);
  }

  function keys(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") return setOpen(false);
    if (!hits?.length || !open) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => (i + 1) % hits.length); }
    if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => (i - 1 + hits.length) % hits.length); }
    if (e.key === "Enter") { e.preventDefault(); choose(hits[at]); }
  }

  return (
    <div
      className="relative w-full max-w-md"
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
      onFocus={() => setOpen(searchable(q))}
    >
      <SearchBox
        value={q}
        onSearch={(next) => void run(next)}
        onKeyDown={keys}
        placeholder="Search business, owner, email or phone"
        aria-label="Search all leads and campaigns"
        aria-controls={listId}
        aria-expanded={open}
        autoComplete="off"
      />
      {open && (
        <div className="absolute right-0 z-40 mt-1 w-full min-w-[20rem] rounded-lg border border-line bg-card shadow-lg">
        <div id={listId} role="listbox" className="max-h-[70vh] overflow-y-auto p-1">
          {err ? <p className="px-3 py-2 text-sm text-red-300">{err}</p>
            : hits === null ? <p className="px-3 py-2 text-sm text-muted">Searching…</p>
            : hits.length === 0 ? <p className="px-3 py-2 text-sm text-muted">Nothing matches.</p>
            : hits.map((h, i) => (
              <div key={h.path}>
                {h.group !== hits[i - 1]?.group && <p className="px-3 pt-2 pb-1 text-label font-semibold text-fg2">{h.group}</p>}
                <button
                  type="button"
                  role="option"
                  aria-selected={i === at}
                  onMouseEnter={() => setAt(i)}
                  onClick={() => choose(h)}
                  className={cn("block w-full rounded-md px-3 py-2 text-left", i === at && "bg-inset")}
                >
                  <span className="block truncate text-sm font-semibold text-fg">{h.title}</span>
                  {h.line && <span className="block truncate text-label text-muted">{h.line}</span>}
                </button>
              </div>
            ))}
        </div>
        </div>
      )}
    </div>
  );
}
