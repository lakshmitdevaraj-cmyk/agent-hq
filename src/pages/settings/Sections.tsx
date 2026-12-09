// Settings sections that are assembled from existing pieces (run K, S8). The bigger sections live in their own files:
// CountryProfiles, Connections, History, Forms.
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/ui";
import GlassCard from "@/components/GlassCard";
import ThemeSwitch from "@/components/ThemeSwitch";
import { call } from "@/lib/api";
import { FooterSettings, MessageInputs, SendingSettings, OutreachDefaultsSettings, SecondProviderSettings, ServiceKeys } from "@/pages/Settings";
import { BlackoutDates } from "@/components/settings/BlackoutDates";
import { LinksLibrary } from "@/components/settings/LinksLibrary";
import { ChangeMasterKey } from "@/components/settings/MasterKey";

const stack = "flex flex-col gap-6";

/** V1: the sending inbox, reply alerts, daily limit, follow-up days and blackout dates. */
export function SendingSection() {
  return (
    <>
      <PageHeader title="Sending" subtitle="Which inbox emails go from, where replies are reported, how many a day, and the days nothing goes out." />
      <div className={stack}>
        <SendingSettings />
        <MessageInputs part="sending" />
        <BlackoutDates />
      </div>
    </>
  );
}

type Preview = { footer_text: string; postal_address_missing?: boolean; warning?: string };

/** V2: postal address, opt-out wording and a preview that needs no email. */
export function FooterSection() {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [optOut, setOptOut] = useState("");
  const [savedOptOut, setSavedOptOut] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    call<Preview>("outreach.footer.preview", { sample: true }).then(setPreview).catch((e) => setErr(e instanceof Error ? e.message : "Could not load the preview"));
  }, [tick]);
  useEffect(() => {
    call<{ countries: Array<{ code: string; opt_out_line: string }> }>("outreach.country.list").then((r) => {
      const us = r.countries.find((c) => c.code === "US");
      setOptOut(us?.opt_out_line ?? "");
      setSavedOptOut(us?.opt_out_line ?? "");
    }).catch(() => undefined);
  }, []);
  async function saveOptOut() {
    setMsg(null);
    try {
      await call("outreach.country.update", { code: "US", opt_out_line: optOut });
      setSavedOptOut(optOut.trim());
      setMsg("Saved");
      setTick((t) => t + 1);
    } catch (e) { setMsg(e instanceof Error ? e.message : "Save failed"); }
  }
  return (
    <>
      <PageHeader title="Email footer" subtitle="What every email ends with." />
      <div className={stack}>
        <div onBlur={() => setTick((t) => t + 1)}><FooterSettings /></div>
        <GlassCard>
          <h3 className="font-display text-lg font-bold text-fg mb-1">Opt-out wording</h3>
          <p className="mb-2 text-sm text-fg2">The line that lets someone ask you to stop. It is part of the United States profile; other countries have their own under Country profiles.</p>
          <textarea value={optOut} onChange={(e) => setOptOut(e.target.value)} rows={2} aria-label="Opt-out wording" className="w-full rounded-lg border border-line bg-inset px-3 py-2 text-sm text-fg focus:border-primary/60 focus:outline-none" />
          <div className="mt-3 flex items-center gap-3">
            <button onClick={saveOptOut} disabled={optOut.trim() === savedOptOut || !optOut.trim()} className="rounded-lg border border-primary/40 bg-primary/20 px-4 py-2 text-xs font-bold text-primary transition hover:bg-primary/30 disabled:opacity-40">Save</button>
            {msg && <span className="text-xs text-muted">{msg}</span>}
          </div>
        </GlassCard>
        <GlassCard>
          <h3 className="font-display text-lg font-bold text-fg mb-1">Preview</h3>
          <p className="mb-2 text-sm text-fg2">Exactly what is added under a message when it is sent. This works before you have written any email.</p>
          {err && <p role="alert" className="text-sm text-red-300">{err}</p>}
          {preview?.warning && <p role="alert" className="mb-2 text-sm text-amber-300">{preview.warning}</p>}
          <pre className="whitespace-pre-wrap rounded-lg border border-line bg-inset p-3 text-sm text-fg">{`Hi there,\n\n(Your message goes here.)\n\n${preview?.footer_text ?? ""}`}</pre>
        </GlassCard>
      </div>
    </>
  );
}

/** V4: sender defaults, the free things offered, the proof line, booking link, time zone and the Links library. */
export function WritingSection() {
  return (
    <>
      <PageHeader title="Writing" subtitle="What the writers may say about you, and the links you can drop into a reply." />
      <div className={stack}>
        <OutreachDefaultsSettings part="writing" />
        <MessageInputs part="writing" />
        <LinksLibrary />
      </div>
    </>
  );
}

/** V6: the AI keys and models. */
export function AiSection() {
  return (
    <>
      <PageHeader title="AI models" subtitle="Which AI writes and checks messages." />
      <GlassCard className="mb-6">
        <p className="text-sm text-fg2"><b className="text-fg">You write most messages yourself.</b> The Gemini key is used by the backup writer and the checks: it only writes when you ask, never sends, and a draft it writes always waits for your check.</p>
      </GlassCard>
      <div className={stack}>
        <OutreachDefaultsSettings part="ai" />
        <SecondProviderSettings />
      </div>
    </>
  );
}

/** V7: service keys with test buttons, and Change master key. */
export function KeysSection() {
  return (
    <>
      <PageHeader title="API keys" subtitle="Your keys for the services Alcance uses. They are kept in your own database and never shown in full." />
      <div className={stack}>
        <ServiceKeys />
        <ChangeMasterKey />
      </div>
    </>
  );
}

/** V10 */
export function AppearanceSection() {
  return (
    <>
      <PageHeader title="Appearance" />
      <GlassCard>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-display text-lg font-bold text-fg">Theme</div>
            <p className="text-label font-medium text-fg2">Auto follows your Mac's light or dark setting.</p>
          </div>
          <ThemeSwitch />
        </div>
      </GlassCard>
    </>
  );
}
