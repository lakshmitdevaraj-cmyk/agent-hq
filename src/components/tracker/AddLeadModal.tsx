import { useMemo, useState } from "react";
import { Button, Input, PopUp, Select } from "@/components/ui";
import { FIELD, FIELD_LABEL } from "@/components/ui/field";
import { call } from "@/lib/api";
import { FIELD_LABEL as LEAD_LABEL, LEAD_FIELDS, MAX_ROWS, applyMapping, guessMapping, mappingProblem, previewSummary, readCsv, type LeadField } from "@/lib/addLeads";

type Item = { name?: string | null };
type Preview = {
  added: Item[];
  duplicates: Array<Item & { match?: { name?: string | null; campaign_name?: string | null; on?: string | null } }>;
  refused: Array<Item & { reason?: string | null }>;
};
type Tab = "single" | "paste" | "csv";
const TABS: Array<{ id: Tab; label: string }> = [{ id: "single", label: "One lead" }, { id: "paste", label: "Paste a list" }, { id: "csv", label: "Upload CSV" }];
const ON_TEXT: Record<string, string> = { email: "email", website: "website", phone: "phone", link: "link" };

/** Add leads by hand, from a pasted list or from a CSV. Preview first (nothing is saved), then add. Nothing is fetched for a lead. */
/** UAT 2: the default choice; the server finds or makes the "Manual leads" campaign. */
const MANUAL = "manual";
const MANUAL_NAME = "Manual leads";
const SINGLE_ONLY: Array<[string, string]> = [["owner_name", "Owner name"], ["city", "City"], ["note", "Note"], ["source", "Source (where you found them)"]];

