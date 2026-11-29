// P2b (C3): the connector's plain server-rendered pages: the sign-in page, error pages and the approve page. No SPA
// change. Every page: a strict CSP with a fresh nonce, frame-ancestors 'none' (no clickjacking of Approve), no-store,
// no referrer. Text from the database is put on the approve page with textContent only (never as HTML).
import { randomBytes } from "node:crypto";
import type { Authz } from "./oauth.ts";
import { isLoopback, redirectHost } from "./config.ts";

const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

const STYLE = `body{font:16px/1.5 system-ui,-apple-system,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;color:#1d1d1f;background:#fff}
h1{font-size:22px}.host{font-size:28px;font-weight:700;margin:8px 0 4px;word-break:break-all}.muted{color:#666;font-size:14px}
.warn{background:#fff4e5;border:1px solid #f0b35a;padding:10px 12px;border-radius:8px}.err{background:#fdecec;border:1px solid #e57373;padding:10px 12px;border-radius:8px}
ul{padding-left:20px}li{margin:4px 0}label{display:block;margin-top:16px;font-weight:600}input[type=password]{width:100%;font-size:16px;padding:8px;box-sizing:border-box}
.row{display:flex;gap:12px;margin-top:16px}button{font-size:16px;padding:10px 18px;border-radius:8px;border:1px solid #888;background:#f5f5f7;cursor:pointer}
button.go{background:#1d6b45;color:#fff;border-color:#1d6b45}table{border-collapse:collapse;width:100%;font-size:14px}td,th{border-bottom:1px solid #ddd;padding:6px 4px;text-align:left;vertical-align:top}
pre{white-space:pre-wrap;background:#f7f7f7;padding:8px;border-radius:6px;font-size:13px}
@media (prefers-color-scheme:dark){body{background:#111;color:#eee}.muted{color:#aaa}.warn{background:#3a2a10}.err{background:#3a1515}button{background:#222;color:#eee}pre{background:#1b1b1b}}`;

export type Page = { status: number; html: string; headers: Record<string, string> };

/** Security headers for a page. `formTo`: an origin the page's form may go on to (the sign-in's redirect). */
function headers(nonce: string, formTo: string[] = []): Record<string, string> {
  return {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self'; form-action 'self'${formTo.map((o) => ` ${o}`).join("")}; frame-ancestors 'none'; base-uri 'none'`,
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };
}

function shell(nonce: string, title: string, body: string, script = ""): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">
<title>${esc(title)}</title><style nonce="${nonce}">${STYLE}</style></head><body>${body}${script ? `<script nonce="${nonce}">${script}</script>` : ""}</body></html>`;
}
const newNonce = () => randomBytes(16).toString("base64");

export const LEVELS = [
  ["Read", "today's numbers, the send plan, replies, sent emails, follow-ups due, leads, the weekly report and health."],
  ["Safe changes", "write drafts (never Ready by themselves, never by Gemini), add leads, record a social message or a reply you had, stop a lead."],
  ["Needs your approval", "sending, and marking drafts Ready. Claude can only ask: you approve each request here in Alcance. A \"yes\" in chat is never an approval."],
] as const;

/** The sign-in page (GET /oauth/authorize, and again after a wrong key). */
export function signInPage(authz: Authz, opts: { message?: string; status?: number } = {}): Page {
  const nonce = newNonce();
  const host = redirectHost(authz.redirect_uri);
  const loop = isLoopback(authz.redirect_uri);
  const hidden = { response_type: "code", client_id: authz.client.id, redirect_uri: authz.redirect_uri, code_challenge: authz.code_challenge, code_challenge_method: "S256", scope: authz.scope, ...(authz.state ? { state: authz.state } : {}) };
  const body = `<h1>Claude wants to connect to Alcance</h1>
<p class="muted">After you approve, the sign-in goes back to:</p>
<p class="host">${esc(host)}</p>
<p class="muted">App: ${esc(authz.client.shown_as)}</p>
${loop ? `<p class="warn"><b>This is a loopback address (this computer).</b> Approve only if you just started Claude Code on this computer yourself. A web page or a message asking you to approve this is not from you.</p>`
    : `<p class="warn"><b>Approve only if you just pressed Connect in your own Claude account.</b> If someone sent you this link, press Cancel: approving would connect <i>their</i> Claude to your Alcance.</p>`}
