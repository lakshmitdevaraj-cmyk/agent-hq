// P4 part D: the backup writer's rules come from docs/writing-rules.md, read at run time (a rules change needs no code change).
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The rules file (the runner runs from the repo folder). */
export function loadRules(path: string = join(process.cwd(), "docs", "writing-rules.md")): string {
  return readFileSync(path, "utf8");
}

/** The system prompt: who writes, the whole rules file, how to answer. */
export function systemPrompt(rules: string): string {
  return [
    "You write short cold outreach messages for Lakshmi Devaraj of ShiftForge AI. You are the backup writer: a person reads and approves every draft before anything is sent.",
    "Follow the writing rules below exactly. Where anything you were told earlier differs from them, the rules win. Use only facts you are given; never invent a fact, number, client or result.",
    "",
    "=== WRITING RULES (docs/writing-rules.md) ===",
    rules.trim(),
    "=== END OF RULES ===",
    "",
    'Answer with JSON only: {"subject": string, "body": string}. The body is plain text with no signature, no opt-out line and no website (the app adds the footer when it sends). Use no dash characters, no emoji and no exclamation marks.',
  ].join("\n");
}

/** The table row for one email step (section 4: "| **Email 2** | ..."), or "" when the file has none. */
export function stepRow(rules: string, step: number): string {
  const line = rules.split("\n").find((l) => l.startsWith(`| **Email ${step}**`));
  return line ? line.trim() : "";
}

/** The table row for one social step (section 5), by step number 1-4 (the row starting with "| 1 |" ... "| 4 |" after the social heading). */
export function socialRow(rules: string, step: number): string {
  const at = rules.indexOf("## 5.");
  const part = at >= 0 ? rules.slice(at) : rules;
  const line = part.split("\n").find((l) => l.startsWith(`| ${step} |`));
  return line ? line.trim() : "";
}

/** The agreed proof line (section 5, quoted in the rules file), so the checks know "books a discussion call" there is the proof, not an ask. */
export function proofLine(rules: string): string {
  const m = /Proof line[^*\n]*\*\*[^"\n]*"([^"\n]+)"/.exec(rules);
  return m ? m[1].trim() : "";
}
