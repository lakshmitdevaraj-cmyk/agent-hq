import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import GlassCard from "@/components/GlassCard";
import { Button, DataTable, Input, PopUp, Select, type Column } from "@/components/ui";
import { ShowKeyOnce } from "@/components/settings/MasterKey";
import { call } from "@/lib/api";
import { useLive } from "@/lib/useLive";
import { copyToClipboard } from "@/lib/utils";
import {
  DEFAULT_SCOPE, SCOPES, dateText, eventSummary, lastUsedText, masterKeyCopy, scopeHelp, scopeLabel, sessionStatus,
  signingSecretAsk, testResultText, validateNewKey, webhookAddress,
} from "@/lib/connections";

const say = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** One card that loads on its own. A failure shows here only, with a Retry button. */
function useCard<T>(action: string) {
  const live = useLive<T>(`card:${action}`, () => call<T>(action));
  const loadError = live.error ? say(new Error(live.error), "Something went wrong.") : null;
  return { data: (live.data ?? null) as T | null, loadError, loading: live.loading, load: live.reload };
}

function Card({ title, subtitle, loadError, loading, onRetry, children }: { title: string; subtitle: string; loadError?: string | null; loading?: boolean; onRetry?: () => void; children?: ReactNode }) {
  return (
    <GlassCard className="min-w-0">
      <h3 className="text-base font-semibold text-fg">{title}</h3>
      <p className="mt-1 text-sm text-fg2">{subtitle}</p>
      <div className="mt-4 min-w-0">
        {loadError ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-red">Could not load: {loadError}</p>
            <Button onClick={onRetry}>Retry</Button>
          </div>
        ) : loading && !children ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : (
          children
        )}
      </div>
    </GlassCard>
  );
}

// ---------- 1. AgentMail ----------

type Hook = { id: string; name: string; service?: string; event_count: number; status?: { signed: boolean; last_event_at: string | null; events_30d: number } };
type TestReply = { ok: boolean; before_count?: number; new_events?: number; hint?: string };

