// Reads ~/runner.log on the InstaBox machine through the exec call and scans every line with the runner's leaks() scanner.
// The log text only passes through this script's memory. Prints counts, and the runner's own "event=" lines (job ids, kinds, counts,
// codes, which are what the log is allowed to hold); a line the scanner flags is reported by number and kind only, never its text.
import "../db/equiv/ts-ext.mjs";
import { localVar } from "../db/env.mjs";
const { leaks } = await import("../../runner/log.ts");
const key = localVar("INSTABOX_API_KEY");
const headers = { "X-API-Key": key, "Content-Type": "application/json" };
const list = await (await fetch("https://api.instabox.sh/v1/machines", { headers })).json();
const arr = Array.isArray(list) ? list : list.machines ?? list.items ?? [];
const m = arr.find((x) => x.name === "shiftforge");
if (!m) { console.log("machine not found"); process.exit(1); }
const r = await fetch(`https://api.instabox.sh/v1/machines/${encodeURIComponent(m.id)}/exec`, { method: "POST", headers, body: JSON.stringify({ cmd: "cat ~/runner.log" }) });
const body = await r.text();
let text = body;
try { const j = JSON.parse(body); text = typeof j.stdout === "string" ? j.stdout : typeof j.output === "string" ? j.output : Object.values(j).filter((v) => typeof v === "string").join("\n"); } catch { /* plain text */ }
const lines = text.split("\n").filter(Boolean);
const events = lines.filter((l) => /^event=/.test(l));
const other = lines.length - events.length;
const bad = [];
lines.forEach((l, i) => { const k = leaks(l); if (k.length) bad.push(`line ${i + 1}: ${k.join(",")}`); });
const kinds = {};
for (const l of events) { const k = /kind=(\S+)/.exec(l)?.[1]; if (k) kinds[k] = (kinds[k] ?? 0) + 1; }
console.log(`exec status ${r.status}; log lines ${lines.length}; runner event lines ${events.length}; other lines ${other}`);
console.log(`job kinds seen: ${JSON.stringify(kinds)}`);
console.log(bad.length ? `LEAKS flagged in ${bad.length} lines:\n${bad.join("\n")}` : "leaks() scanner: clean (0 lines flagged)");
