// Pure helpers for the shared UI set (src/components/ui). No imports, so `node --test` can load this file directly.

export type Status = "ready" | "attention" | "blocked" | "info" | "neutral";

const TONES: Record<Status, string> = {
  ready: "tag tag-ok",
  attention: "tag tag-warn",
  blocked: "tag tag-bad",
  info: "tag tag-info",
  neutral: "tag tag-neutral",
};

/** The tag classes (src/app.css) for a status. Anything unknown is grey, never green. */
export function statusTone(status: Status): string {
  return Object.prototype.hasOwnProperty.call(TONES, status) ? TONES[status] : TONES.neutral;
}

export type Debounced<A extends unknown[]> = ((...args: A) => void) & { cancel: () => void };

/** Runs `fn` once, `ms` after the last call, with that call's arguments. `.cancel()` drops a waiting call. */
export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): Debounced<A> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const run = (...args: A) => {
    cancel();
    timer = setTimeout(() => {
      timer = undefined;
      fn(...args);
    }, ms);
  };
  return Object.assign(run, { cancel });
}

/**
 * Keeps a slow old search answer from replacing a newer one. Call the guard when a request starts;
 * it returns a check that stays true only until the next request starts:
 *   const isLatest = guard(); const rows = await search(q); if (isLatest()) setRows(rows);
 */
export function makeLatest(): () => () => boolean {
  let newest = 0;
  return () => {
    const mine = ++newest;
    return () => mine === newest;
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A day in plain words with the year: "2027-03-04" gives "4 Mar 2027". Anything that is not a real date gives "". */
export function plainDate(v: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ""));
  if (!m) return "";
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const real = new Date(Date.UTC(y, mo - 1, d));
  if (mo < 1 || mo > 12 || real.getUTCMonth() !== mo - 1 || real.getUTCDate() !== d) return "";
  return `${d} ${MONTHS[mo - 1]} ${y}`;
}

/** The Lead tracker's check-back line: "check back 4 Mar 2027", or "" when there is no real date. */
export function checkBackText(v: string | null | undefined): string {
  const d = plainDate(v);
  return d ? `check back ${d}` : "";
}

/** "Bounced on 4 Dec: Mailbox full (email 3)": the Lead tracker panel's bounce line. The year is left out; a missing date or email number is left out. */
export function bounceLine(b: { at: string | null; step: number | null; label: string } | null | undefined): string {
  if (!b) return "";
  const day = plainDate(b.at).replace(/ \d{4}$/, "");
  return `Bounced${day ? ` on ${day}` : ""}: ${b.label}${b.step ? ` (email ${b.step})` : ""}`;
}
