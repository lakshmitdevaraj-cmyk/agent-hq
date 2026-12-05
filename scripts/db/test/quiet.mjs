// Preload for the test suite (`node --import ./scripts/db/test/quiet.mjs`, set by scripts/db/run-suite.mjs).
// Caps what one console call may print and what one test process may print in all. Run J's 612 MB log was 422 lines of stack
// traces whose file name was a whole bundle as a data: URL (the harness refuses network on purpose and the app logs the
// refusal with its stack). A failing check still prints its first lines; counts and ids are never cut.
import { format } from "node:util";
import "./bytes.mjs"; // run K: bytes received per process

const LINE = Number(process.env.TEST_LINE_CAP) || 600;
const TOTAL = Number(process.env.TEST_TOTAL_CAP) || 400_000;
let printed = 0;
let dropped = 0;

const shorten = (text) => text
  .split("\n")
  .map((l) => (l.length > LINE ? `${l.slice(0, LINE)}… (${l.length - LINE} more characters cut)` : l))
  .filter((l) => !/^\s+at .*data:text\/javascript/.test(l)) // a stack line that carries a whole bundle
  .join("\n");

for (const name of ["log", "info", "warn", "error", "debug"]) {
  const original = console[name].bind(console);
  console[name] = (...args) => {
    const text = shorten(format(...args));
    if (printed + text.length > TOTAL) { dropped++; return; }
    printed += text.length;
    original(text);
  };
}
process.on("exit", () => { if (dropped) process.stderr.write(`quiet: ${dropped} console lines past the ${TOTAL}-character cap were not printed\n`); });
