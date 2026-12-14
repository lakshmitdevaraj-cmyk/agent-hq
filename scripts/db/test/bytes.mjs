// Run K data budget: counts the bytes this process reads over TLS connections (database traffic; the tests make no other TLS calls
// because outbound network is blocked). Loaded by quiet.mjs; prints "bytes <file>: N" at exit, which run-suite.mjs adds up.
import tls from "node:tls";

let total = 0;
const CAP = Number(process.env.TEST_BYTES_CAP) || 0;
export const bytesReceived = () => total;

if (!globalThis.__bytesPatched) {
  globalThis.__bytesPatched = true;
  const connect = tls.connect;
  tls.connect = function (...args) {
    const socket = connect.apply(this, args);
    socket.on("data", (d) => {
      total += d.length;
      // Safety cap while measuring (TEST_BYTES_CAP, in bytes): a file that reads more than this stops at once and says so.
      if (CAP && total > CAP && !globalThis.__capHit) { globalThis.__capHit = true; process.stderr.write(`bytes ${process.argv[1]?.split("/").pop()}: ${total} CAP HIT (${CAP})\n`); process.exit(97); }
    });
    return socket;
  };
}
process.on("exit", () => { if (globalThis.__capHit) return; if (process.env.TEST_BYTES !== "0") process.stderr.write(`bytes ${process.argv[1]?.split("/").pop()}: ${total}\n`); });

// Each test file's running time, for run-suite's "slowest files" list. uptime() does not count time the machine was paused.
process.on("exit", () => { const file = process.argv[1]?.split("/").pop(); if (file?.endsWith(".test.mjs")) process.stderr.write(`time ${file}: ${Math.round(process.uptime() * 1000)}\n`); });
