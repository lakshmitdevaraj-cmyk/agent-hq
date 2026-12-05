import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import GlassCard from "@/components/GlassCard";
import { Button, PopUp } from "@/components/ui";
import { ApiError, call, setApiKey } from "@/lib/api";
import { copyToClipboard } from "@/lib/utils";
import { masterKeyCopy } from "@/lib/connections";

/** A new key shown once: read-only box, Copy button, and the "only time" line. The key lives only in the caller's state. */
export function ShowKeyOnce({ secret, line = masterKeyCopy.once }: { secret: string; line?: string }) {
  const [note, setNote] = useState<"" | "copied" | "refused">("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    let ok = false;
    try {
      ok = await copyToClipboard(secret);
    } catch {
      ok = false;
    }
    setNote(ok ? "copied" : "refused");
    clearTimeout(timer.current);
    if (ok) timer.current = setTimeout(() => setNote(""), 2000);
  }

  return (
    <div className="space-y-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <input
          readOnly
          value={secret}
          aria-label="New key"
          onFocus={(e) => e.currentTarget.select()}
          className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-inset px-3 font-mono text-sm text-fg focus:border-primary focus:outline-none"
        />
        <Button onClick={() => void copy()}>
          {note === "copied" ? <Check size={14} /> : <Copy size={14} />}
          {note === "copied" ? masterKeyCopy.copied : "Copy"}
        </Button>
      </div>
      {note === "refused" && <p className="text-xs text-fg2">{masterKeyCopy.copyRefused}</p>}
      <p className="text-sm font-semibold text-fg">{line}</p>
    </div>
  );
}

/** The "Master key" card for the API keys section. The key is never shown, except once right after it is changed. */
export function ChangeMasterKey() {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);

  async function change() {
    setBusy(true);
    setError(null);
    try {
      const r = await call<{ api_key: string }>("auth.rotate", { confirm: true });
      // The old key no longer works, so save the new one in this browser before anything else.
      setApiKey(r.api_key);
      setAsking(false);
      setFresh(r.api_key);
    } catch (e) {
      setAsking(false);
      setError(e instanceof ApiError || e instanceof Error ? e.message : "Could not change the key.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <GlassCard>
      <h3 className="text-base font-semibold text-fg">Master key</h3>
      <p className="mt-1 text-sm text-fg2">{masterKeyCopy.card}</p>
      {error && <p className="mt-3 text-sm text-red">{error}</p>}
      <div className="mt-4">
        <Button onClick={() => { setError(null); setAsking(true); }}>Change master key</Button>
      </div>

      <PopUp open={asking} onClose={() => !busy && setAsking(false)} title="Change master key" maxWidth="max-w-md">
        <p className="text-sm text-fg2">{masterKeyCopy.confirm}</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="quiet" disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void change()}>Change key</Button>
        </div>
      </PopUp>

      <PopUp open={fresh !== null} onClose={() => setFresh(null)} title="Your new master key" maxWidth="max-w-md">
        {fresh !== null && <ShowKeyOnce secret={fresh} />}
        <div className="mt-5 flex justify-end">
          <Button variant="primary" onClick={() => setFresh(null)}>Done</Button>
        </div>
      </PopUp>
    </GlassCard>
  );
}
