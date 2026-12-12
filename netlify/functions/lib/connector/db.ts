// P2b (C3): the connector's database runner, and what a page or API says when the database can't be reached.
//   - retrying(run): tries a transaction again (up to twice, short pauses) ONLY when the connection never opened
//     (connect timeout, DNS failure, refused): no statement ran, so trying again can't do anything twice.
//   - unreachable(): a plain 503 instead of a crash page with a stack trace.
import type { Runner } from "../sql/send.ts";

const NEVER_CONNECTED = new Set(["CONNECT_TIMEOUT", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "ENETUNREACH", "EHOSTUNREACH"]);

/** Did this error happen before any connection was made (so nothing ran)? */
export function neverConnected(e: unknown): boolean {
  const code = (e as { code?: unknown })?.code;
  if (typeof code === "string" && NEVER_CONNECTED.has(code)) return true;
  const msg = String((e as { message?: unknown })?.message ?? "");
  return /\b(CONNECT_TIMEOUT|queryA ECONNREFUSED|getaddrinfo (ENOTFOUND|EAI_AGAIN))\b/.test(msg);
}

export function retrying(run: Runner, { tries = 3, pauseMs = 400 }: { tries?: number; pauseMs?: number } = {}): Runner {
  const retried = async (fn: Parameters<Runner>[0]) => {
    let last: unknown;
    for (let i = 0; i < tries; i++) {
      try { return await run(fn); } catch (e) {
        if (!neverConnected(e)) throw e;
        last = e;
        if (i < tries - 1) await new Promise((r) => setTimeout(r, pauseMs * (i + 1)));
      }
    }
    throw last;
  };
  return retried as Runner;
}

/** A 503 for when the database can't be reached: an HTML page for the sign-in and approve pages, JSON for the rest. */
export function unreachable(req: Request): Response {
  const accept = req.headers.get("accept") ?? "";
  const html = req.method === "GET" ? accept.includes("text/html") : (req.headers.get("content-type") ?? "").includes("form-urlencoded");
  const text = "Alcance couldn't reach its database just now. Nothing was changed. Please try again in a minute.";
  const headers = { "cache-control": "no-store", "retry-after": "30" };
  if (html) {
    return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Try again</title></head><body style="font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 16px"><h1>Try again in a minute</h1><p>${text}</p><p>Go back and press the button again.</p></body></html>`,
      { status: 503, headers: { ...headers, "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", "x-frame-options": "DENY" } });
  }
  return new Response(JSON.stringify({ error: "temporarily_unavailable", error_description: text }), { status: 503, headers: { ...headers, "content-type": "application/json" } });
}

/** Wraps a handler: a database that can't be reached answers 503 (never a crash page); anything else is logged short and answers 500. */
export function guarded(handler: (req: Request) => Promise<Response>): (req: Request) => Promise<Response> {
  return async (req) => {
    try { return await handler(req.clone()); } catch (e) {
      const code = (e as { code?: unknown })?.code;
      console.error(`[connector] ${new URL(req.url).pathname}: ${String(code ?? (e as Error)?.name ?? "error")}`); // no message text: it may hold a host or data
      if (neverConnected(e)) return unreachable(req);
      return new Response(JSON.stringify({ error: "server_error", error_description: "Something went wrong in Alcance. Nothing secret is shown here." }), { status: 500, headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }
  };
}
