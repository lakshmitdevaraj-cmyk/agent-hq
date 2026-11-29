// P2b (C3): Alcance as its own small OAuth 2.1 authorization server for the hosted connector (migration 0020).
//   - Discovery: protected resource metadata (RFC 9728) and authorization server metadata (RFC 8414), with CIMD
//     (client id = a claude.ai metadata URL) and DCR (RFC 7591) as the fallback. Public clients only: PKCE S256, no secret.
//   - Sign-in: Lakshmi types her master key on the sign-in page; it is checked like every key (its hash in
//     access_keys, master only). 5 wrong keys in 15 minutes lock sign-in for 15 minutes (History entry).
//   - Codes: 5 minutes, used once; a replayed code revokes the session it made. Access tokens: 1 hour. Refresh tokens:
//     rotated on every use, dead 90 days after their last use; using a rotated one again revokes the whole session,
//     except once within 30 s, which gets the same new pair (a lost answer; kept encrypted with the old token, 0022).
//   - Every code and token is stored only as its SHA-256 hash and is never logged.
// All times come from deps.now() so tests can set the clock.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import type { Q } from "../sql/leads.ts";
import { identify } from "../sql/access.ts";
import { logConnector } from "./history.ts";
import { CampaignError } from "../sql/campaigns.ts";
import {
  ACCESS_SECONDS, CIMD_HOSTS, CODE_SECONDS, LOCK_MINUTES, LOCK_TRIES, REFRESH_DAYS, SCOPE, SCOPES,
  redirectAllowed, redirectHost, redirectRegistered,
} from "./config.ts";

type Row = Record<string, unknown>;
export type OAuthDeps = { now: () => Date; fetch?: typeof fetch };
export type Client = { id: string; name: string; redirect_uris: string[]; cimd: boolean; shown_as: string };
export type Authz = { client: Client; redirect_uri: string; code_challenge: string; scope: string; state: string | null };
export type Session = { session_id: string; client_id: string; client_name: string; redirect_host: string };

export const hashToken = (t: string): string => createHash("sha256").update(t, "utf8").digest("hex");
const secret = (prefix: string, bytes = 32): string => `${prefix}${randomBytes(bytes).toString("base64url")}`;
const plus = (d: Date, ms: number): Date => new Date(d.getTime() + ms);
const MIN = 60_000;

// ── Discovery ──────────────────────────────────────────────────────────────

export const protectedResourceMetadata = (base: string): Row => ({
  resource: `${base}/mcp`,
  authorization_servers: [base],
  bearer_methods_supported: ["header"],
  scopes_supported: SCOPES,
  resource_name: "Alcance",
});

export const authServerMetadata = (base: string): Row => ({
  issuer: base,
  authorization_endpoint: `${base}/oauth/authorize`,
  token_endpoint: `${base}/oauth/token`,
  registration_endpoint: `${base}/oauth/register`,
  scopes_supported: SCOPES,
  response_types_supported: ["code"],
  response_modes_supported: ["query"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  token_endpoint_auth_methods_supported: ["none"],
  code_challenge_methods_supported: ["S256"],
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
});

// ── Clients ────────────────────────────────────────────────────────────────

/** DCR: a public client whose every redirect is on our list. At most 30 registrations an hour. */
export async function registerClient(q: Q, body: unknown, deps: OAuthDeps): Promise<{ status: number; body: Row }> {
  const b = (body && typeof body === "object" ? body : {}) as Row;
  const bad = (error: string, error_description: string) => ({ status: 400, body: { error, error_description } });
  const uris = b.redirect_uris;
  if (!Array.isArray(uris) || uris.length < 1 || uris.length > 5) return bad("invalid_redirect_uri", "redirect_uris must list 1 to 5 addresses");
  if (!uris.every(redirectAllowed)) return bad("invalid_redirect_uri", "Only https://claude.ai/api/mcp/auth_callback and http://localhost:<port>/callback or http://127.0.0.1:<port>/callback are allowed");
  if (b.token_endpoint_auth_method !== undefined && b.token_endpoint_auth_method !== "none") return bad("invalid_client_metadata", "Only public clients (token_endpoint_auth_method none, PKCE) are supported");
  const grants = b.grant_types === undefined ? ["authorization_code", "refresh_token"] : b.grant_types;
  if (!Array.isArray(grants) || !grants.every((g) => g === "authorization_code" || g === "refresh_token")) return bad("invalid_client_metadata", "grant_types may be authorization_code and refresh_token");
  const now = deps.now();
  const [{ n }] = await q`select count(*)::int as n from oauth_clients where created_at > ${plus(now, -60 * MIN)}`;
  if (Number(n) >= 30) return { status: 429, body: { error: "too_many_requests", error_description: "Too many registrations; try again later" } };
  const name = (typeof b.client_name === "string" && b.client_name.trim() ? b.client_name.trim() : "Unnamed client").slice(0, 100);
  const id = secret("alc_client_", 16);
  await q`insert into oauth_clients (id, client_name, redirect_uris, created_at) values (${id}, ${name}, ${q.json(uris as never)}, ${now})`;
  return { status: 201, body: { client_id: id, client_id_issued_at: Math.floor(now.getTime() / 1000), client_name: name, redirect_uris: uris,
    token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] } };
}

