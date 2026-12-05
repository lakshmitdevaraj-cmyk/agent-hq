import { useCallback, useEffect, useState } from "react";
import GlassCard from "@/components/GlassCard";
import { Button, Input } from "@/components/ui";
import { call } from "@/lib/api";
import { blackoutProblem, blackoutRequest, plainRange, sharedBlackouts, type Blackout } from "@/lib/countryProfile";

type CountryList = { countries: Array<{ code: string; blackout_dates: Blackout[] }> };

const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : "Something went wrong. Try again.");

/** Days with no email planned or sent, for every country. Sits inside Settings > Sending. */
export function BlackoutDates() {
  const [rows, setRows] = useState<Blackout[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await call<CountryList>("outreach.country.list");
      // Every country's list carries the shared rows too; take the first country's and keep only those.
      setRows(sharedBlackouts(r.countries[0]?.blackout_dates ?? []));
      setLoadErr(null);
    } catch (e) {
      setLoadErr(errText(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function add() {
    const problem = blackoutProblem(from, to);
    if (problem) { setMsg({ ok: false, text: problem }); return; }
    setBusy(true); setMsg(null);
    try {
      await call("outreach.country.blackout.add", blackoutRequest({ starts_on: from, ends_on: to, note }, null));
      setFrom(""); setTo(""); setNote("");
      setMsg({ ok: true, text: "Added." });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    } finally { setBusy(false); }
  }

  async function remove(r: Blackout) {
    if (!window.confirm(`Remove ${plainRange(r.starts_on, r.ends_on)}? Emails can be planned for those days again.`)) return;
    setMsg(null);
    try {
      await call("outreach.country.blackout.remove", { id: r.id });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    }
  }

  return (
    <GlassCard className="mt-6">
      <h3 className="font-display text-lg font-bold text-fg mb-1">Blackout dates</h3>
      <p className="text-sm text-fg2 mb-3">No email is planned or sent on these days, for every country.</p>
      {loadErr && <p role="alert" className="text-xs text-red-300 mb-2">{loadErr}</p>}
      {rows && rows.length === 0 && <p className="text-sm text-muted mb-3">No blackout dates yet.</p>}
      {rows && rows.length > 0 && (
        <ul className="divide-y divide-line border border-line rounded-lg mb-3">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
              <span className="text-sm text-fg font-medium">{plainRange(r.starts_on, r.ends_on)}</span>
              <span className="min-w-0 flex-1 text-sm text-fg2 break-words">{r.note}</span>
              <Button variant="quiet" className="!h-8 !px-3" onClick={() => remove(r)} aria-label={`Remove ${plainRange(r.starts_on, r.ends_on)}`}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-3 sm:grid-cols-[10rem_10rem_minmax(0,1fr)_auto] sm:items-end">
        <Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <Input label="To (optional)" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <Input label="Note (optional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Holiday break" />
        <Button variant="primary" loading={busy} onClick={add}>Add dates</Button>
      </div>
      {msg && <p role={msg.ok ? undefined : "alert"} className={`text-xs mt-2 ${msg.ok ? "text-muted" : "text-red-300"}`}>{msg.text}</p>}
    </GlassCard>
  );
}
