// Preloaded into the local app (scripts/ui/dev-app.mjs): fetch and http(s) may only reach this Mac, so nothing can be
// sent, spent or scraped while screens are checked (AgentMail, Gemini, Apify). Postgres connects over TLS directly and
// is not affected.
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);
const refuse = (host) => Object.assign(new Error(`blocked in local screen testing: ${host}`), { code: "EBLOCKED" });
const isLocal = (host) => !host || LOCAL.has(host) || host.endsWith(".localhost");

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const host = new URL(typeof input === "string" || input instanceof URL ? input : input.url).hostname;
  if (!isLocal(host)) throw refuse(host);
  return realFetch(input, init);
};

for (const mod of [http, https]) {
  for (const name of ["request", "get"]) {
    const real = mod[name];
    mod[name] = function (a, b, c) {
      const url = typeof a === "string" || a instanceof URL ? new URL(a) : null;
      const options = url ? (typeof b === "object" ? b : {}) : a ?? {};
      const host = options.hostname ?? options.host?.split(":")[0] ?? url?.hostname;
      if (!isLocal(host) && !options.socketPath) throw refuse(host);
      return real.call(this, a, b, c);
    };
  }
}
syncBuiltinESMExports();