/** Reads a response body up to `max` bytes (null when larger). */
async function readCapped(res: Response, max: number): Promise<string | null> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

/** The client behind a client id: a CIMD document (claude.ai only, https, 3 s, 10 KB) or a DCR registration. */
export async function resolveClient(q: Q, clientId: unknown, deps: OAuthDeps): Promise<Client | null> {
  if (typeof clientId !== "string" || !clientId || clientId.length > 300) return null;
  if (clientId.startsWith("https://")) {
    let u: URL;
    try { u = new URL(clientId); } catch { return null; }
    if (!CIMD_HOSTS.has(u.hostname) || u.port || u.username || u.password || u.hash) return null; // never fetch any other host
    try {
      const res = await (deps.fetch ?? fetch)(clientId, { redirect: "error", headers: { accept: "application/json" }, signal: AbortSignal.timeout(3000) });
      if (!res.ok) return null;
      const text = await readCapped(res, 10_240);
      if (text === null) return null;
      const doc = JSON.parse(text) as Row;
      if (doc.client_id !== clientId || !Array.isArray(doc.redirect_uris) || !doc.redirect_uris.every((x) => typeof x === "string")) return null;
      const name = typeof doc.client_name === "string" && doc.client_name.trim() ? doc.client_name.trim().slice(0, 100) : u.hostname;
      return { id: clientId, name, redirect_uris: doc.redirect_uris as string[], cimd: true, shown_as: u.hostname };
    } catch { return null; }
  }
  const [r] = await q`select id, client_name, redirect_uris from oauth_clients where id = ${clientId}`;
  return r ? { id: String(r.id), name: String(r.client_name), redirect_uris: r.redirect_uris as string[], cimd: false, shown_as: `${String(r.client_name)} (registered by the app itself)` } : null;
}

// ── The sign-in page ───────────────────────────────────────────────────────

export type AuthorizeCheck = { ok: true; authz: Authz } | { ok: false; fatal: string } | { ok: false; redirect: string };

/**
 * Checks an authorization request. A bad client or redirect is `fatal` (an error page; never redirected to). Anything
 * else wrong goes back to the (checked) redirect with an error, as OAuth says.
 */
