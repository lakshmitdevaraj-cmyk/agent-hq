// P2b (C3): the hosted connector's fixed settings: the public address, the scopes, and the redirect addresses a
// sign-in may go back to. Nothing here reads a key.

export const SCOPE = "alcance.connector";
export const SCOPES = [SCOPE, "offline_access"];
/** claude.ai, Claude Desktop and the mobile apps come back here (exactly). */
export const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";
/** Client ID metadata documents (CIMD) are fetched only from these hosts (Claude Code's is on claude.ai). */
export const CIMD_HOSTS = new Set(["claude.ai"]);
export const ACCESS_SECONDS = 3600;
export const REFRESH_DAYS = 90;
export const CODE_SECONDS = 300;
export const LOCK_TRIES = 5;
export const LOCK_MINUTES = 15;

/**
 * The connector's own address: ALCANCE_PUBLIC_URL when it is set (P5: https://alcance.shiftforge.ai). Without it, the
 * request's origin only for localhost / 127.0.0.1 (local tests); any other origin is never trusted (null).
 */
export function publicBase(requestUrl: string): string | null {
  const set = (process.env.ALCANCE_PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
  if (set) return set;
  let u: URL;
  try { u = new URL(requestUrl); } catch { return null; }
  return u.hostname === "localhost" || u.hostname === "127.0.0.1" ? u.origin : null;
}

const LOOP_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** A loopback callback in its one accepted spelling: http://localhost:<port>/callback or http://127.0.0.1:<port>/callback. */
export function isLoopbackCallback(uri: string): boolean {
  let u: URL;
  try { u = new URL(uri); } catch { return false; }
  if (u.protocol !== "http:" || !LOOP_HOSTS.has(u.hostname)) return false;
  if (u.username || u.password || u.search || u.hash || u.pathname !== "/callback") return false;
  return uri === `http://${u.host}/callback`; // no other spelling (no dot segments, encodings, trailing bits)
}

/** May a sign-in go back to this address? Exactly claude.ai's callback, or a loopback callback on any port. */
export function redirectAllowed(uri: unknown): uri is string {
  if (typeof uri !== "string" || uri.length > 300) return false;
  return uri === CLAUDE_CALLBACK || isLoopbackCallback(uri);
}

/** Is `uri` one of the client's registered addresses? A loopback address matches whatever its port (RFC 8252). */
export function redirectRegistered(registered: string[], uri: string): boolean {
  if (registered.includes(uri)) return true;
  if (!isLoopbackCallback(uri)) return false;
  const host = new URL(uri).hostname;
  return registered.some((r) => {
    try { const u = new URL(r); return u.protocol === "http:" && u.hostname === host && u.pathname === "/callback" && !u.search && !u.hash; } catch { return false; }
  });
}

export const redirectHost = (uri: string): string => new URL(uri).hostname;
export const isLoopback = (uri: string): boolean => isLoopbackCallback(uri);