function AgentMailCard() {
  const { data, loadError, loading, load } = useCard<Hook[]>("webhook.list");
  const [busy, setBusy] = useState<"" | "create" | "test" | "secret">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [secret, setSecret] = useState("");
  const [changing, setChanging] = useState(false);
  const [copied, setCopied] = useState(false);

  const hook = data?.find((w) => w.service === "agentmail");
  const address = hook ? webhookAddress(typeof window !== "undefined" ? window.location.origin : "", hook.id) : "";

  async function setUp() {
    if (!window.confirm("Set up the AgentMail address for this site?")) return;
    setBusy("create");
    setMsg(null);
    try {
      await call("webhook.create_typed", { name: "AgentMail events", description: "Receives sent, delivered, bounced and received events from AgentMail", service: "agentmail" });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: say(e, "Could not set up.") });
    } finally {
      setBusy("");
    }
  }

  async function test() {
    if (!hook) return;
    setBusy("test");
    setMsg(null);
    try {
      // Events can arrive about 20 seconds late: send once, then keep checking (no new email) for up to 45 seconds.
      const started = Date.now();
      let r = await call<TestReply>("outreach.webhook.test", { webhook_id: hook.id });
      while (!r.ok && Date.now() - started < 45_000) {
        r = await call<TestReply>("outreach.webhook.test", { webhook_id: hook.id, check_only: true, before_count: r.before_count ?? 0 });
      }
      setMsg({ ok: r.ok, text: testResultText(r) });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: say(e, "The test did not run.") });
    } finally {
      setBusy("");
    }
  }

  async function saveSecret() {
    if (!hook || !secret.trim()) return;
    if (hook.status?.signed && !window.confirm(signingSecretAsk)) return;
    setBusy("secret");
    setMsg(null);
    try {
      await call("webhook.set_secret", { id: hook.id, secret: secret.trim() });
      setSecret("");
      setChanging(false);
      setMsg({ ok: true, text: "Signing secret saved." });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: say(e, "Could not save the secret.") });
    } finally {
      setBusy("");
    }
  }

  async function copyAddress() {
    if (!address) return;
    let ok = false;
    try { ok = await copyToClipboard(address); } catch { ok = false; }
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <Card title="AgentMail" subtitle="Inbox and replies" loadError={loadError} loading={loading} onRetry={() => void load()}>
      {data && !hook && (
        <div className="space-y-3">
          <p className="text-sm text-fg2">Replies and bounces are not coming in yet.</p>
          <Button variant="primary" loading={busy === "create"} onClick={() => void setUp()}>Set up</Button>
        </div>
      )}
      {hook && (
        <div className="space-y-4">
          <div>
            <p className="text-label font-medium text-fg2">Receiving address</p>
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-lg border border-line bg-inset px-3 py-2 font-mono text-label text-fg">{address}</code>
              <Button onClick={() => void copyAddress()}>
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
          <p className="text-sm text-fg2">{eventSummary(hook.status)}</p>
          {hook.status?.signed && !changing && (
            <Button onClick={() => { setSecret(""); setMsg(null); setChanging(true); }}>Change signing secret</Button>
          )}
          {hook.status && (!hook.status.signed || changing) && (
            <div className="space-y-2 rounded-lg border border-line bg-inset p-3">
              <p className="text-sm font-semibold text-fg">{hook.status.signed ? "Paste the new signing secret" : "Replies are refused until the signing secret is saved"}</p>
              <div className="flex min-w-0 flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1">
                  <Input label="Signing secret from AgentMail" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="whsec_…" />
                </div>
                <Button variant="primary" loading={busy === "secret"} disabled={!secret.trim()} onClick={() => void saveSecret()}>Save</Button>
                {hook.status.signed && <Button onClick={() => { setSecret(""); setChanging(false); }}>Cancel</Button>}
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button loading={busy === "test"} onClick={() => void test()}>{busy === "test" ? "Testing, up to 45 seconds" : "Test"}</Button>
            {msg && <span className={`text-sm ${msg.ok ? "text-fg2" : "text-red"}`}>{msg.text}</span>}
          </div>
        </div>
      )}
      {!hook && msg && <p className="mt-3 text-sm text-red">{msg.text}</p>}
    </Card>
  );
}

// ---------- 2. Claude connector ----------

type Session = { id: string; client_name: string | null; client: string; redirect_host: string | null; scope: string | null; created_at: string | null; last_used_at: string | null; revoked_at: string | null; live: boolean };

function ConnectorCard() {
  const { data, loadError, loading, load } = useCard<{ sessions: Session[] }>("connector.sessions.list");
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const sessions = data?.sessions ?? [];
  const now = new Date();

  async function revoke(params: Record<string, unknown>, ask: string) {
    if (!window.confirm(ask)) return;
    setWorking(true);
    setError(null);
    try {
      await call("connector.sessions.revoke", params);
      await load();
    } catch (e) {
      setError(say(e, "Could not revoke."));
    } finally {
      setWorking(false);
    }
  }

  const columns: Column<Session>[] = [
    { key: "who", header: "Who", render: (s) => <span className="break-words">{s.client_name || s.client}</span> },
    { key: "in", header: "Signed in", render: (s) => dateText(s.created_at) || "unknown" },
    { key: "used", header: "Last used", render: (s) => lastUsedText(s.last_used_at, now) },
    { key: "status", header: "Status", render: (s) => { const st = sessionStatus(s); return <span className={`tag tag-${st.tone}`}>{st.label}</span>; } },
    { key: "act", header: "", align: "right", render: (s) => sessionStatus(s).canRevoke ? <Button variant="danger" disabled={working} onClick={() => void revoke({ session_id: s.id }, `Revoke this sign-in for ${s.client_name || s.client}?`)}>Revoke</Button> : null },
  ];

  return (
    <Card title="Claude connector" subtitle="Claude (claude.ai, phone and Claude Code) is allowed in through these sign-ins." loadError={loadError} loading={loading} onRetry={() => void load()}>
      {data && (
        <div className="space-y-3">
          <DataTable columns={columns} rows={sessions} rowKey={(s) => s.id} empty="Nobody has signed in through the connector." maxHeight={320} />
          {error && <p className="text-sm text-red">{error}</p>}
          {sessions.some((s) => sessionStatus(s).canRevoke) && (
            <Button variant="danger" disabled={working} onClick={() => void revoke({ all: true }, "Revoke every live sign-in? Claude will have to sign in again.")}>Revoke all</Button>
          )}
        </div>
      )}
    </Card>
  );
}

// ---------- 3. Access keys ----------

type Agent = { id: string; name: string; role: string | null; scope: string | null; key_hint: string | null; key_last_used_at: string | null; revoked: boolean };

function AccessKeysCard() {
  const { data, loadError, loading, load } = useCard<Agent[]>("agent.list");
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [scope, setScope] = useState(DEFAULT_SCOPE);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const now = new Date();

  async function act(id: string, action: string, params: Record<string, unknown>, ask?: string) {
    if (ask && !window.confirm(ask)) return;
    setWorking(id);
    setError(null);
    try {
      await call(action, params);
      await load();
    } catch (e) {
      setError(say(e, "That did not work."));
    } finally {
      setWorking(null);
    }
  }

  function openForm() {
    setName(""); setRole(""); setScope(DEFAULT_SCOPE); setFormError(null); setCreating(true);
  }

  async function create() {
    const v = validateNewKey({ name, role, scope });
    if (!v.ok) { setFormError(v.message); return; }
    setSaving(true);
    setFormError(null);
    try {
      const r = await call<{ api_key: string }>("agent.register", v.request);
      setCreating(false);
      setFresh(r.api_key);
      await load();
    } catch (e) {
      setFormError(say(e, "Could not make the key."));
    } finally {
      setSaving(false);
    }
  }

  const columns: Column<Agent>[] = [
    { key: "name", header: "Name", render: (a) => <span className="break-words font-medium">{a.name}</span> },
    { key: "role", header: "Role", render: (a) => a.role || "" },
    {
      key: "power", header: "Power", width: 150,
      render: (a) => a.revoked || !a.scope ? <span className="text-muted">{scopeLabel(a.scope)}</span> : (
        <Select aria-label={`Power for ${a.name}`} value={a.scope} disabled={working === a.id} options={SCOPES.map((s) => ({ value: s.value, label: s.label }))} onChange={(e) => void act(a.id, "agent.set_scope", { id: a.id, scope: e.target.value })} />
      ),
    },
    { key: "key", header: "Key", render: (a) => (a.key_hint ? <span className="font-mono">…{a.key_hint}</span> : "") },
    { key: "used", header: "Last used", render: (a) => lastUsedText(a.key_last_used_at, now) },
    { key: "status", header: "Status", render: (a) => <span className={`tag ${a.revoked ? "tag-neutral" : "tag-ok"}`}>{a.revoked ? "Revoked" : "Active"}</span> },
    {
      key: "act", header: "", align: "right",
      render: (a) => (
        <div className="flex justify-end gap-2">
          {!a.revoked && <Button disabled={working === a.id} onClick={() => void act(a.id, "agent.revoke", { id: a.id }, `Revoke the key for ${a.name}? The tool stops working at once.`)}>Revoke key</Button>}
          <Button variant="danger" disabled={working === a.id} onClick={() => void act(a.id, "agent.delete", { id: a.id }, `Delete ${a.name}? Its key stops working and the tool is removed.`)}>Delete</Button>
        </div>
      ),
    },
  ];

  return (
    <Card title="Access keys" subtitle="Each tool gets its own key, with only the power you give it." loadError={loadError} loading={loading} onRetry={() => void load()}>
      {data && (
        <div className="space-y-3">
          <DataTable columns={columns} rows={data} rowKey={(a) => a.id} empty="No tool has a key yet." maxHeight={420} />
          {error && <p className="text-sm text-red">{error}</p>}
          <Button variant="primary" onClick={openForm}>New access key</Button>
        </div>
      )}

      <PopUp open={creating} onClose={() => !saving && setCreating(false)} title="New access key" maxWidth="max-w-md">
        <div className="space-y-4">
          <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Sample Tool" autoFocus />
          <Input label="Role (optional)" value={role} onChange={(e) => setRole(e.target.value)} placeholder="Helper" />
          <div>
            <Select label="Power" value={scope} onChange={(e) => setScope(e.target.value)} options={SCOPES.map((s) => ({ value: s.value, label: s.value === DEFAULT_SCOPE ? `${s.label} (default)` : s.label }))} />
            <p className="mt-1.5 text-xs text-muted">{scopeHelp(scope)}</p>
          </div>
          {formError && <p className="text-sm text-red">{formError}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="quiet" disabled={saving} onClick={() => setCreating(false)}>Cancel</Button>
            <Button variant="primary" loading={saving} onClick={() => void create()}>Make key</Button>
          </div>
        </div>
      </PopUp>

      <PopUp open={fresh !== null} onClose={() => setFresh(null)} title="Your new access key" maxWidth="max-w-md">
        {fresh !== null && <ShowKeyOnce secret={fresh} line={masterKeyCopy.onceAgentKey} />}
        <div className="mt-5 flex justify-end">
          <Button variant="primary" onClick={() => setFresh(null)}>Done</Button>
        </div>
      </PopUp>
    </Card>
  );
}

// ---------- 4. CRM ----------

function CrmCard() {
  return (
    <GlassCard className="min-w-0">
      <h3 className="text-base font-semibold text-fg2">CRM — connected after P6</h3>
      <p className="mt-1 text-sm text-muted">Calls booked and replies will be sent to your CRM once it is connected.</p>
    </GlassCard>
  );
}

export default function Connections() {
  return (
    <div className="min-w-0 space-y-5">
      <AgentMailCard />
      <ConnectorCard />
      <AccessKeysCard />
      <CrmCard />
    </div>
  );
}
