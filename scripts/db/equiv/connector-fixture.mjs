// P2b test fixture: the hosted connector (lib/connector) on Neon dev, every change inside one rolled-back transaction.
// Requests are web-standard Request objects sent straight to the connector's handlers (the same ones the Netlify
// functions call), with ctx.run = the test's transaction and ctx.now = a clock the test can set. All data is made up;
// the master key is a random one made for each test and exists only inside its transaction.
import { createHash, randomBytes } from "node:crypto";

export const LOCAL = "http://localhost:8888";
export const LOOPBACK = "http://localhost:43117/callback";
export const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";
export const CLAUDE_CODE_CIMD = "https://claude.ai/oauth/claude-code-client-metadata";
export const b64url = (buf) => Buffer.from(buf).toString("base64url");
export const sha256 = (s) => createHash("sha256").update(s, "utf8").digest("hex");
export const challengeOf = (verifier) => b64url(createHash("sha256").update(verifier, "ascii").digest());
export const newVerifier = () => b64url(randomBytes(48));
const DAY_MS = 86_400_000;

/** A clock the test moves forward: ctx.now() is the real time plus what the test added. */
export function clock() {
  let offset = 0; // real time moves on (History stays in order); the test moves it further
  return { now: () => new Date(Date.now() + offset), add: (ms) => { offset += ms; }, days: (d) => { offset += d * DAY_MS; }, minutes: (m) => { offset += m * 60_000; } };
}

/** A master key for this transaction only (random, never printed). */
export async function masterKey(tx) {
  const key = `ahq_test_${b64url(randomBytes(24))}`;
  await tx`insert into access_keys (id, key_hash, key_hint, kind, scope) values (${`p2b-test-${b64url(randomBytes(6))}`}, ${sha256(key)}, ${key.slice(-4)}, 'master', 'full')`;
  return key;
}

/** An AgentMail stand-in that records every send (the real network is refused in these tests). */
export function agentmailStub() {
  const calls = [];
  return {
    calls,
    inbox: async () => ({ inbox_id: "inbox-p2b", email: "inbox@madeup-own.test", display_name: "Made-up Sender" }),
    setDisplayName: async () => {},
    post: async (path, body) => {
      // Only made-up addresses: a real one never reaches an assertion (or its printed message).
      if (![].concat(body?.to ?? []).every((a) => typeof a === "string" && a.endsWith(".test"))) throw new Error("agentmail stub: a real address was about to be sent to (refused)");
      calls.push({ path, to: body?.to }); return { ok: true, message_id: `am-p2b-${calls.length}`, thread_id: `am-p2b-thread-${calls.length}` }; },
  };
}

/** The handlers' context for one test transaction. */
export function ctxFor(tx, { clk = clock(), am = null, fetch = null, backend = "sql" } = {}) {
  const fetchCalls = [];
  return {
    run: (fn) => fn(tx),
    now: clk.now,
    backend,
    agentmail: async () => am,
    fetch: fetch ?? (async (url) => { fetchCalls.push(String(url)); throw new Error(`network refused in test: ${String(url)}`); }),
    fetchCalls,
  };
}

/** Sends one request to a connector handler and reads the answer. */
export async function send(handler, ctx, method, path, { headers = {}, form = null, json = undefined, base = LOCAL } = {}) {
  const h = new Headers(headers);
  let body;
  if (form) { body = new URLSearchParams(form).toString(); if (!h.has("content-type")) h.set("content-type", "application/x-www-form-urlencoded"); }
  else if (json !== undefined) { body = JSON.stringify(json); if (!h.has("content-type")) h.set("content-type", "application/json"); }
  const res = await handler(new Request(`${base}${path}`, { method, headers: h, body, redirect: "manual" }), ctx);
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { /* html or empty */ }
  return { status: res.status, headers: res.headers, text, json: data };
}