export async function checkAuthorize(q: Q, p: Row, base: string, deps: OAuthDeps): Promise<AuthorizeCheck> {
  const client = await resolveClient(q, p.client_id, deps);
  if (!client) return { ok: false, fatal: "This app is not known to Alcance (unknown client_id)." };
  const redirect = p.redirect_uri;
  if (!redirectAllowed(redirect) || !redirectRegistered(client.redirect_uris, redirect)) return { ok: false, fatal: "This sign-in wants to go back to an address that is not allowed." };
  const state = typeof p.state === "string" && p.state.length <= 500 ? p.state : null;
  const back = (error: string, error_description: string) => {
    const u = new URL(redirect);
    u.searchParams.set("error", error); u.searchParams.set("error_description", error_description);
    if (state) u.searchParams.set("state", state);
    u.searchParams.set("iss", base);
    return { ok: false as const, redirect: u.toString() };
  };
  if (p.response_type !== "code") return back("unsupported_response_type", "response_type must be code");
  if (p.code_challenge_method !== "S256" || typeof p.code_challenge !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge)) return back("invalid_request", "PKCE with S256 is required");
  if (p.resource !== undefined && p.resource !== "" && p.resource !== `${base}/mcp`) return back("invalid_target", "resource must be this connector's /mcp address");
  const asked = typeof p.scope === "string" && p.scope.trim() ? p.scope.trim().split(/\s+/) : [SCOPE];
  if (!asked.every((s) => SCOPES.includes(s))) return back("invalid_scope", `scope may be ${SCOPES.join(" and ")}`);
  const scope = [...new Set([SCOPE, ...asked])].join(" ");
  return { ok: true, authz: { client, redirect_uri: redirect, code_challenge: p.code_challenge, scope, state } };
}

/** When sign-in is locked, the time the lock ends. */
export async function lockedUntil(q: Q, now: Date): Promise<Date | null> {
  const [r] = await q`select max(locked_until) as u from oauth_signin_failures where kind = 'lock' and locked_until > ${now}`;
  return r?.u ? new Date(r.u as string) : null;
}

/** Notes one wrong key; the 5th within 15 minutes (since the last lock) locks sign-in for 15 minutes. True when it locked. */
export async function recordWrongKey(q: Q, now: Date, where: string): Promise<boolean> {
  await q`insert into oauth_signin_failures (id, kind, at) values (${secret("f_", 9)}, 'failure', ${now})`;
  const [{ n }] = await q`select count(*)::int as n from oauth_signin_failures
                          where kind = 'failure' and at > ${plus(now, -LOCK_MINUTES * MIN)}
                            and at > coalesce((select max(at) from oauth_signin_failures where kind = 'lock'), '-infinity'::timestamptz)`;
  if (Number(n) < LOCK_TRIES) return false;
  const until = plus(now, LOCK_MINUTES * MIN);
  await q`insert into oauth_signin_failures (id, kind, at, locked_until) values (${secret("l_", 9)}, 'lock', ${now}, ${until})`;
  await logConnector(q, `Connector sign-in locked for ${LOCK_MINUTES} minutes after ${LOCK_TRIES} wrong master keys (${where})`, { tries: LOCK_TRIES, minutes: LOCK_MINUTES }, now);
  return true;
}

/** Is this the master key? (Its hash in access_keys, kind master; an agent key is not.) */
export async function isMasterKey(q: Q, key: unknown): Promise<boolean> {
  if (typeof key !== "string" || !key || key.length > 200) return false;
  const who = await identify(q, key);
  return who?.kind === "master";
}

export type SignInResult = { status: "locked"; until: Date } | { status: "wrong_key"; locked: boolean } | { status: "ok"; redirect: string };

/** The sign-in page's Approve: the master key, then a code (5 minutes) and the way back. */
export async function approveSignIn(q: Q, authz: Authz, key: unknown, base: string, deps: OAuthDeps): Promise<SignInResult> {
  const now = deps.now();
  const until = await lockedUntil(q, now);
  if (until) return { status: "locked", until }; // the key is not even looked at while locked
  if (!(await isMasterKey(q, key))) return { status: "wrong_key", locked: await recordWrongKey(q, now, "sign-in page") };
  const code = secret("alc_code_");
  await q`insert into oauth_codes (code_hash, client_id, client_name, redirect_uri, code_challenge, scope, created_at, expires_at)
          values (${hashToken(code)}, ${authz.client.id}, ${authz.client.name}, ${authz.redirect_uri}, ${authz.code_challenge}, ${authz.scope}, ${now}, ${plus(now, CODE_SECONDS * 1000)})`;
  await logConnector(q, `Connector sign-in approved: ${authz.client.cimd ? authz.client.shown_as : "registered client"}, back to ${redirectHost(authz.redirect_uri)}`, { loopback: !authz.redirect_uri.startsWith("https://") }, now);
  const u = new URL(authz.redirect_uri);
  u.searchParams.set("code", code);
  if (authz.state) u.searchParams.set("state", authz.state);
  u.searchParams.set("iss", base);
  return { status: "ok", redirect: u.toString() };
}

