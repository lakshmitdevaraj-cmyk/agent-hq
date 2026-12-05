import { useCallback, useEffect, useState } from "react";
import GlassCard from "@/components/GlassCard";
import { Button, DataTable, Input, PopUp, Select, type Column } from "@/components/ui";
import { call } from "@/lib/api";
import { LINK_KINDS, linkProblem, linkRequest, tagsText, type LinkForm } from "@/lib/countryProfile";

type LinkRow = { id: string; name: string; type: string; url: string; utm: Record<string, string> };

const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : "Something went wrong. Try again.");
const kindLabel = (v: string) => LINK_KINDS.find((k) => k.value === v)?.label ?? v;
const EMPTY: LinkForm = { name: "", url: "", type: "site", utm_source: "", utm_medium: "", utm_campaign: "" };

/** Links to drop into a reply or an email, each with default tracking tags. Sits inside Settings > Writing. */
export function LinksLibrary() {
  const [rows, setRows] = useState<LinkRow[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; form: LinkForm } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await call<{ links: LinkRow[] }>("links.list");
      setRows(r.links ?? []);
      setLoadErr(null);
    } catch (e) {
      setLoadErr(errText(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const open = (row?: LinkRow) => {
    setErr(null); setNote(null);
    setEditing(row
      ? { id: row.id, form: { name: row.name, url: row.url, type: row.type, utm_source: row.utm?.source ?? "", utm_medium: row.utm?.medium ?? "", utm_campaign: row.utm?.campaign ?? "" } }
      : { id: null, form: { ...EMPTY } });
  };
  const set = (k: keyof LinkForm, v: string) => setEditing((e) => (e ? { ...e, form: { ...e.form, [k]: v } } : e));

  async function save() {
    if (!editing) return;
    const problem = linkProblem(editing.form);
    if (problem) { setErr(problem); return; }
    setBusy(true); setErr(null);
    try {
      const req = linkRequest(editing.form);
      if (editing.id) await call("links.update", { id: editing.id, ...req });
      else await call("links.create", req);
      setEditing(null);
      await load();
    } catch (e) {
      setErr(errText(e)); // the pop-up stays open with what was typed
    } finally { setBusy(false); }
  }

  async function remove(row: LinkRow) {
    if (!window.confirm(`Delete "${row.name}"? Emails already sent keep their link.`)) return;
    setNote(null);
    try {
      await call("links.delete", { id: row.id });
      await load();
    } catch (e) {
      setNote(errText(e));
    }
  }

  const columns: Column<LinkRow>[] = [
    { key: "name", header: "Label", width: 150, render: (r) => <span className="font-medium">{r.name}</span> },
    { key: "type", header: "Kind", width: 110, render: (r) => kindLabel(r.type) },
    { key: "url", header: "Link", width: 220, render: (r) => <span className="block max-w-[22rem] truncate" title={r.url}>{r.url}</span> },
    { key: "tags", header: "Tags", width: 160, render: (r) => <span className="text-fg2">{tagsText(r.utm)}</span> },
    {
      key: "do", header: "", width: 150, align: "right",
      render: (r) => (
        <span className="inline-flex gap-1">
          <Button variant="quiet" className="!h-8 !px-3" onClick={() => open(r)} aria-label={`Edit ${r.name}`}>Edit</Button>
          <Button variant="quiet" className="!h-8 !px-3" onClick={() => remove(r)} aria-label={`Delete ${r.name}`}>Delete</Button>
        </span>
      ),
    },
  ];

  return (
    <GlassCard className="mt-6">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div className="min-w-0">
          <h3 className="font-display text-lg font-bold text-fg mb-1">Links library</h3>
          <p className="text-sm text-fg2">Links you can drop into a reply or email. Each one can carry default tracking tags.</p>
        </div>
        <Button variant="primary" onClick={() => open()}>Add link</Button>
      </div>
      {loadErr && <p role="alert" className="text-xs text-red-300 mb-2">{loadErr}</p>}
      {note && <p role="alert" className="text-xs text-red-300 mb-2">{note}</p>}
      <DataTable columns={columns} rows={rows ?? []} rowKey={(r) => r.id} maxHeight={360} empty={rows === null && !loadErr ? "Loading..." : "No links yet. Add one to use it in replies."} />

      <PopUp open={editing !== null} onClose={() => setEditing(null)} title={editing?.id ? "Edit link" : "Add link"}>
        {editing && (
          <div className="grid gap-4">
            <Input label="Label" value={editing.form.name} maxLength={120} onChange={(e) => set("name", e.target.value)} placeholder="Book a call" />
            <Input label="Link" value={editing.form.url} onChange={(e) => set("url", e.target.value)} placeholder="https://" />
            <Select label="Kind" value={editing.form.type} onChange={(e) => set("type", e.target.value)} options={LINK_KINDS} />
            <div>
              <p className="text-label font-medium text-fg2 mb-1.5">Default tracking tags (optional)</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <Input aria-label="Source" placeholder="Source, e.g. alcance" value={editing.form.utm_source} onChange={(e) => set("utm_source", e.target.value)} />
                <Input aria-label="Medium" placeholder="Medium, e.g. email" value={editing.form.utm_medium} onChange={(e) => set("utm_medium", e.target.value)} />
                <Input aria-label="Campaign" placeholder="Campaign" value={editing.form.utm_campaign} onChange={(e) => set("utm_campaign", e.target.value)} />
              </div>
              <p className="text-xs text-muted mt-1.5">A tag already in the link is never changed.</p>
            </div>
            {err && <p role="alert" className="text-sm text-red-300 break-words">{err}</p>}
            <div className="flex justify-end gap-2">
              <Button onClick={() => setEditing(null)}>Cancel</Button>
              <Button variant="primary" loading={busy} onClick={save}>Save</Button>
            </div>
          </div>
        )}
      </PopUp>
    </GlassCard>
  );
}
