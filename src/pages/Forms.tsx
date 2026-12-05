import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Copy, ExternalLink, ArrowRight, LayoutTemplate, Sparkles } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import GlassCard from "@/components/GlassCard";
import NewFormModal from "@/components/NewFormModal";
import SkillViewerModal from "@/components/SkillViewerModal";
import { call } from "@/lib/api";
import { copyToClipboard } from "@/lib/utils";
import type { FormConfig } from "@/lib/types";
import formsSkillMd from "../../skills/mission-control-forms.md?raw";

export default function Forms() {
  const [forms, setForms] = useState<FormConfig[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [skillOpen, setSkillOpen] = useState(false);

  useEffect(() => {
    void refresh();
  }, []);

  async function refresh() {
    // Run K: the Pages screens are gone (page.list answers 410), so the form list is all this page asks for.
    const [formsRes] = await Promise.allSettled([call<FormConfig[]>("form.list")]);
    if (formsRes.status === "fulfilled") setForms(formsRes.value);
    setLoaded(true);
  }

  const showEmpty = loaded && forms.length === 0;
  const baseUrl = typeof window !== "undefined" ? window.location.origin : "";

  return (
    <>
      <PageHeader
        title="Forms"
        subtitle="Public URLs your agents watch. Link a form to a landing page and every submission flows back here — cancel the Webflow/Squarespace subscription, let your agents publish and own the loop."
        right={
          <div className="flex items-center gap-2">
            <button
              onClick={() => setSkillOpen(true)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-accent/25 to-primary/25 border border-accent/50 text-fg hover:border-accent/80 transition font-bold "
            >
              <Sparkles size={16} strokeWidth={2.5} /> Teach Your Agent
            </button>
            <button
              onClick={() => setModalOpen(true)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary/20 border border-primary/40 text-primary hover:bg-primary/30 transition font-bold "
            >
              <Plus size={16} /> New Form
            </button>
          </div>
        }
      />

      {showEmpty && (
        <GlassCard className="text-center py-16">
          <div className="font-display text-xl text-fg font-bold mb-2">No forms yet</div>
          <p className="text-sm text-fg2 font-medium mb-6 max-w-md mx-auto">
            Create a public form and share the URL. Every submission shows up in your activity log and your agent can act on it.
          </p>
          <button
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-primary hover:bg-primary/90 text-on-solid font-display font-black text-sm transition"
          >
            <Plus size={16} strokeWidth={3} /> Create First Form
          </button>
        </GlassCard>
      )}

      {!showEmpty && forms.length > 0 && (
        <div className="grid grid-cols-2 gap-5">
          {forms.map((f) => {
            const publicUrl = `${baseUrl}/form/${f.slug}`;
            return (
              <Link
                key={f.slug}
                to={`/settings/forms/${f.slug}`}
                className="glass glass-hover p-6 flex flex-col gap-4 cursor-pointer group"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-display text-xl text-fg font-bold">{f.title}</div>
                    <p className="text-sm text-fg2 mt-1 font-medium">{f.description}</p>
                  </div>
                  <ArrowRight
                    size={18}
                    className="text-muted group-hover:text-primary group-hover:translate-x-1 transition shrink-0 mt-1"
                  />
                </div>


                <div
                  className="flex items-center gap-2 font-mono text-xs text-fg bg-inset border border-line rounded-lg px-3 py-2 overflow-hidden"
                  onClick={(e) => e.preventDefault()}
                >
                  <span className="truncate flex-1 font-semibold">{publicUrl}</span>
                  <button
                    className="text-primary hover:text-primary shrink-0"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      void copyToClipboard(publicUrl);
                    }}
                    title="Copy URL"
                  >
                    <Copy size={14} />
                  </button>
                  <a
                    href={publicUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="text-primary hover:text-primary shrink-0"
                    title="Open form in new tab"
                  >
                    <ExternalLink size={14} />
                  </a>
                </div>

                <div className="flex items-center justify-between text-xs text-fg2 border-t border-line pt-3 font-mono font-medium">
                  <div className="flex items-center gap-4">
                    <span>{f.fields.length} fields</span>
                    <span>/ {f.slug}</span>
                  </div>
                  <span className="text-primary group-hover:text-primary">View submissions →</span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      <NewFormModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onCreated={(f) => setForms((prev) => [f, ...prev])}
      />

      <SkillViewerModal
        open={skillOpen}
        onClose={() => setSkillOpen(false)}
        title="Forms Skill — public intake in 30 seconds"
        description="Paste this into your OpenClaw, Claude Code, Hermes, or any agent runtime. Teaches your agent to create typed forms, read submissions, and embed them into landing pages with the {{form:slug}} marker."
        skillMarkdown={formsSkillMd}
      />
    </>
  );
}
