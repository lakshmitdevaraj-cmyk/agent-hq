// Intended difference in emails.update (13 Dec, item 34): email 1 that uses nothing saved about the lead gets one more "Check this"
// reason. Declared narrowly: the new reasons without that one must be the old reasons exactly, in order.
const WARNING = "Uses no saved fact about them";

export function savedFactKnown(prefix, oldRecord, newRecord) {
  const before = oldRecord?.review_reasons, after = newRecord?.review_reasons;
  const rest = Array.isArray(after) ? after.filter((r) => !String(r).startsWith(WARNING)) : null;
  const only = Array.isArray(before) && !!rest && after.length - rest.length === 1 && rest.length === before.length && rest.every((r, i) => r === before[i]);
  const at = prefix ? `\\.${prefix.replaceAll(".", "\\.")}` : "";
  return { path: new RegExp(`^\\$${at}\\.review_reasons(\\.length|\\[\\d+\\])$`), when: () => only, why: "item 34: the new saved-fact warning, nothing else changed" };
}
