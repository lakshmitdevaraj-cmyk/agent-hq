// Intended difference in emails.update (13 Dec, item 34): email 1 that uses nothing saved about the lead gets one more "Check this"
// reason. Declared narrowly: the new reasons without that one must be the old reasons exactly, in order.
const WARNING = "Uses no saved fact about them";

/** `also`: further warnings this step must show, once each, besides the saved-fact one. */
export function savedFactKnown(prefix, oldRecord, newRecord, also = []) {
  const before = oldRecord?.review_reasons, after = newRecord?.review_reasons;
  const added = [WARNING, ...also];
  const is = (r, w) => String(r).startsWith(w);
  const rest = Array.isArray(after) ? after.filter((r) => !added.some((w) => is(r, w))) : null;
  const only = Array.isArray(before) && !!rest && added.every((w) => after.filter((r) => is(r, w)).length === 1)
    && rest.length === before.length && rest.every((r, i) => r === before[i]);
  const at = prefix ? `\\.${prefix.replaceAll(".", "\\.")}` : "";
  return { path: new RegExp(`^\\$${at}\\.review_reasons(\\.length|\\[\\d+\\])$`), when: () => only, why: "item 34: the new saved-fact warning, nothing else changed" };
}
