import { useEffect, useState } from "react";
import { KeyRound, Loader2 } from "lucide-react";
import ThemeSwitch from "./ThemeSwitch";
import { acceptKey, signInNeeded, verifyKey, SIGNIN_EVENT } from "@/lib/api";

/**
 * Full-screen "paste your API key" prompt. Shown when the server says this
 * browser has no (valid) key. The key is the one on the Integrations page of a
 * browser that is already signed in.
 */
export default function SignInGate() {
  const [open, setOpen] = useState(signInNeeded);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(SIGNIN_EVENT, show);
    if (signInNeeded()) show();
    return () => window.removeEventListener(SIGNIN_EVENT, show);
  }, []);

  if (!open) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const key = value.trim();
    if (!key) return;
    setBusy(true);
    setErr(null);
    try {
      // The key is saved only after the server accepts it.
      if (await verifyKey(key)) {
        acceptKey(key);
        window.location.reload();
        return;
      }
      setErr("That key was not accepted. Copy it again from a signed-in browser.");
    } catch {
      setErr("Could not reach the server. Try again.");
    }
    setBusy(false);
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-bg/90 backdrop-blur-sm px-4">
      <form onSubmit={submit} className="w-full max-w-md rounded-2xl border border-line bg-card p-6">
        <div className="flex items-center gap-3 mb-2">
          <KeyRound size={20} className="text-primary" />
          <h2 className="font-display text-xl font-bold text-fg">Sign in</h2>
        </div>
        <p className="text-sm text-fg2 mb-4">
          Paste your Alcance API key. You can copy it from the Integrations page in a browser that is already signed in.
        </p>
        <input
          autoFocus
          type="password"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="ahq_…"
          className="w-full px-3 py-2 rounded-lg bg-inset border border-line text-fg text-sm font-mono focus:outline-none focus:border-primary/60"
        />
        {err && <div className="text-xs text-red-300 mt-2">{err}</div>}
        <button
          type="submit"
          disabled={busy || !value.trim()}
          className="mt-4 w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-primary/20 hover:bg-primary/30 border border-primary/40 text-primary text-sm font-bold transition disabled:opacity-40"
        >
          {busy && <Loader2 size={14} className="animate-spin" />} Sign in
        </button>
        <div className="mt-4 flex items-center justify-between">
          <span className="text-label text-fg2">Theme</span>
          <ThemeSwitch />
        </div>
      </form>
    </div>
  );
}
