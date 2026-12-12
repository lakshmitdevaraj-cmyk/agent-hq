import { useRef, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import { Button, PopUp } from "@/components/ui";
import { call } from "@/lib/api";
import { useJob } from "@/lib/useJob";
import { confirmText, insertAt, type InboxItem, type SendPreview } from "@/lib/inbox";

type LibLink = { id: string; name: string; url: string; type?: string };
type Form = { slug: string; title: string; active: boolean };
const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** The reply box: empty at first (no AI step), with two buttons that put a link at the cursor. Sending always asks first. */
export default function ReplyComposer({ item, onSent }: { item: InboxItem; onSent: () => void | Promise<void> }) {
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const [picker, setPicker] = useState<"links" | "forms" | null>(null);
  const [links, setLinks] = useState<LibLink[] | null>(null);
  const [forms, setForms] = useState<Form[] | null>(null);
  const [pickErr, setPickErr] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const stopped = item.opt_out || item.lead_status === "do_not_contact";
  // "Draft reply": the backup writer (Gemini) writes a draft as a runner job; it lands in the box marked "check", never sent by itself.
  const [drafted, setDrafted] = useState(false);
  const draft = useJob(async () => {
    try {
      const r = await call<{ reply_draft?: { text?: string } }>("outreach.replies.get", { id: item.id });
      const t = r.reply_draft?.text;
      if (t) { setText(t); setDrafted(true); }
    } catch { /* the job text still says it finished */ }
  });

  function put(snippet: string) {
    const el = box.current;
    const r = insertAt(text, el ? el.selectionStart : text.length, snippet);
    setText(r.text);
    setTimeout(() => { el?.focus(); el?.setSelectionRange(r.caret, r.caret); }, 0);
  }

  async function open(kind: "links" | "forms") {
    setPicker(kind); setPickErr(null);
    try {
      if (kind === "links") setLinks((await call<{ links: LibLink[] }>("links.list", {})).links ?? []);
      else setForms((await call<Form[]>("form.list", {})) ?? []);
    } catch (e) { setPickErr(message(e, "Could not load the list")); }
  }
  async function chooseLink(l: LibLink) {
    setWorking(true); setPickErr(null);
    try {
      const r = await call<{ url: string }>("links.build", { id: l.id, ...(item.campaign_id ? { campaign_id: item.campaign_id } : {}) });
      put(r.url); setPicker(null);
    } catch (e) { setPickErr(message(e, "Could not build the link")); } finally { setWorking(false); }
  }
  async function chooseForm(f: Form) {
    if (!item.lead_id) return;
    setWorking(true); setPickErr(null);
    try {
      const r = await call<{ url: string }>("form.link", { slug: f.slug, lead_id: item.lead_id });
      put(r.url); setPicker(null);
    } catch (e) { setPickErr(message(e, "Could not make the link")); } finally { setWorking(false); }
  }

  async function send() {
    const resend = !!item.our_reply;
    setSending(true); setErr(null); setSent(null);
    try {
      const pv = await call<SendPreview>("outreach.reply.send", { id: item.id, text, preview: true, resend });
      if (!confirm(confirmText(pv))) return;
      const r = await call<{ to: string }>("outreach.reply.send", { id: item.id, text, resend });
      setSent(`Sent to ${r.to} in the same thread.`);
      setText("");
      await onSent();
    } catch (e) { setErr(message(e, "Could not send the reply")); } finally { setSending(false); }
  }

  const activeForms = (forms ?? []).filter((f) => f.active !== false);
  return (
    <section className="space-y-2 rounded-lg border border-line bg-card p-3" aria-label="Reply">
      <h3 className="text-sm font-semibold text-fg">Reply</h3>
      {item.our_reply && <p className="text-sm text-fg2">You already replied on {new Date(item.our_reply.sent_at).toLocaleString()}. Sending again adds another message to the thread.</p>}
      <div className="flex flex-wrap gap-2">
        <Button className="!h-9 !px-3" onClick={() => void open("links")} disabled={stopped}>Insert link</Button>
        <Button className="!h-9 !px-3" onClick={() => void open("forms")} disabled={stopped || !item.lead_id} title={item.lead_id ? undefined : "This reply is not matched to a lead"}>Lead's form link</Button>
        <Button className="!h-9 !px-3" onClick={() => void draft.start("write_reply", { reply_id: item.id })} disabled={stopped || draft.running} data-testid="draft-reply"
          title="Gemini writes a draft for you to check. It is never sent by itself.">Draft reply</Button>
      </div>
      {draft.text && (
        <p className="text-label text-fg2" role="status" data-testid="draft-status">
          {draft.text}{draft.paused && <button type="button" onClick={() => void draft.resume()} className="ml-2 text-primary hover:underline">Resume</button>}
        </p>
      )}
      {drafted && <p className="text-label text-fg2">Written by Gemini. Read it and change what you like before you send.</p>}
      <textarea
        ref={box} value={text} onChange={(e) => setText(e.target.value)} rows={9} disabled={stopped}
        aria-label="Your reply" placeholder="Write your reply. The footer is added when it is sent."
        className="w-full rounded-lg border border-line bg-card p-3 text-sm leading-relaxed text-fg placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-50"
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" loading={sending} disabled={stopped || !text.trim()} onClick={() => void send()} data-testid="send-reply"
          title="Sends through AgentMail as a reply in the same thread. Asks first; never automatic.">Send reply</Button>
        {stopped && <span className="text-sm text-fg2">This person asked us to stop. Nothing is sent.</span>}
        {sent && <span className="text-sm text-ok">{sent}</span>}
      </div>
      {err && <p className="text-sm text-bad" role="alert">{err}</p>}
      <PopUp open={picker !== null} onClose={() => setPicker(null)} title={picker === "forms" ? "Lead's form link" : "Insert link"} maxWidth="max-w-md">
        {pickErr && <p className="mb-3 text-sm text-bad" role="alert">{pickErr}</p>}
        {picker === "links" && (links === null && !pickErr ? <p className="text-sm text-fg2">Loading...</p> : links && links.length === 0 ? (
          <p className="text-sm text-fg2">No links yet. Add some in <RouterLink to="/settings" className="text-primary hover:underline">Settings</RouterLink>.</p>
        ) : (
          <ul className="space-y-2">{(links ?? []).map((l) => (
            <li key={l.id}><button type="button" disabled={working} onClick={() => void chooseLink(l)} className="w-full rounded-lg border border-line p-3 text-left hover:bg-inset disabled:opacity-50">
              <div className="text-sm font-semibold text-fg">{l.name}</div><div className="break-all text-label text-muted">{l.url}</div></button></li>
          ))}</ul>
        ))}
        {picker === "forms" && (forms === null && !pickErr ? <p className="text-sm text-fg2">Loading...</p> : forms && activeForms.length === 0 ? (
          <p className="text-sm text-fg2">No forms yet. Make one in <RouterLink to="/settings" className="text-primary hover:underline">Settings</RouterLink>.</p>
        ) : (
          <ul className="space-y-2">{activeForms.map((f) => (
            <li key={f.slug}><button type="button" disabled={working} onClick={() => void chooseForm(f)} className="w-full rounded-lg border border-line p-3 text-left hover:bg-inset disabled:opacity-50">
              <div className="text-sm font-semibold text-fg">{f.title}</div></button></li>
          ))}</ul>
        ))}
      </PopUp>
    </section>
  );
}