/** Cancel: back with access_denied, no code. */
export function cancelSignIn(authz: Authz, base: string): string {
  const u = new URL(authz.redirect_uri);
  u.searchParams.set("error", "access_denied");
  if (authz.state) u.searchParams.set("state", authz.state);
  u.searchParams.set("iss", base);
  return u.toString();
}

// ── The token endpoint ─────────────────────────────────────────────────────

type TokenAnswer = { status: number; body: Row };
const grantError = (error: string, error_description: string, status = 400): TokenAnswer => ({ status, body: { error, error_description } });
const pkce = (verifier: string): string => createHash("sha256").update(verifier, "ascii").digest("base64url");

async function issue(q: Q, sessionId: string, scope: string, now: Date): Promise<TokenAnswer> {
  const access = secret("alc_at_"), refresh = secret("alc_rt_");
  await q`insert into oauth_tokens (token_hash, kind, session_id, created_at, expires_at) values
          (${hashToken(access)}, 'access', ${sessionId}, ${now}, ${plus(now, ACCESS_SECONDS * 1000)}),
          (${hashToken(refresh)}, 'refresh', ${sessionId}, ${now}, ${plus(now, REFRESH_DAYS * 86_400_000)})`;
  return { status: 200, body: { access_token: access, token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: refresh, scope } };
}

// ── The 30-second grace for a lost refresh answer (Lakshmi, 29 Nov; migration 0022) ──────────────────────────────

export const GRACE_SECONDS = 30;
const graceKey = (oldRefresh: string, oldHash: string): Buffer => Buffer.from(hkdfSync("sha256", Buffer.from(oldRefresh, "utf8"), Buffer.from("alcance-refresh-grace-v1"), Buffer.from(oldHash), 32));

/** The new pair, sealed with a key only the old refresh token gives (AES-256-GCM). */
function sealGrace(oldRefresh: string, oldHash: string, pair: Row): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", graceKey(oldRefresh, oldHash), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(pair), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64url");
}