export default function AddLeadModal({ campaigns, onClose, onAdded }: { campaigns: Array<{ id: string; name: string }>; onClose: () => void; onAdded: (message: string) => void }) {
  const [campaign, setCampaign] = useState(MANUAL);
  const [tab, setTab] = useState<Tab>("single");
  const [one, setOne] = useState<Record<string, string>>({});
  const [text, setText] = useState("");
  const [csv, setCsv] = useState<string[][] | null>(null);
  const [fileName, setFileName] = useState("");
  const [mapping, setMapping] = useState<Record<LeadField, number | null>>(() => guessMapping([]));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const rows = useMemo(() => (csv ? applyMapping(csv.slice(1), mapping) : []), [csv, mapping]);
  const problem = tab === "csv" ? (csv ? mappingProblem(mapping, rows.length) : "Choose a CSV file first.") : "";
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).length;
  const oneLead = Object.fromEntries(Object.entries(one).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
  const ready = !!campaign && !problem && (tab === "single" ? !!oneLead.name : tab === "paste" ? lines > 0 && lines <= MAX_ROWS : true);

  const body = (): Record<string, unknown> =>
    tab === "single" ? { format: "single", lead: oneLead } : tab === "paste" ? { format: "paste", text } : { format: "rows", rows };
  const reset = () => { setPreview(null); setErr(null); };

  async function run(dry: boolean) {
    setBusy(true); setErr(null);
    try {
      const r = await call<Preview>("outreach.leads.add", { campaign_id: campaign, ...body(), ...(dry ? { dry_run: true } : {}) });
      if (dry) setPreview(r);
      else onAdded(`Added ${r.added.length}, skipped ${r.duplicates.length} duplicate${r.duplicates.length === 1 ? "" : "s"}.`);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not add the leads"); } finally { setBusy(false); }
  }
  async function pick(file: File | undefined) {
    reset();
    if (!file) return;
    const parsed = readCsv(await file.text());
    setCsv(parsed); setFileName(file.name);
    setMapping(guessMapping(parsed[0] ?? []));
  }
  const headers = csv?.[0] ?? [];

  return (
    <PopUp open onClose={onClose} title="Add lead" description="Nothing is fetched or sent. Preview shows what would happen before anything is saved." maxWidth="max-w-2xl">
      <div className="space-y-4">
        <Select label="Campaign" value={campaign} onChange={(e) => { setCampaign(e.target.value); reset(); }} options={[{ value: MANUAL, label: MANUAL_NAME }, ...campaigns.filter((c) => c.name !== MANUAL_NAME).map((c) => ({ value: c.id, label: c.name }))]} />
        <div role="tablist" aria-label="How to add" className="flex gap-1 border-b border-line">
          {TABS.map((t) => (
            <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => { setTab(t.id); reset(); }} className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === t.id ? "border-primary text-primary" : "border-transparent text-fg2 hover:text-fg"}`}>{t.label}</button>
          ))}
        </div>

        {tab === "single" && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {LEAD_FIELDS.map((f) => (
              <Input key={f} label={f === "name" ? "Business name (required)" : LEAD_LABEL[f]} value={one[f] ?? ""} onChange={(e) => { setOne({ ...one, [f]: e.target.value }); reset(); }} />
            ))}
            {SINGLE_ONLY.map(([f, label]) => (
              <Input key={f} label={label} value={one[f] ?? ""} onChange={(e) => { setOne({ ...one, [f]: e.target.value }); reset(); }} />
            ))}
          </div>
        )}
        {tab === "paste" && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-paste" className={FIELD_LABEL}>One lead per line (name, website, phone, email or link)</label>
            <textarea id="add-paste" rows={8} value={text} onChange={(e) => { setText(e.target.value); reset(); }} className={`${FIELD} !h-auto py-2 font-mono`} />
            <p className="text-label text-muted">{lines} line{lines === 1 ? "" : "s"}. At most {MAX_ROWS} at a time.</p>
          </div>
        )}
        {tab === "csv" && (
          <div className="space-y-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="add-file" className={FIELD_LABEL}>CSV file (the first row is the column names)</label>
              <input id="add-file" type="file" accept=".csv,text/csv" onChange={(e) => void pick(e.target.files?.[0])} className="text-sm text-fg2" />
            </div>
            {csv && (
              <div className="space-y-2">
                <p className="text-sm text-fg2">{fileName}: {Math.max(0, csv.length - 1)} row{csv.length === 2 ? "" : "s"}. Check which column is which.</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {LEAD_FIELDS.map((f) => (
                    <Select key={f} label={LEAD_LABEL[f]} value={mapping[f] === null ? "" : String(mapping[f])} onChange={(e) => { setMapping({ ...mapping, [f]: e.target.value === "" ? null : Number(e.target.value) }); reset(); }}>
                      <option value="">Not in the file</option>
                      {headers.map((h, i) => <option key={i} value={i}>{h.trim() || `Column ${i + 1}`}</option>)}
                    </Select>
                  ))}
                </div>
              </div>
            )}
            {csv && problem && <p className="text-sm text-amber" role="alert">{problem}</p>}
          </div>
        )}

        {err && <p className="text-sm text-red" role="alert">{err}</p>}
        {preview && (
          <div className="space-y-3 rounded-lg border border-line bg-card p-3 text-sm" aria-live="polite">
            <p className="font-semibold text-fg">{previewSummary(preview)}</p>
            {preview.added.length > 0 && <List title="Will be added" items={preview.added.map((a) => a.name ?? "(no name)")} />}
            {preview.duplicates.length > 0 && <List title="Already exists" items={preview.duplicates.map((d) => `${d.name ?? "(no name)"}: matches ${d.match?.name ?? "a lead"}${d.match?.campaign_name ? ` in ${d.match.campaign_name}` : ""}${d.match?.on ? ` (same ${ON_TEXT[d.match.on] ?? d.match.on})` : ""}`)} />}
            {preview.refused.length > 0 && <List title="Can't be added" items={preview.refused.map((r) => `${r.name ?? "(no name)"}: ${r.reason ?? "not accepted"}`)} />}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant={preview ? "secondary" : "primary"} loading={busy && !preview} disabled={!ready || busy} onClick={() => void run(true)}>Preview</Button>
          {preview && preview.added.length > 0 && <Button variant="primary" loading={busy} onClick={() => void run(false)}>Add {preview.added.length} lead{preview.added.length === 1 ? "" : "s"}</Button>}
        </div>
      </div>
    </PopUp>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p className="text-label font-semibold text-fg2">{title} ({items.length})</p>
      <ul className="mt-1 max-h-32 list-disc space-y-0.5 overflow-y-auto pl-5 text-fg2">{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </div>
  );
}
