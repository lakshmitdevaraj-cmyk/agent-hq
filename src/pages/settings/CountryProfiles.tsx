import { useCallback, useEffect, useState } from "react";
import GlassCard from "@/components/GlassCard";
import { Button, Input, PageHeader, Select } from "@/components/ui";
import { call } from "@/lib/api";
import { useLive } from "@/lib/useLive";
import {
  WEEKDAYS, blackoutProblem, blackoutRequest, diffProfile, footerPreview, plainDay, plainRange, rowsToZones, toggleDay, windowProblem, zoneRows,
  type Blackout, type Profile, type ZoneRow,
} from "@/lib/countryProfile";

type Holiday = { day: string; name: string };
type Country = Profile & { holidays: Holiday[]; blackout_dates: Blackout[] };

const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : "Something went wrong. Try again.");
const H = "font-display text-base font-bold text-fg mb-2";

function Block({ country, reload }: { country: Country; reload: () => Promise<void> }) {
  // What is saved, and the edits on top of it. The holiday and blackout lists come from `country` and refresh on their own.
  const [saved, setSaved] = useState<Profile>(country);
  const [edit, setEdit] = useState<Profile>(country);
  const [rows, setRows] = useState<ZoneRow[]>(zoneRows(country.time_zones));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [hDay, setHDay] = useState("");
  const [hName, setHName] = useState("");
  const [bFrom, setBFrom] = useState("");
  const [bTo, setBTo] = useState("");
  const [bNote, setBNote] = useState("");
  const [listMsg, setListMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => setEdit((e) => ({ ...e, [k]: v }));
  const zones = rowsToZones(rows);
  const draft: Profile = { ...edit, time_zones: zones.problem ? saved.time_zones : zones.zones };
  const changes = diffProfile(saved, draft);
  const dirty = Object.keys(changes).length > 0;

  async function save() {
    const problem = zones.problem ?? windowProblem(edit.send_window_start, edit.send_window_end);
    if (problem) { setMsg({ ok: false, text: problem }); return; }
    if (!dirty) return;
    setBusy(true); setMsg(null);
    try {
      const r = await call<{ country: Country }>("outreach.country.update", { code: country.code, ...changes });
      setSaved(r.country);
      setEdit(r.country);
      setRows(zoneRows(r.country.time_zones));
      setMsg({ ok: true, text: "Saved. The next plan uses these rules." });
      await reload();
    } catch (e) {
      setMsg({ ok: false, text: errText(e) }); // what was typed stays
    } finally { setBusy(false); }
  }

  async function listAction(action: string, params: Record<string, unknown>, done: string, after?: () => void) {
    setListMsg(null);
    try {
      await call(action, params);
      after?.();
      setListMsg({ ok: true, text: done });
      await reload();
    } catch (e) {
      setListMsg({ ok: false, text: errText(e) });
    }
  }

  const addHoliday = () => {
    if (!plainDay(hDay)) { setListMsg({ ok: false, text: "Pick the date of the holiday." }); return; }
    if (!hName.trim()) { setListMsg({ ok: false, text: "Give the holiday a name." }); return; }
    void listAction("outreach.country.holiday.add", { code: country.code, day: hDay, name: hName.trim() }, "Holiday added.", () => { setHDay(""); setHName(""); });
  };
  const addBlackout = () => {
    const problem = blackoutProblem(bFrom, bTo);
    if (problem) { setListMsg({ ok: false, text: problem }); return; }
    void listAction("outreach.country.blackout.add", blackoutRequest({ starts_on: bFrom, ends_on: bTo, note: bNote }, country.code), "Dates added.", () => { setBFrom(""); setBTo(""); setBNote(""); });
  };
  const own = country.blackout_dates.filter((b) => b.country !== null);
  const rm = "!h-8 !px-3";

  return (
    <GlassCard className="mt-6">
      <h3 className="font-display text-lg font-bold text-fg mb-4">{country.name} <span className="text-muted font-normal text-sm">({country.code})</span></h3>

      <section className="mb-6">
        <h4 className={H}>Time zones</h4>
        <div className="max-w-md mb-3"><Input label="Default time zone" value={edit.default_time_zone} onChange={(e) => set("default_time_zone", e.target.value)} placeholder="America/Chicago" /></div>
        <p className="text-label font-medium text-fg2 mb-1.5">State to time zone</p>
        <div className="grid gap-2 max-w-xl">
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-[5rem_minmax(0,1fr)_auto] gap-2 items-center">
              <Input aria-label="State code" placeholder="TX" maxLength={8} value={r.state} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, state: e.target.value } : x)))} />
              <Input aria-label="Time zone" placeholder="America/Chicago" value={r.zone} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, zone: e.target.value } : x)))} />
              <Button variant="quiet" className={rm} onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Remove ${r.state || "this row"}`}>Remove</Button>
            </div>
          ))}
        </div>
        <Button className="mt-2 !h-8" onClick={() => setRows([...rows, { state: "", zone: "" }])}>Add state</Button>
        {zones.problem && <p className="text-xs text-amber-300 mt-1.5">{zones.problem}</p>}
      </section>

      <section className="mb-6">
        <h4 className={H}>Send window</h4>
        <div className="grid grid-cols-2 gap-3 max-w-sm">
          <Input label="Starts" type="time" value={edit.send_window_start} onChange={(e) => set("send_window_start", e.target.value)} />
          <Input label="Ends" type="time" value={edit.send_window_end} onChange={(e) => set("send_window_end", e.target.value)} />
        </div>
        {windowProblem(edit.send_window_start, edit.send_window_end) && <p className="text-xs text-amber-300 mt-1.5">{windowProblem(edit.send_window_start, edit.send_window_end)}</p>}
      </section>

      <section className="mb-6">
        <h4 className={H}>Working days</h4>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Working days">
          {WEEKDAYS.map((d) => {
            const on = edit.working_days.includes(d.value);
            return (
              <button
                key={d.value}
                type="button"
                aria-pressed={on}
                onClick={() => set("working_days", toggleDay(edit.working_days, d.value))}
                className={`h-10 min-w-[3.25rem] rounded-lg border px-3 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${on ? "border-transparent bg-primary text-on-solid" : "border-line bg-card text-fg2 hover:bg-inset"}`}
              >
                {d.label}
              </button>
            );
          })}
        </div>
        {edit.working_days.length === 0 && <p className="text-xs text-amber-300 mt-1.5">Pick at least one working day.</p>}
      </section>

      <section className="mb-6">
        <h4 className={H}>Holidays</h4>
        <p className="text-sm text-fg2 mb-2">No email is planned or sent on these days in {country.name}.</p>
        {country.holidays.length === 0 ? <p className="text-sm text-muted mb-2">No holidays yet.</p> : (
          <ul className="divide-y divide-line border border-line rounded-lg mb-3 max-h-72 overflow-auto">
            {country.holidays.map((h) => (
              <li key={h.day} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5">
                <span className="w-28 shrink-0 text-sm text-fg font-medium">{plainDay(h.day)}</span>
                <span className="min-w-0 flex-1 text-sm text-fg2 break-words">{h.name}</span>
                <Button variant="quiet" className={rm} aria-label={`Remove ${h.name}`} onClick={() => { if (window.confirm(`Remove ${h.name} (${plainDay(h.day)})?`)) void listAction("outreach.country.holiday.remove", { code: country.code, day: h.day }, "Holiday removed."); }}>Remove</Button>
              </li>
            ))}
          </ul>
        )}
        <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)_auto] sm:items-end max-w-3xl">
          <Input label="Date" type="date" value={hDay} onChange={(e) => setHDay(e.target.value)} />
          <Input label="Name" value={hName} maxLength={120} onChange={(e) => setHName(e.target.value)} placeholder="Independence Day" />
          <Button onClick={addHoliday}>Add holiday</Button>
        </div>
      </section>

      <section className="mb-6">
        <h4 className={H}>Blackout dates</h4>
        <p className="text-sm text-fg2 mb-2">Extra days off for {country.name} only. Days for every country are in Sending.</p>
        {own.length === 0 ? <p className="text-sm text-muted mb-2">None for {country.name}.</p> : (
          <ul className="divide-y divide-line border border-line rounded-lg mb-3">
            {own.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5">
                <span className="text-sm text-fg font-medium">{plainRange(b.starts_on, b.ends_on)}</span>
                <span className="min-w-0 flex-1 text-sm text-fg2 break-words">{b.note}</span>
                <Button variant="quiet" className={rm} aria-label={`Remove ${plainRange(b.starts_on, b.ends_on)}`} onClick={() => { if (window.confirm(`Remove ${plainRange(b.starts_on, b.ends_on)}?`)) void listAction("outreach.country.blackout.remove", { id: b.id }, "Dates removed."); }}>Remove</Button>
              </li>
            ))}
          </ul>
        )}
        <div className="grid gap-3 sm:grid-cols-[10rem_10rem_minmax(0,1fr)_auto] sm:items-end">
          <Input label="From" type="date" value={bFrom} onChange={(e) => setBFrom(e.target.value)} />
          <Input label="To (optional)" type="date" value={bTo} onChange={(e) => setBTo(e.target.value)} />
          <Input label="Note (optional)" value={bNote} maxLength={200} onChange={(e) => setBNote(e.target.value)} />
          <Button onClick={addBlackout}>Add dates</Button>
        </div>
        {listMsg && <p role={listMsg.ok ? undefined : "alert"} className={`text-xs mt-2 ${listMsg.ok ? "text-muted" : "text-red-300"}`}>{listMsg.text}</p>}
      </section>

      <section className="mb-6">
        <h4 className={H}>Wording</h4>
        <div className="grid gap-3 max-w-2xl">
          <div>
            <Input label="Spelling" value={edit.spelling} maxLength={10} onChange={(e) => set("spelling", e.target.value)} placeholder="en-US" />
            <p className="text-xs text-muted mt-1">A language tag like en-US</p>
          </div>
          <Input label="Sign-off" value={edit.footer_signoff} maxLength={60} onChange={(e) => set("footer_signoff", e.target.value)} />
          <Input label="Signature" value={edit.footer_signature} maxLength={120} onChange={(e) => set("footer_signature", e.target.value)} />
          <Input label="Opt-out wording" value={edit.opt_out_line} maxLength={400} onChange={(e) => set("opt_out_line", e.target.value)} />
          <p className="text-sm text-fg2 break-words"><span className="text-muted">Footer preview: </span>{footerPreview(edit.footer_signoff, edit.footer_signature, edit.opt_out_line) || "(empty)"}</p>
        </div>
      </section>

      <section className="mb-6">
        <label className="flex items-start gap-2 text-sm text-fg">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={edit.postal_address_required} onChange={(e) => set("postal_address_required", e.target.checked)} />
          <span>Postal address required in the footer</span>
        </label>
        <p className="text-xs text-muted mt-1 ml-6">When on, no email is written until a postal address is saved in Email footer</p>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" loading={busy} disabled={!dirty} onClick={save}>Save changes</Button>
        {msg && <span role={msg.ok ? undefined : "alert"} className={`text-xs break-words min-w-0 ${msg.ok ? "text-green-300" : "text-red-300"}`}>{msg.text}</span>}
      </div>
    </GlassCard>
  );
}

export default function CountryProfiles() {
  const [countries, setCountries] = useState<Country[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [pick, setPick] = useState("");

  const live = useLive<{ countries: Country[] }>("countries", () => call<{ countries: Country[] }>("outreach.country.list"));
  useEffect(() => { if (live.data) { setCountries(live.data.countries); setLoadErr(null); } }, [live.data]);
  useEffect(() => { if (live.error) setLoadErr(live.error); }, [live.error]);
  const reload = live.reload;

  const shown = countries?.find((c) => c.code === pick) ?? countries?.[0] ?? null;

  return (
    <>
      <PageHeader
        title="Country profiles"
        subtitle="The rules for each country: time zones, when emails go out, which days count, and the footer wording."
        right={countries && countries.length > 1 ? (
          <Select aria-label="Country" value={shown?.code ?? ""} onChange={(e) => setPick(e.target.value)} options={countries.map((c) => ({ value: c.code, label: c.name }))} />
        ) : undefined}
      />
      {loadErr && <p role="alert" className="text-sm text-red-300">{loadErr}</p>}
      {!countries && !loadErr && <p className="text-sm text-muted">Loading...</p>}
      {countries && countries.length === 0 && <p className="text-sm text-muted">No country profiles yet.</p>}
      {shown && <Block key={shown.code} country={shown} reload={reload} />}
    </>
  );
}