function openGrace(oldRefresh: string, oldHash: string, box: string): Row | null {
  try {
    const b = Buffer.from(box, "base64url");
    const d = createDecipheriv("aes-256-gcm", graceKey(oldRefresh, oldHash), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8")) as Row;
  } catch { return null; }
}

/**
 * A rotated refresh token presented again: within 30 s, once, while the session is live and the new pair's refresh
 * has not been used yet, the same new pair is given again (the client lost the answer). Otherwise null (the caller
 * refuses and revokes the session).
 */
async function graceAnswer(q: Q, t: Row, oldRefresh: string, now: Date): Promise<TokenAnswer | null> {
  const [g] = await q`select grace_box, grace_used_at from oauth_tokens where token_hash = ${t.token_hash as string}`;
  const within = now.getTime() - new Date(t.replaced_at as string).getTime() <= GRACE_SECONDS * 1000;
  if (!within || !g?.grace_box || g.grace_used_at || t.revoked_at || t.session_revoked) return null;
  const pair = openGrace(oldRefresh, String(t.token_hash), String(g.grace_box));
  if (!pair || typeof pair.access_token !== "string" || typeof pair.refresh_token !== "string") return null;
  const [n] = await q`select r.replaced_at, r.revoked_at, a.expires_at as access_expires
                      from oauth_tokens r, oauth_tokens a
                      where r.token_hash = ${hashToken(pair.refresh_token)} and a.token_hash = ${hashToken(pair.access_token)}`;
  if (!n || n.replaced_at || n.revoked_at) return null; // the client already moved on: a replay now is not a lost answer
  await q`update oauth_tokens set grace_used_at = ${now}, grace_box = null where token_hash = ${t.token_hash as string}`;
  await logConnector(q, "Connector: a lost refresh answer was asked for again within 30 s; the same new pair was sent once", {}, now);
  const left = Math.max(1, Math.floor((new Date(n.access_expires as string).getTime() - now.getTime()) / 1000));
  return { status: 200, body: { access_token: pair.access_token, token_type: "Bearer", expires_in: left, refresh_token: pair.refresh_token, scope: pair.scope } };
}

async function revokeSession(q: Q, sessionId: string, now: Date): Promise<void> {
  await q`update connector_sessions set revoked_at = coalesce(revoked_at, ${now}) where id = ${sessionId}`;
  await q`update oauth_tokens set revoked_at = coalesce(revoked_at, ${now}) where session_id = ${sessionId}`;
}

/** POST /oauth/token (form fields): authorization_code (PKCE S256) or refresh_token (rotated). */
export async function token(q: Q, f: Record<string, string>, base: string, deps: OAuthDeps): Promise<TokenAnswer> {
  const now = deps.now();
  if (f.resource && f.resource !== `${base}/mcp`) return grantError("invalid_target", "resource must be this connector's /mcp address");
  if (f.grant_type === "authorization_code") {
    if (!f.code || !f.redirect_uri || !f.client_id || !f.code_verifier) return grantError("invalid_request", "code, redirect_uri, client_id and code_verifier are required");
    const [c] = await q`select * from oauth_codes where code_hash = ${hashToken(f.code)} for update`;
    if (!c) return grantError("invalid_grant", "Unknown code");
    if (c.used_at) {
      if (c.session_id) { await revokeSession(q, String(c.session_id), now); await logConnector(q, "Connector: a sign-in code was used twice; that session was revoked", {}, now); }
      return grantError("invalid_grant", "This code was already used");
    }
    await q`update oauth_codes set used_at = ${now} where code_hash = ${c.code_hash as string}`; // used once, whatever happens next
    if (c.client_id !== f.client_id || c.redirect_uri !== f.redirect_uri) return grantError("invalid_grant", "This code was given to another client or address");
    if (new Date(c.expires_at as string) <= now) return grantError("invalid_grant", "This code has expired");
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(f.code_verifier) || pkce(f.code_verifier) !== c.code_challenge) return grantError("invalid_grant", "The PKCE code_verifier does not match");
    const sessionId = secret("cs_", 12);
    await q`insert into connector_sessions (id, client_id, client_name, redirect_host, scope, created_at, last_used_at)
            values (${sessionId}, ${c.client_id as string}, ${c.client_name as string}, ${redirectHost(String(c.redirect_uri))}, ${c.scope as string}, ${now}, ${now})`;
    await q`update oauth_codes set session_id = ${sessionId} where code_hash = ${c.code_hash as string}`;
    return issue(q, sessionId, String(c.scope), now);
  }
  if (f.grant_type === "refresh_token") {
    if (!f.refresh_token) return grantError("invalid_request", "refresh_token is required");
    const [t] = await q`select t.token_hash, t.session_id, t.expires_at, t.revoked_at, t.replaced_at, s.revoked_at as session_revoked, s.client_id, s.scope
                        from oauth_tokens t join connector_sessions s on s.id = t.session_id
                        where t.token_hash = ${hashToken(f.refresh_token)} and t.kind = 'refresh' for update of t`;
    if (!t) return grantError("invalid_grant", "Unknown refresh token");
    // Grace boxes whose 30 seconds are over are wiped on every refresh call (they could only ever be opened with an old token).
    await q`update oauth_tokens set grace_box = null where grace_box is not null and replaced_at <= ${plus(now, -GRACE_SECONDS * 1000)}`;
    if (t.replaced_at) {
      const grace = await graceAnswer(q, t, f.refresh_token, now);
      if (grace) return grace;
      await revokeSession(q, String(t.session_id), now);
      await logConnector(q, "Connector: an old refresh token was used again; that session was revoked", {}, now);
      return grantError("invalid_grant", "This refresh token was already used");
    }
    if (t.revoked_at || t.session_revoked) return grantError("invalid_grant", "This connection was revoked");
    if (new Date(t.expires_at as string) <= now) return grantError("invalid_grant", "This refresh token has expired (90 days unused)");
    if (f.client_id && f.client_id !== t.client_id) return grantError("invalid_grant", "This refresh token belongs to another client");
    const answer = await issue(q, String(t.session_id), String(t.scope), now);
    // The new pair, kept 30 s for a lost answer, encrypted with the old refresh token (the table never holds a usable token).
    const box = sealGrace(f.refresh_token, String(t.token_hash), { access_token: answer.body.access_token, refresh_token: answer.body.refresh_token, scope: answer.body.scope });
    await q`update oauth_tokens set replaced_at = ${now}, last_used_at = ${now}, grace_box = ${box} where token_hash = ${t.token_hash as string}`;
    // The token that was just rotated may itself have been a grace pair's refresh: that older box can never be used now.
    await q`update oauth_tokens set grace_box = null where session_id = ${t.session_id as string} and token_hash <> ${t.token_hash as string} and grace_box is not null`;
    await q`update connector_sessions set last_used_at = ${now} where id = ${t.session_id as string}`;
    return answer;
  }
  return grantError("unsupported_grant_type", "grant_type must be authorization_code or refresh_token");
}

