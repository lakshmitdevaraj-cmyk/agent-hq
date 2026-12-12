-- P2b follow-up (Lakshmi, 29 Nov 2026): a 30-second grace for a lost refresh answer. When a refresh token is rotated,
-- the new pair is kept for 30 seconds ENCRYPTED WITH THE OLD REFRESH TOKEN (AES-256-GCM, key = HKDF-SHA256 of that
-- token; lib/connector/oauth.ts), so the table still never holds a usable token: only whoever presents the old token
-- again can open it. The first such replay within 30 s gets the same pair (grace_used_at is set and the box wiped); a
-- second replay, or any replay later, is refused and revokes the session, as before. Boxes past 30 s are wiped.
alter table oauth_tokens
  add column grace_box text,
  add column grace_used_at timestamptz;
create index oauth_tokens_grace on oauth_tokens (replaced_at) where grace_box is not null;
