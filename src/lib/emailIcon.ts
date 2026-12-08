/** How the email icon looks and what its tooltip says: coloured with the address, grey with none, red when it bounced. */
export function emailIconState(email: string | null | undefined, bounced: boolean): { state: "bounced" | "has" | "none"; label: string } {
  const a = (email ?? "").trim();
  if (bounced) return { state: "bounced", label: a ? `Bounced: ${a} (click to copy)` : "Bounced" };
  if (a) return { state: "has", label: `${a} (click to copy)` };
  return { state: "none", label: "No email address" };
}

