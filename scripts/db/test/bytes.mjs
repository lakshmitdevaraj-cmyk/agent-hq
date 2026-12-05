// Run K data budget: counts the bytes this process reads over TLS connections (database traffic; the tests make no other TLS calls
// because outbound network is blocked). Loaded by quiet.mjs; prints "bytes <file>: N" at exit, which run-suite.mjs adds up.
import tls from "node:tls";

let total = 0;
export const bytesReceived = () => total;

if (!globalThis.__bytesPatched) {
  globalThis.__bytesPatched = true;
  const connect = tls.connect;
  tls.connect = function (...args) {
    const socket = connect.apply(this, args);
    socket.on("data", (d) => { total += d.length; });
    return socket;
  };
}
process.on("exit", () => { if (process.env.TEST_BYTES !== "0") process.stderr.write(`bytes ${process.argv[1]?.split("/").pop()}: ${total}\n`); });