${opts.message ? `<p class="err">${esc(opts.message)}</p>` : ""}
<p>What Claude will be able to do:</p>
<ul>${LEVELS.map(([k, v]) => `<li><b>${esc(k)}:</b> ${esc(v)}</li>`).join("")}</ul>
<p class="muted">Never: delete anything, Settings, keys, webhooks, data import or export, Gemini drafting, lead-finding runs.</p>
<form method="post" action="/oauth/authorize">
${Object.entries(hidden).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("\n")}
<label for="k">Your Alcance master key</label>
<input id="k" type="password" name="master_key" autocomplete="current-password" required>
<div class="row"><button class="go" type="submit" name="decision" value="approve">Approve</button>
<button type="submit" name="decision" value="cancel" formnovalidate>Cancel</button></div>
</form>`;
  return { status: opts.status ?? 200, html: shell(nonce, "Connect Claude to Alcance", body), headers: headers(nonce, [new URL(authz.redirect_uri).origin]) };
}

export function errorPage(status: number, title: string, message: string): Page {
  const nonce = newNonce();
  return { status, html: shell(nonce, title, `<h1>${esc(title)}</h1><p class="err">${esc(message)}</p>`), headers: headers(nonce) };
}

/**
 * The approve page shell (GET /approve/<id>): it holds no data. Nothing is sent until she presses the button
 * (Lakshmi, 29 Nov: an old key saved in a browser used to be sent by itself and counted as a wrong try). The button
 * uses the typed key, else the one the app saved in this browser; a refused saved key is not sent again. It then fetches the list and posts Approve / Cancel with the key in a header
 * (X-API-Key), never a cookie, so another site can't approve for her.
 */
export function approvePage(id: string): Page {
  const nonce = newNonce();
  const body = `<h1>Approve a request from Claude</h1>
<p class="muted">Claude asked for this. Nothing happens until you tap Approve here. A "yes" in chat is never an approval.</p>
<div id="ask"><label for="k">Your Alcance master key</label><input id="k" type="password" autocomplete="current-password"><p id="saved" class="muted"></p>
<div class="row"><button id="load" class="go" type="button">Show the request</button></div></div>
<p id="msg"></p><div id="list"></div>
<div id="act" class="row" hidden><button id="ok" class="go" type="button">Approve</button><button id="no" type="button">Cancel the request</button></div>`;
  const script = `(()=>{const id=${JSON.stringify(id)};const $=(s)=>document.getElementById(s);let key="",saved="";
try{saved=localStorage.getItem("agent_hq_api_key")||""}catch(e){}
$("saved").textContent=saved?"A key saved in this browser will be used when you press the button (or type one to use that instead). Nothing is sent before you press it.":"";
const say=(t,bad)=>{$("msg").textContent=t;$("msg").className=bad?"err":"muted"};
const post=(verb)=>fetch("/approve/"+encodeURIComponent(id)+"/"+verb,{method:"POST",headers:{"content-type":"application/json","x-api-key":key},body:"{}",credentials:"omit",cache:"no-store"}).then(async r=>({ok:r.ok,status:r.status,body:await r.json().catch(()=>({}))}));
const cell=(tr,v)=>{const td=document.createElement("td");if(typeof v==="object"&&v){const p=document.createElement("pre");p.textContent=v.text;td.appendChild(p)}else td.textContent=v==null?"":String(v);tr.appendChild(td)};
const show=(d)=>{const l=$("list");l.textContent="";const h=document.createElement("p");h.textContent=(d.kind==="send_plan"?"Send these "+d.items.length+" emails, once, within 24 hours":"Mark these "+d.items.length+" drafts Ready")+" (status: "+d.status+", open until "+d.expires_at+")";l.appendChild(h);
const t=document.createElement("table");const hr=document.createElement("tr");(d.kind==="send_plan"?["Business","Step","Subject","Address"]:["Business","Step","Subject","Address","Text and checks"]).forEach(x=>{const th=document.createElement("th");th.textContent=x;hr.appendChild(th)});t.appendChild(hr);
d.items.forEach(i=>{const tr=document.createElement("tr");cell(tr,i.business);cell(tr,i.step);cell(tr,i.subject);cell(tr,i.to_email);if(d.kind==="mark_ready")cell(tr,{text:(i.body_text||"")+"\\n\\nChecks: "+(i.review_status||"")+" "+((i.review_reasons||[]).join("; "))});t.appendChild(tr)});l.appendChild(t);$("act").hidden=d.status!=="pending"};
const load=async()=>{const typed=$("k").value.trim();key=typed||saved;if(!key){say("Type your master key first.",true);return}const r=await post("view");if(!r.ok){say(r.body.error||("Refused ("+r.status+")"),true);if(r.status===401){key="";if(!typed){saved="";$("saved").textContent=""}}return}$("ask").hidden=true;say("");show(r.body)};
$("load").onclick=load;$("ok").onclick=async()=>{const r=await post("approve");say(r.ok?"Approved. Claude can now do exactly this, once, within 24 hours.":(r.body.error||"Refused"),!r.ok);if(r.ok)$("act").hidden=true};
$("no").onclick=async()=>{const r=await post("cancel");say(r.ok?"Cancelled. Nothing will be sent or changed.":(r.body.error||"Refused"),!r.ok);if(r.ok)$("act").hidden=true};
})();`;
  return { status: 200, html: shell(nonce, "Approve a request", body, script), headers: headers(nonce) };
}
