// What a lead's row says about its drafts and a browser check that failed (batch 13 Dec, items 25 and 27). Pure.
export type DraftLike = { status: string; review_status?: "ready" | "check" | "blocked" | null };
const RANK = { ready: 0, check: 1, blocked: 2 } as const;
const LABEL = { ready: "Ready", check: "Check this", blocked: "Blocked" } as const;

/** "4 drafts · Check this": the unsent drafts and the worst of their review states; null with none. */
export function draftChip(emails: DraftLike[]): { text: string; worst: keyof typeof RANK } | null {
  const drafts = emails.filter((e) => e.status === "drafted");
  if (!drafts.length) return null;
  const worst = drafts.reduce<keyof typeof RANK>((w, e) => { const s = e.review_status ?? "check"; return RANK[s] > RANK[w] ? s : w; }, "ready");
  return { text: `${drafts.length} draft${drafts.length === 1 ? "" : "s"} · ${LABEL[worst]}`, worst };
}

export type BrowserState = { needs_browser?: boolean; via?: string; browser_attempted_at?: string | null; browser_error?: string | null } | null | undefined;
const failed = (sc: BrowserState) => !!sc?.needs_browser && sc.via !== "browser" && !!sc.browser_attempted_at;

/** "Browser check 13 Dec: the website did not load", or null. */
export const browserFailText = (sc: BrowserState): string | null =>
  failed(sc) ? `Browser check ${new Date(sc!.browser_attempted_at!).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}: the website did not load` : null;

/** Still to be opened in a browser: needs it, and was never tried. */
export const browserWaiting = (sc: BrowserState): boolean => !!sc?.needs_browser && sc.via !== "browser" && !failed(sc);

const dayText = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** A social card with no written message: what was sent there, and what comes next (item 33a). The server picks the same step. */
export function channelNext(touches: Array<{ channel: string; sent_at: string }>, channel: string): { text: string; button: string } {
  const sent = touches.filter((t) => t.channel === channel).map((t) => t.sent_at).sort();
  if (!sent.length) return { text: "No message yet.", button: "Write message" };
  const next = sent.length >= 2 ? "last note" : channel === "linkedin" ? "first message" : "follow-up";
  return { text: `Sent ${dayText(sent[sent.length - 1])}. Next: ${next}.`, button: `Write ${next === "follow-up" ? "follow-up" : next}` };
}

const WHERE: Record<string, string> = { email: "email", facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn", phone: "the phone" };

/** The hover and panel text for "Do not contact" (item 33e). */
export function saidNoText(r: { stop_channel?: string | null; stop_date?: string | null; stop_note?: string | null }): string {
  const when = r.stop_date ? dayText(r.stop_date) : "";
  const head = r.stop_channel ? `Said no on ${WHERE[r.stop_channel] ?? r.stop_channel}${when ? `, ${when}` : ""}.` : `Do not contact${when ? ` since ${when}` : ""}.`;
  return r.stop_note ? `${head} ${r.stop_note}` : head;
}
