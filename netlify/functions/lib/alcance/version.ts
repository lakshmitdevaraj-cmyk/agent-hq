// What identifies the text a person was shown: any change to the recipient, the subject, the text or the sender name changes it.
import { createHash } from "node:crypto";

export const draftVersion = (e: Record<string, unknown>): string =>
  createHash("sha256").update(JSON.stringify([e.to_email ?? "", e.subject ?? "", e.body_text ?? "", e.sender_name ?? ""])).digest("hex").slice(0, 16);
