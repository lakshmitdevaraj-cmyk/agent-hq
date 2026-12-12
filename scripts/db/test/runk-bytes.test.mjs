// Run K data budget: the harness counts the bytes it receives over TLS (what Neon bills as network transfer), per process.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { bytesReceived } from "./bytes.mjs";

test("bytesReceived counts what a TLS client reads", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bytes-"));
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", "k.pem", "-out", "c.pem", "-days", "1", "-subj", "/CN=localhost"], { cwd: dir, stdio: "pipe" });
    const server = tls.createServer({ key: readFileSync(join(dir, "k.pem")), cert: readFileSync(join(dir, "c.pem")) }, (s) => { s.end(Buffer.alloc(5000, 1)); });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const before = bytesReceived();
    await new Promise((resolve, reject) => {
      const c = tls.connect({ port: server.address().port, host: "127.0.0.1", rejectUnauthorized: false }, () => {});
      c.on("data", () => {}); c.on("end", resolve); c.on("error", reject);
    });
    server.close();
    assert.ok(bytesReceived() - before >= 5000, `counted ${bytesReceived() - before}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