// ── Using and revoking ─────────────────────────────────────────────────────

/** The session behind a live access token (one statement; notes when it was used), or null. */
export async function verifyAccess(q: Q, tokenText: string | null, now: Date): Promise<Session | null> {
  if (!tokenText || tokenText.length > 200) return null;
  const [r] = await q`with t as (
                        update oauth_tokens set last_used_at = ${now}
                        where token_hash = ${hashToken(tokenText)} and kind = 'access' and revoked_at is null and expires_at > ${now}
                          and session_id in (select id from connector_sessions where revoked_at is null)
                        returning session_id)
                      update connector_sessions s set last_used_at = ${now} from t where s.id = t.session_id
                      returning s.id, s.client_id, s.client_name, s.redirect_host`;
  return r ? { session_id: String(r.id), client_id: String(r.client_id), client_name: String(r.client_name), redirect_host: String(r.redirect_host) } : null;
}

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

/** connector.sessions.list (master only): client, host, created, last used, live. Never a token. */
export async function listSessions(q: Q, now: Date = new Date()): Promise<Row[]> {
  const rows = await q`select s.id, s.client_id, s.client_name, s.redirect_host, s.scope, s.created_at, s.last_used_at, s.revoked_at,
                              (s.revoked_at is null and exists (select 1 from oauth_tokens t where t.session_id = s.id and t.revoked_at is null
                                 and t.expires_at > ${now} and (t.kind = 'access' or t.replaced_at is null))) as live
                       from connector_sessions s order by s.created_at desc limit 200`;
  return rows.map((r) => ({ id: r.id, client_name: r.client_name, client: String(r.client_id).startsWith("https://") ? new URL(String(r.client_id)).hostname : "registered client",
    redirect_host: r.redirect_host, scope: r.scope, created_at: iso(r.created_at), last_used_at: iso(r.last_used_at), revoked_at: iso(r.revoked_at), live: r.live === true }));
}

/** connector.sessions.revoke (master only): one session ({ session_id }) or all ({ all: true }). */
export async function revokeSessions(q: Q, p: Row, now: Date = new Date()): Promise<Row> {
  const one = typeof p.session_id === "string" && p.session_id ? p.session_id : null;
  if (!one && p.all !== true) throw new CampaignError(400, "Give session_id, or all: true", { code: "bad_request" });
  const rows = one
    ? await q`update connector_sessions set revoked_at = coalesce(revoked_at, ${now}) where id = ${one} returning id`
    : await q`update connector_sessions set revoked_at = coalesce(revoked_at, ${now}) where revoked_at is null returning id`;
  const ids = rows.map((r) => String(r.id));
  if (ids.length) await q`update oauth_tokens set revoked_at = coalesce(revoked_at, ${now}) where session_id = any(${ids}) and revoked_at is null`;
  if (one && !ids.length) throw new CampaignError(404, "No such session", { code: "not_found" });
  await logConnector(q, one ? "Connector session revoked" : "All connector sessions revoked", { sessions: ids.length }, now);
  return { revoked: ids.length };
}
