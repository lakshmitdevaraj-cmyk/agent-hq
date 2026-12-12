// P2b (C3): the AgentMail adapter for send_approved_plan (the AgentMail shape lib/sql/send.ts expects).
// NOTE: a copy of command.ts's agentmailFetch / getOrCreateCampaignInbox / ensureInboxDisplayName, which are private to
// that file. The clean version moves them to lib/agentmail.ts and command.ts imports them (an edit to command.ts that
// removes lines, so it waits for Lakshmi's OK). Keep the two copies the same until then.
import type { AgentMail } from "../sql/send.ts";
import type { Q } from "../sql/leads.ts";
import { readServiceKey, readSettings } from "../sql/settings.ts";

const base = () => process.env.AGENTMAIL_TEST_BASE_URL || "https://api.agentmail.to/v0";
type Inbox = { inbox_id: string; email?: string; display_name?: string };

async function amFetch(key: string, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${base()}${path}`, { ...init, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
}

async function campaignInbox(key: string, campaignName: string, preferredId?: string): Promise<Inbox> {
  if (preferredId) {
    const r = await amFetch(key, `/inboxes/${encodeURIComponent(preferredId)}`);
    if (r.ok) return (await r.json()) as Inbox;
    throw new Error(`The sending inbox chosen in Settings (${preferredId}) could not be found in AgentMail (${r.status}). Pick another one in Settings.`);
  }
  const listR = await amFetch(key, "/inboxes?limit=10");
  if (listR.ok) {
    const body = (await listR.json()) as { inboxes?: Inbox[] };
    if (body.inboxes && body.inboxes.length > 0) return body.inboxes[0];
  }
  const createR = await amFetch(key, "/inboxes", { method: "POST", body: JSON.stringify({ display_name: campaignName.slice(0, 80) }) });
  if (!createR.ok) throw new Error(`AgentMail inbox create failed (${createR.status}): ${(await createR.text()).slice(0, 200)}`);
  return (await createR.json()) as Inbox;
}

async function displayName(key: string, inboxId: string, desired: string, current?: string): Promise<string> {
  const target = desired.replace(/["\r\n]/g, "").trim();
  if (!target) return current ?? "";
  if (current && current === target) return current;
  const r = await amFetch(key, `/inboxes/${encodeURIComponent(inboxId)}`, { method: "PATCH", body: JSON.stringify({ display_name: target }) });
  if (!r.ok) { console.warn(`[agentmail] display_name patch failed (${r.status})`); return current ?? ""; }
  return target;
}

/** AgentMail with the key from Settings (service_config), or null when no key is saved (the send is then refused). */
export async function agentmailFromSettings(q: Q): Promise<AgentMail | null> {
  const key = await readServiceKey(q, "agentmail");
  if (!key) return null;
  const settings = await readSettings(q);
  const preferred = typeof settings.sending_inbox_id === "string" && settings.sending_inbox_id ? settings.sending_inbox_id : undefined;
  return {
    inbox: async (name) => campaignInbox(key, name, preferred),
    setDisplayName: async (id, name, current) => { await displayName(key, id, name, current); },
    post: async (path, body) => {
      const r = await amFetch(key, path, { method: "POST", body: JSON.stringify(body) });
      return r.ok ? { ok: true, ...((await r.json()) as { message_id?: string; thread_id?: string }) } : { ok: false, status: r.status, text: await r.text() };
    },
  };
}
