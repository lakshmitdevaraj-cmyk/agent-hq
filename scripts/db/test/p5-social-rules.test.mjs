// The social sequence writer takes its message rules from docs/writing-rules.md at run time; the code keeps only the
// output format. A change in the rules file shows up in the prompt.
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";

let S, W;
before(async () => {
  await import("../equiv/ts-ext.mjs");
  const lib = "../../../netlify/functions/lib";
  S = await import(`${lib}/socialseq.ts`);
  W = await import(`${lib}/writer/rules.ts`);
});

describe("social prompt from the rules file", () => {
  test("a rules-file change shows up in the prompt", () => {
    const rules = `${W.loadRules()}\nMADE-UP RULE 77: always mention the moon.`;
    assert.match(S.socialSeqSystemPrompt(rules), /MADE-UP RULE 77: always mention the moon\./);
  });
  test("the runner's social writer sends the file as well", async () => {
    const social = await import("../../../netlify/functions/lib/writer/social.ts");
    let system = "";
    const gemini = async (x) => { system = x.system; return { json: { message: "Hi there, who handles new calls? A simple no is fine." }, model: "fake" }; };
    await social.writeSocialPart({ channel: "facebook", type: "sequence", key: "last", lead: { name: "Made-up Plumbing" }, earlier: [] }, { gemini, rules: `${W.loadRules()}\nMADE-UP RULE 78.` });
    assert.match(system, /MADE-UP RULE 78\./);
  });
  test("the real file is in the prompt, and the code keeps only the output format", () => {
    const rules = W.loadRules();
    const prompt = S.socialSeqSystemPrompt(rules);
    assert.ok(prompt.includes(rules.trim()));
    assert.match(prompt, /"connection_note"/);
    const code = prompt.replace(rules.trim(), "");
    for (const wording of [/I noticed/i, /rating/i, /last message/i, /proof line copied/i, /\bwords\b/i]) assert.doesNotMatch(code, wording);
  });
});
