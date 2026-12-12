// F24: the warning shows while emails are running and there is a social message to copy or mark; never otherwise.
import { test } from "node:test";
import assert from "node:assert/strict";
import "../../db/equiv/ts-ext.mjs";
const { socialWarning, EMAILS_RUNNING_TEXT } = await import("../../../src/lib/socialWarning.ts");

test("the exact text, shown only when emails are running and a message exists", () => {
  assert.equal(EMAILS_RUNNING_TEXT, "Emails to this business are still running. Social comes after the emails.");
  assert.equal(socialWarning({ emails_running: true }, 1), EMAILS_RUNNING_TEXT);
  assert.equal(socialWarning({ emails_running: false }, 1), null);
  assert.equal(socialWarning({ emails_running: true }, 0), null);
  assert.equal(socialWarning(null, 2), null);
  assert.equal(socialWarning({}, 2), null);
});