/** Registers a client by DCR, signs in with the master key and exchanges the code. Returns the tokens and the steps. */
export async function signIn(mod, ctx, key, { redirect = LOOPBACK, scope = "alcance.connector offline_access", state = "made-up-state" } = {}) {
  const reg = await send(mod.oauthResponse, ctx, "POST", "/oauth/register", { json: { client_name: "Made-up test client", redirect_uris: [redirect], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] } });
  if (reg.status !== 201) throw new Error(`register ${reg.status} ${reg.text.slice(0, 120)}`);
  const client_id = reg.json.client_id;
  const verifier = newVerifier();
  const params = { response_type: "code", client_id, redirect_uri: redirect, code_challenge: challengeOf(verifier), code_challenge_method: "S256", scope, state, resource: `${LOCAL}/mcp` };
  const page = await send(mod.oauthResponse, ctx, "GET", `/oauth/authorize?${new URLSearchParams(params)}`);
  const post = await send(mod.oauthResponse, ctx, "POST", "/oauth/authorize", { form: { ...params, master_key: key, decision: "approve" } });
  const loc = post.headers.get("location");
  const code = loc ? new URL(loc).searchParams.get("code") : null;
  const tok = code ? await send(mod.oauthResponse, ctx, "POST", "/oauth/token", { form: { grant_type: "authorization_code", code, redirect_uri: redirect, client_id, code_verifier: verifier } }) : null;
  return { client_id, verifier, params, page, post, code, tok, access: tok?.json?.access_token, refresh: tok?.json?.refresh_token };
}

/** One JSON-RPC call to /mcp with a bearer token. */
let rpcId = 0;
export async function rpc(mod, ctx, token, method, params = {}) {
  const headers = { accept: "application/json, text/event-stream", "content-type": "application/json", "mcp-protocol-version": "2025-06-18" };
  if (token) headers.authorization = `Bearer ${token}`;
  return send(mod.mcpResponse, ctx, "POST", "/mcp", { headers, json: { jsonrpc: "2.0", id: ++rpcId, method, params } });
}
/** tools/call, returning { isError, data, raw } where data is the tool's JSON answer. */
export async function tool(mod, ctx, token, name, args = {}) {
  const r = await rpc(mod, ctx, token, "tools/call", { name, arguments: args });
  const result = r.json?.result;
  let data = null; try { data = JSON.parse(result?.content?.[0]?.text ?? "null"); } catch { data = result?.content?.[0]?.text ?? null; }
  return { status: r.status, isError: result?.isError === true, data, raw: r, error: r.json?.error };
}

export const CID = "p2b-camp";
export const DAY = "2027-03-15"; // a Monday, far from today
let seq = 0;
/** A made-up campaign with three leads: two ready drafts (a, b) and one waiting for review (c); one blocked draft (d). */
export async function seed(tx) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign P2b', 'plumber', 'Madeupville, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now(), now(), '{}')`;
  await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ time_zone: "America/Chicago", follow_up_gaps_email: [3, 8, 15], follow_up_gaps_social: [3, 8, 15], postal_address: "1 Made Up Street, Madeupville, TX 77001", daily_send_limit: 30 })})
           on conflict (key) do update set data = excluded.data`;
  for (const id of ["p2b-a", "p2b-b", "p2b-c", "p2b-d"]) {
    const review = id === "p2b-c" ? "check" : id === "p2b-d" ? "blocked" : "ready";
    await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, address, reviews_count, created_at, data)
             values (${id}, ${CID}, ${id}, ${`Made-up Plumbing ${id}`}, ${`owner@${id}.test`}, ${`owner@${id}.test`}, 'Plumber', '1 Made Up St, Madeupville, TX 77001', 20, now(), '{}')`;
    await tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, to_name, subject, body_text, sender_name, step, sequence_total, framework, status, review_status, reviewed_by, review_reasons, created_at, updated_at, data)
             values (${`${id}-e1`}, ${`${CID}/${id}-e1`}, ${CID}, ${id}, ${`owner@${id}.test`}, ${`owner@${id}.test`}, 'Made-up Plumbing', 'plumbing',
                     'Hello Made-up Plumbing team. Would you like a short recording of an assistant answering a call?', 'Made-up Sender', 1, 1, 'one-off', 'drafted',
                     ${review}, ${review === "check" ? null : "lakshmi"}, ${tx.json(review === "check" ? ["Not reviewed yet"] : review === "blocked" ? ["Made-up block reason"] : [])}, ${new Date(Date.UTC(2026, 1, 1, 0, 0, ++seq))}, now(), '{}')`;
  }
}
