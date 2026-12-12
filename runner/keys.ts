// The runner's Apify and Gemini keys. The environment wins when it has one; otherwise the key saved in the app under
// Settings > API keys (service_config) is used, so the keys live in one place. The runner already has the whole database,
// so this exposes nothing new. A key is only ever put into the environment of this process: never printed, logged or
// written to a job (runner/log.ts). A key that cannot be read is left missing: the job that needs it fails with its own code.
import { readServiceKey } from "../netlify/functions/lib/sql/settings.ts";
import type { Q } from "../netlify/functions/lib/sql/leads.ts";

const FROM_SETTINGS = [["apify", "APIFY_TOKEN"], ["gemini", "GEMINI_API_KEY"]] as const;

export async function loadServiceKeys(q: Q, env: Record<string, string | undefined>): Promise<void> {
  for (const [service, name] of FROM_SETTINGS) {
    if (env[name]) continue;
    try {
      const key = await readServiceKey(q, service);
      if (key) env[name] = key;
    } catch { /* never print: a database error can carry a value */ }
  }
}
