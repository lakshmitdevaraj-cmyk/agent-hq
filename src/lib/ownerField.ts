// The owner field's button (batch 13 Dec, item 4): a name the site check was not sure about can be confirmed as it stands.
export function ownerButton(value: string, lead: { owner_name?: string | null; owner_confidence?: string | null }): { label: "Save" | "Confirm"; enabled: boolean } {
  const same = value.trim() === (lead.owner_name ?? "");
  if (same && lead.owner_name && lead.owner_confidence === "low") return { label: "Confirm", enabled: true };
  return { label: "Save", enabled: !same };
}
