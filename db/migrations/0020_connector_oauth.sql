-- P2b (C3): the hosted connector's sign-in (OAuth 2.1 + PKCE, lib/connector/oauth.ts). Alcance is its own small
-- authorization server: Lakshmi types her master key on the sign-in page, Claude gets a 1-hour access token and a
-- refresh token (rotated on every use, dead after 90 days unused). Every code and token is stored ONLY as its SHA-256
-- hash; none is ever logged or written to History.

-- Clients registered by DCR (RFC 7591). Claude's CIMD clients (a client id that is a claude.ai URL) are not stored:
-- their document is fetched at sign-in.
create table oauth_clients (
  id text primary key,
  client_name text not null,
  redirect_uris jsonb not null check (jsonb_typeof(redirect_uris) = 'array' and jsonb_array_length(redirect_uris) between 1 and 5),
  created_at timestamptz not null
);
create index oauth_clients_created on oauth_clients (created_at desc);

-- One sign-in = one session (what Lakshmi sees in Connections and revokes).
create table connector_sessions (
  id text primary key,
  client_id text not null,
  client_name text not null,
  redirect_host text not null,
  scope text not null,
  created_at timestamptz not null,
  last_used_at timestamptz,
  revoked_at timestamptz
);

-- Authorization codes: 5 minutes, used once. session_id is set when the code is exchanged (a replayed code revokes it).
create table oauth_codes (
  code_hash text primary key,
  client_id text not null,
  client_name text not null,
  redirect_uri text not null,
  code_challenge text not null,
  scope text not null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  session_id text references connector_sessions (id) on delete cascade,
  check (expires_at > created_at)
);

-- Access and refresh tokens. replaced_at: a refresh token that was rotated (using it again revokes the session).
create table oauth_tokens (
  token_hash text primary key,
  kind text not null check (kind in ('access', 'refresh')),
  session_id text not null references connector_sessions (id) on delete cascade,
  created_at timestamptz not null,
  last_used_at timestamptz,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  replaced_at timestamptz,
  check (expires_at > created_at)
);
create index oauth_tokens_session on oauth_tokens (session_id);

-- Wrong master keys on the sign-in (and approve) page: 5 in 15 minutes lock sign-in for 15 minutes. kind 'lock' rows
-- carry the end of the lock. No key, no address is stored.
create table oauth_signin_failures (
  id text primary key,
  kind text not null check (kind in ('failure', 'lock')),
  at timestamptz not null,
  locked_until timestamptz,
  check ((kind = 'lock') = (locked_until is not null))
);
create index oauth_signin_failures_at on oauth_signin_failures (at desc);
