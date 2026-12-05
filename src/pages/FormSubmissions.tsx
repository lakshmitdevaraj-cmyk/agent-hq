import { usePolling } from "@/lib/usePolling";
import { useEffect, useMemo, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { ArrowLeft, Copy, ExternalLink, Inbox, RefreshCw } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import GlassCard from "@/components/GlassCard";
import { call } from "@/lib/api";
import { SearchBox, Button } from "@/components/ui";
import { copyToClipboard, timeAgo } from "@/lib/utils";
import type { FormConfig, FormSubmission } from "@/lib/types";

const PAGE = 25;

export default function FormSubmissions() {
  const { slug } = useParams();
  const [form, setForm] = useState<FormConfig | null>(null);
  const [submissions, setSubmissions] = useState<FormSubmission[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [q, setQ] = useState(""); // run K: search what people wrote, and page the list
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);

  usePolling(() => { if (slug) void refresh(); }, 30000, [slug, q, page]);

  async function refresh() {
    if (!slug) return;
    try {
      const [forms, subs] = await Promise.all([
        call<FormConfig[]>("form.list"),
        call<{ rows: FormSubmission[]; total: number }>("form.submissions", { slug, search: q.trim() || undefined, limit: PAGE, offset: page * PAGE, with_total: true }),
      ]);
      const found = forms.find((f) => f.slug === slug);
      setForm(found ?? null);
      setSubmissions(subs.rows);
      setTotal(subs.total);
      setLoaded(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
      setLoaded(true);
    }
  }

  const baseUrl = typeof window !== "undefined" ? window.location.origin : "";
  const publicUrl = slug ? `${baseUrl}/form/${slug}` : "";

  // Sort newest first
  const sorted = useMemo(
    () => [...submissions].sort((a, b) => (a.received_at < b.received_at ? 1 : -1)),
    [submissions],
  );

  if (!slug) return null;

  if (loaded && !form) {
    return (
      <>
        <BackLink />
        <GlassCard className="text-center py-16">
          <div className="font-display text-xl text-fg font-bold mb-2">Form not found</div>
          <p className="text-sm text-fg2 font-medium">
            The form <code className="font-mono text-accent">{slug}</code> doesn't exist in your dashboard.
          </p>
        </GlassCard>
      </>
    );
  }

  return (
    <>
      <BackLink />

      <PageHeader
        title={form?.title ?? slug}
        subtitle={form?.description || "Submissions land here the moment someone hits your form."}
        right={
          <a
            href={publicUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary/20 border border-primary/40 text-primary hover:bg-primary/30 transition font-bold "
          >
            <ExternalLink size={15} /> Open Form
          </a>
        }
      />

      {/* Public URL bar */}
      <GlassCard className="mb-6 flex items-center gap-4 p-4">
        <div className="text-label text-fg2 font-display font-medium shrink-0">
          Public URL
        </div>
        <div className="flex items-center gap-2 font-mono text-xs text-fg bg-inset border border-line rounded-lg px-3 py-2 flex-1 min-w-0">
          <span className="truncate flex-1 font-semibold">{publicUrl}</span>
          <button
            onClick={() => void copyToClipboard(publicUrl)}
            className="text-primary hover:text-primary shrink-0"
          >
            <Copy size={14} />
          </button>
        </div>
        <div className="shrink-0 flex flex-col items-end">
          <div className="stat-num text-3xl">{total}</div>
          <div className="text-label text-fg2 font-medium">
            submission{total === 1 ? "" : "s"}
          </div>
        </div>
      </GlassCard>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchBox value={q} onSearch={(v) => { setQ(v); setPage(0); }} placeholder="Search what people wrote" aria-label="Search submissions" />
        <span className="text-xs text-muted">{total === 0 ? "" : `${page * PAGE + 1}–${Math.min(total, page * PAGE + PAGE)} of ${total}`}</span>
        <Button variant="quiet" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
        <Button variant="quiet" disabled={(page + 1) * PAGE >= total} onClick={() => setPage(page + 1)}>Next</Button>
      </div>

      {/* Submissions table */}
      {error && (
        <GlassCard className="mb-4 border-danger/40 bg-danger/[0.06]">
          <p className="text-sm text-danger font-semibold">{error}</p>
        </GlassCard>
      )}

      {loaded && submissions.length === 0 && (q.trim() || page > 0) ? (
        <GlassCard className="py-10 text-center text-sm text-fg2">Nothing matches that search.</GlassCard>
      ) : loaded && submissions.length === 0 ? (
        <GlassCard className="text-center py-16">
          <Inbox size={48} className="text-muted mx-auto mb-4" strokeWidth={1.5} />
          <div className="font-display text-xl text-fg font-bold mb-2">No submissions yet</div>
          <p className="text-sm text-fg2 font-medium max-w-md mx-auto mb-5">
            Share the URL above. Every submission shows up here in real time and drops
            into the agent activity log.
          </p>
          <div className="flex items-center justify-center gap-1.5 text-xs text-muted font-mono">
            <RefreshCw size={11} className="animate-spin" /> Auto-refreshing every 5s
          </div>
        </GlassCard>
      ) : form ? (
        <SubmissionsTable form={form} submissions={sorted} />
      ) : null}
    </>
  );
}

function BackLink() {
  return (
    <Link
      to="/settings/forms"
      className="inline-flex items-center gap-1.5 text-xs text-fg2 hover:text-primary mb-6 font-display font-medium transition"
    >
      <ArrowLeft size={14} strokeWidth={2.5} /> All Forms
    </Link>
  );
}

function SubmissionsTable({
  form,
  submissions,
}: {
  form: FormConfig;
  submissions: FormSubmission[];
}) {
  return (
    <GlassCard className="p-0 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line bg-fg/[0.02]">
              <th className="text-left px-5 py-3 font-display text-label text-fg2 font-medium">
                Received
              </th>
              {form.fields.map((f) => (
                <th
                  key={f.name}
                  className="text-left px-5 py-3 font-display text-label text-fg2 font-medium"
                >
                  {f.label}
                </th>
              ))}
              <th className="text-left px-5 py-3 font-display text-label text-fg2 font-medium">
                ID
              </th>
            </tr>
          </thead>
          <tbody>
            {submissions.map((s, i) => (
              <tr
                key={s.id}
                className={`border-b border-line hover:bg-primary/[0.04] transition ${
                  i === 0 ? "bg-primary/[0.03]" : ""
                }`}
              >
                <td className="px-5 py-3 font-mono text-xs text-fg2 font-semibold whitespace-nowrap">
                  {timeAgo(s.received_at)}
                </td>
                {form.fields.map((f) => (
                  <td
                    key={f.name}
                    className="px-5 py-3 text-fg font-medium max-w-xs truncate"
                    title={String(s.data?.[f.name] ?? "")}
                  >
                    {s.data?.[f.name] ? (
                      <span>{String(s.data[f.name])}</span>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                ))}
                <td className="px-5 py-3 font-mono text-label text-muted">{s.id}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </GlassCard>
  );
}
