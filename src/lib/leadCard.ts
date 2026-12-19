// The campaign lead card (18 Dec, item 21): one status chip, the most urgent first, and two short lines. Pure.
export type ChipInput = { dnc?: boolean; bounced?: boolean; draft?: "ready" | "check" | "blocked" | null; noEmail?: boolean; skip?: string | null; skipCode?: string | null; replied?: boolean; contacted?: boolean };
export type Chip = { text: string; tone: "tag-bad" | "tag-warn" | "tag-ok" | "tag-neutral"; title?: string };

export function leadChip(x: ChipInput): Chip | null {
  if (x.dnc) return { text: "Do not contact", tone: "tag-bad" };
  if (x.bounced) return { text: "Bounced", tone: "tag-bad" };
  if (x.draft === "blocked") return { text: "Draft: Blocked", tone: "tag-bad" };
  if (x.draft === "check") return { text: "Draft: Check this", tone: "tag-warn" };
  if (x.noEmail) return { text: "No email", tone: "tag-warn" };
  // A dead email domain keeps its own red words (item 15); every other skip is "Skipped" with the reason on hover and under "…".
  if (x.skipCode === "dead_domain") return { text: "Domain doesn't receive email", tone: "tag-bad" };
  if (x.skip) return { text: "Skipped", tone: "tag-warn", title: x.skip.replace(/^Skipped: /, "") };
  if (x.replied) return { text: "Replied", tone: "tag-ok" };
  if (x.contacted) return { text: "Contacted", tone: "tag-ok" };
  return x.draft === "ready" ? { text: "Ready", tone: "tag-neutral" } : null;
}

/** The town from a US-style address: the part before the state, else the last part. */
export function townOf(address: string | null | undefined): string {
  const parts = String(address ?? "").split(",").map((p) => p.trim()).filter((p) => p && !/^(?:USA|United States)$/i.test(p));
  const state = parts.findIndex((p) => /^[A-Z]{2}(?:\s+\d{5}(?:-\d{4})?)?$/.test(p));
  return (state > 0 ? parts[state - 1] : parts.length > 1 ? parts[parts.length - 1] : "") ?? "";
}

export function gapLine(score: number | null | undefined, reasons: string[] | null | undefined): string {
  if (typeof score !== "number") return "";
  const why = (reasons ?? []).map((r) => r.charAt(0).toLowerCase() + r.slice(1)).join(", ");
  return why ? `Gap ${score}: ${why}` : `Gap ${score}`;
}
